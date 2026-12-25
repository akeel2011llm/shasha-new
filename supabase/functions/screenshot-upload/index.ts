// Upload service for private screenshots. It accepts either a raw PNG (flat
// screenshot) or multipart/form-data with the flattened PNG, the private
// redacted base PNG and a validated annotation-layer document. No image
// contents, layer text or tokens are logged.
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {validatePng} from './validate.ts';
import {MAX_LAYER_BYTES, normalizeLayerDocument, type LayerDocument} from './layers.ts';

const maxBytes=5*1024*1024;
const allowedOrigins=new Set(['http://127.0.0.1:5173','http://127.0.0.1:4173','https://shasha.akeel2011llm.workers.dev','https://shasha.akeel2011.workers.dev','https://shasha1.vercel.app','https://shasha.gulfit.uk']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type LayeredInput={image:Uint8Array;base:Uint8Array;layers:LayerDocument};
type ParsedUpload={kind:'flat';flat:Uint8Array}|{kind:'layered';layered:LayeredInput};
type ParseError={error:string;status:number};

function pngSize(bytes:Uint8Array){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 return {width:view.getUint32(16),height:view.getUint32(20)};
}

async function readRaw(req:Request):Promise<Uint8Array|ParseError>{
 if(!req.body)return {error:'Unavailable',status:503};
 const reader=req.body.getReader();const chunks:Uint8Array[]=[];let size=0;
 try{
  for(;;){
   const part=await reader.read();if(part.done)break;
   size+=part.value.byteLength;
   if(size>maxBytes){await reader.cancel();return {error:'Image too large',status:413};}
   chunks.push(part.value);
  }
 }catch{return {error:'Invalid body',status:400};}
 const bytes=new Uint8Array(size);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 return bytes;
}

async function parseUpload(req:Request):Promise<ParsedUpload|ParseError>{
 const contentType=(req.headers.get('content-type')??'').toLowerCase();
 if(contentType.startsWith('multipart/form-data')){
  let form:FormData;
  try{form=await req.formData();}catch{return {error:'Invalid body',status:400};}
  const image=form.get('image'),base=form.get('base'),rawLayers=form.get('layers');
  if(!(image instanceof Blob)||!(base instanceof Blob)||typeof rawLayers!=='string')return {error:'Invalid request',status:400};
  if(image.size>maxBytes||base.size>maxBytes)return {error:'Image too large',status:413};
  if(new TextEncoder().encode(rawLayers).byteLength>MAX_LAYER_BYTES)return {error:'Annotation layers too large',status:413};
  const imageBytes=new Uint8Array(await image.arrayBuffer());
  const baseBytes=new Uint8Array(await base.arrayBuffer());
  if(!validatePng(imageBytes)||!validatePng(baseBytes))return {error:'Unsupported image',status:415};
  const imageDimensions=pngSize(imageBytes),baseDimensions=pngSize(baseBytes);
  if(imageDimensions.width!==baseDimensions.width||imageDimensions.height!==baseDimensions.height)return {error:'Unsupported image',status:415};
  let parsed:unknown;
  try{parsed=JSON.parse(rawLayers);}catch{return {error:'Invalid layers',status:400};}
  const layers=normalizeLayerDocument(parsed,imageDimensions.width,imageDimensions.height);
  if(!layers)return {error:'Invalid layers',status:400};
  return {kind:'layered',layered:{image:imageBytes,base:baseBytes,layers}};
 }
 const raw=await readRaw(req);
 if(!(raw instanceof Uint8Array))return raw;
 if(!validatePng(raw))return {error:'Unsupported image',status:415};
 return {kind:'flat',flat:raw};
}

async function uploadNew(admin:ReturnType<typeof createClient>,path:string,bytes:Uint8Array,contentType:string):Promise<boolean>{
 const bucket=admin.storage.from('shasha-media');
 const uploaded=await bucket.upload(path,bytes,{contentType,upsert:false});
 if(!uploaded.error)return true;
 // An identical retry may encounter the object created by an earlier call.
 const prior=await bucket.download(path);
 if(prior.error||!prior.data||prior.data.size!==bytes.length)return false;
 const previous=new Uint8Array(await prior.data.arrayBuffer());
 if(previous.length!==bytes.length)return false;
 for(let index=0;index<bytes.length;index+=1)if(previous[index]!==bytes[index])return false;
 return true;
}

Deno.serve(async req=>{
 const origin=req.headers.get('origin')??'';
 if(!allowedOrigins.has(origin))return new Response('Forbidden',{status:403});
 const headers={'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-item-id, x-replace','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'};
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return new Response('Method not allowed',{status:405,headers});
 const token=req.headers.get('authorization')??'';
 const id=req.headers.get('x-item-id')??'';
 if(!/^Bearer \S+$/.test(token)||!uuid.test(id))return new Response('Invalid request',{status:400,headers});
 const base=Deno.env.get('SUPABASE_URL');
 let anon:string|undefined,service:string|undefined;
 try{anon=JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')??'{}').default;service=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')??'{}').default;}catch{return new Response('Unavailable',{status:503,headers});}
 if(!base||!anon||!service)return new Response('Unavailable',{status:503,headers});
 const user=createClient(base,anon,{global:{headers:{Authorization:token}},auth:{persistSession:false}});
 const identity=await user.auth.getUser(token.slice(7));
 if(identity.error||!identity.data.user)return new Response('Unauthorized',{status:401,headers});
 const approval=await user.rpc('is_approved');
 if(approval.error||approval.data!==true)return new Response('Forbidden',{status:403,headers});
 const parsed=await parseUpload(req);
 if('error' in parsed)return new Response(parsed.error,{status:parsed.status,headers});
 const ownerId=identity.data.user.id;
 const path=`${ownerId}/${id}`;
 const replace=req.headers.get('x-replace')==='true';
 const admin=createClient(base,service,{auth:{persistSession:false}});
 const bucket=admin.storage.from('shasha-media');

 if(parsed.kind==='layered'){
  const {image,base:baseBytes,layers}=parsed.layered;
  const size=image.length,baseSize=baseBytes.length;
  if(replace){
   // Replace in place: ownership, active state and quota (including the old
   // base object) are checked first, both objects are written, and metadata is
   // finalized only after Storage confirms both new sizes. Shares stay linked.
   const prepared=await user.rpc('prepare_layered_screenshot_replace',{target:id,new_size:size,base_size:baseSize});
   if(prepared.error)return new Response('Unable to replace image',{status:prepared.error.code==='PGRST202'?503:403,headers});
   if(prepared.data!==true)return new Response('Unable to replace image',{status:403,headers});
   const replacedImage=await bucket.upload(path,image,{contentType:'image/png',upsert:true});
   if(replacedImage.error)return new Response('Upload failed',{status:500,headers});
   const replacedBase=await bucket.upload(`${path}/base`,baseBytes,{contentType:'image/png',upsert:true});
   if(replacedBase.error)return new Response('Upload failed',{status:500,headers});
   const finalized=await user.rpc('finalize_layered_screenshot_replace',{target:id,new_size:size,base_size:baseSize,layers});
   if(finalized.error||finalized.data!==true)return new Response('Upload could not be finalized',{status:403,headers});
   return new Response(JSON.stringify({id,replaced:true,layered:true}),{status:200,headers:{...headers,'Content-Type':'application/json'}});
  }
  const reservation=await user.rpc('reserve_layered_screenshot',{item_id:id,size_bytes:size,image_type:'image/png',base_size:baseSize,layers});
  if(reservation.error)return new Response('Unable to reserve image',{status:reservation.error.code==='PGRST202'?503:403,headers});
  if(reservation.data!==path)return new Response('Unable to reserve image',{status:403,headers});
  if(!await uploadNew(admin,path,image,'image/png'))return new Response('Upload failed',{status:500,headers});
  if(!await uploadNew(admin,`${path}/base`,baseBytes,'image/png'))return new Response('Upload failed',{status:500,headers});
  const completed=await user.rpc('finalize_screenshot',{item_id:id});
  if(completed.error||completed.data!==true)return new Response('Upload could not be finalized',{status:403,headers});
  return new Response(JSON.stringify({id,layered:true}),{status:201,headers:{...headers,'Content-Type':'application/json'}});
 }

 const bytes=parsed.flat,size=bytes.length;
 if(replace){
  // Replace an existing unlayered image in place. Ownership, active state and
  // quota are checked before Storage is overwritten, and metadata is only
  // finalized after Storage confirms the new object. Sharing is unchanged.
  const prepared=await user.rpc('prepare_screenshot_replace',{target:id,new_size:size});
  if(prepared.error||prepared.data!==true)return new Response('Unable to replace image',{status:403,headers});
  const replaced=await bucket.upload(path,bytes,{contentType:'image/png',upsert:true});
  if(replaced.error)return new Response('Upload failed',{status:500,headers});
  const finalized=await user.rpc('finalize_screenshot_replace',{target:id,new_size:size});
  if(finalized.error||finalized.data!==true)return new Response('Upload could not be finalized',{status:403,headers});
  return new Response(JSON.stringify({id,replaced:true}),{status:200,headers:{...headers,'Content-Type':'application/json'}});
 }
 const reservation=await user.rpc('reserve_screenshot',{item_id:id,size_bytes:size,image_type:'image/png'});
 if(reservation.error||reservation.data!==path)return new Response('Unable to reserve image',{status:403,headers});
 if(!await uploadNew(admin,path,bytes,'image/png')){
  // Never remove here: another request may have finalized the same object.
  // The cleanup worker handles stale pending records after the upload window.
  return new Response('Upload failed',{status:500,headers});
 }
 const completed=await user.rpc('finalize_screenshot',{item_id:id});
 if(completed.error||completed.data!==true)return new Response('Upload could not be finalized',{status:403,headers});
 return new Response(JSON.stringify({id}),{status:201,headers:{...headers,'Content-Type':'application/json'}});
});
