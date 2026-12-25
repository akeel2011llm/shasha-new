// Development draft only. Do not deploy until storage policies and durable
// orphan cleanup are reviewed and tested. No image contents are logged.
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {validatePng} from './validate.ts';

const maxBytes=5*1024*1024;
const allowedOrigins=new Set(['http://127.0.0.1:5173','http://127.0.0.1:4173','https://shasha.akeel2011llm.workers.dev','https://shasha.akeel2011.workers.dev','https://shasha1.vercel.app','https://shasha.gulfit.uk']);
Deno.serve(async req=>{
 const origin=req.headers.get('origin')??'';
 if(!allowedOrigins.has(origin))return new Response('Forbidden',{status:403});
 const headers={'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-item-id, x-replace','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'};
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return new Response('Method not allowed',{status:405,headers});
 const token=req.headers.get('authorization')??'';
 const id=req.headers.get('x-item-id')??'';
 if(!/^Bearer \S+$/.test(token)||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))return new Response('Invalid request',{status:400,headers});
 const base=Deno.env.get('SUPABASE_URL');
 let anon:string|undefined,service:string|undefined;
 try{anon=JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')??'{}').default;service=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')??'{}').default;}catch{return new Response('Unavailable',{status:503,headers});}
 if(!base||!anon||!service||!req.body)return new Response('Unavailable',{status:503,headers});
 const user=createClient(base,anon,{global:{headers:{Authorization:token}},auth:{persistSession:false}});
 const identity=await user.auth.getUser(token.slice(7));
 if(identity.error||!identity.data.user)return new Response('Unauthorized',{status:401,headers});
 const approval=await user.rpc('is_approved');
 if(approval.error||approval.data!==true)return new Response('Forbidden',{status:403,headers});
 const reader=req.body.getReader();const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>maxBytes){await reader.cancel();return new Response('Image too large',{status:413,headers});}chunks.push(part.value);}}catch{return new Response('Invalid body',{status:400,headers});}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 if(!validatePng(bytes))return new Response('Unsupported image',{status:415,headers});
 if(req.headers.get('x-replace')==='true'){
  // Replace an existing active image in place: ownership, active state and
  // quota are checked before Storage is overwritten, and metadata is only
  // finalized after Storage confirms the new object. Sharing is unchanged.
  const prepared=await user.rpc('prepare_screenshot_replace',{target:id,new_size:size});
  if(prepared.error||prepared.data!==true)return new Response('Unable to replace image',{status:403,headers});
  const storageAdmin=createClient(base,service,{auth:{persistSession:false}});
  const path=`${identity.data.user.id}/${id}`;
  const replaced=await storageAdmin.storage.from('shasha-media').upload(path,bytes,{contentType:'image/png',upsert:true});
  if(replaced.error)return new Response('Upload failed',{status:500,headers});
  const finalized=await user.rpc('finalize_screenshot_replace',{target:id,new_size:size});
  if(finalized.error||finalized.data!==true)return new Response('Upload could not be finalized',{status:403,headers});
  return new Response(JSON.stringify({id,replaced:true}),{status:200,headers:{...headers,'Content-Type':'application/json'}});
 }
 const kind='image/png';
 const reservation=await user.rpc('reserve_screenshot',{item_id:id,size_bytes:size,image_type:kind});
 if(reservation.error||reservation.data!==`${identity.data.user.id}/${id}`)return new Response('Unable to reserve image',{status:403,headers});
 const admin=createClient(base,service,{auth:{persistSession:false}});
 const uploaded=await admin.storage.from('shasha-media').upload(reservation.data,bytes,{contentType:kind,upsert:false});
 if(uploaded.error){
   // An identical retry may encounter the object created by an earlier call.
   const prior=await admin.storage.from('shasha-media').download(reservation.data);
   if(prior.error||!prior.data||prior.data.size!==size)return new Response('Upload failed',{status:500,headers});
   const previous=new Uint8Array(await prior.data.arrayBuffer());
   if(previous.some((byte,index)=>byte!==bytes[index]))return new Response('Upload conflict',{status:409,headers});
 }
 const completed=await user.rpc('finalize_screenshot',{item_id:id});
 if(completed.error||completed.data!==true){
   // Never remove here: another request may have finalized the same object.
   // The cleanup worker handles stale pending records after the upload window.
   return new Response('Upload could not be finalized',{status:403,headers});
 }
 return new Response(JSON.stringify({id}),{status:201,headers:{...headers,'Content-Type':'application/json'}});
});
