// Upload service for private screenshots. Layered uploads accept the private
// redacted base PNG and validated annotation-layer JSON; the merged image is
// rendered on demand, so no permanent flattened copy is stored. Flat uploads
// still accept a raw PNG. No image contents, layer text or tokens are logged.
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {validatePng} from './validate.ts';
import {MAX_LAYER_BYTES, normalizeLayerDocument, type LayerDocument} from './layers.ts';
import {isScreenshotQuotaFailure, reserveFailureStatus} from './quota.ts';

const maxBytes=5*1024*1024;
const allowedOrigins=new Set(['http://127.0.0.1:5173','http://127.0.0.1:4173','https://shasha.akeel2011llm.workers.dev','https://shasha.akeel2011.workers.dev','https://shasha1.vercel.app','https://shasha.gulfit.uk']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type LayeredInput={base:Uint8Array;layers:LayerDocument};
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
  if(!(base instanceof Blob)||typeof rawLayers!=='string'||(image!==null&&!(image instanceof Blob)))return {error:'Invalid request',status:400};
  if(base.size>maxBytes||(image instanceof Blob&&image.size>maxBytes))return {error:'Image too large',status:413};
  if(new TextEncoder().encode(rawLayers).byteLength>MAX_LAYER_BYTES)return {error:'Annotation layers too large',status:413};
  const baseBytes=new Uint8Array(await base.arrayBuffer());
  if(!validatePng(baseBytes))return {error:'Unsupported image',status:415};
  const baseDimensions=pngSize(baseBytes);
  // Older clients still send the flattened PNG. Validate it for compatibility
  // but never store it.
  if(image instanceof Blob){
   const imageBytes=new Uint8Array(await image.arrayBuffer());
   if(!validatePng(imageBytes))return {error:'Unsupported image',status:415};
   const imageDimensions=pngSize(imageBytes);
   if(imageDimensions.width!==baseDimensions.width||imageDimensions.height!==baseDimensions.height)return {error:'Unsupported image',status:415};
  }
  let parsed:unknown;
  try{parsed=JSON.parse(rawLayers);}catch{return {error:'Invalid layers',status:400};}
  const layers=normalizeLayerDocument(parsed,baseDimensions.width,baseDimensions.height);
  if(!layers)return {error:'Invalid layers',status:400};
  return {kind:'layered',layered:{base:baseBytes,layers}};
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
  const headers={'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-item-id, x-replace, x-replace-id','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'};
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
  const replacementId=replace?(req.headers.get('x-replace-id')??crypto.randomUUID()):null;
  if(replacementId&&!uuid.test(replacementId))return new Response('Invalid request',{status:400,headers});
  const admin=createClient(base,service,{auth:{persistSession:false}});
  // A staged object cannot be read under the Storage policy until the owner-
  // checked finalize RPC switches the metadata pointer. The previous object
  // stays untouched and readable if either upload or finalization fails.
  const stagedReplace=async(image:Uint8Array|null,baseBytes:Uint8Array|null,layers:LayerDocument|null)=>{
   if(!replacementId)return new Response('Invalid request',{status:400,headers});
   const size=image?.length??null,baseSize=baseBytes?.length??null;
   const storedSize=baseSize??size;
   if(storedSize===null)return new Response('Invalid request',{status:400,headers});
   const stagedPath=`${ownerId}/${id}/${replacementId}`;
   const prepared=await user.rpc('prepare_staged_screenshot_replace',{target:id,replacement_id:replacementId,new_size:storedSize,base_size:baseSize});
   if(prepared.error)return new Response(isScreenshotQuotaFailure(prepared.error)?'Screenshot quota exceeded':'Unable to replace image',{status:reserveFailureStatus(prepared.error),headers});
   if(prepared.data!==stagedPath)return new Response('Unable to replace image',{status:403,headers});
   if(image&&!await uploadNew(admin,stagedPath,image,'image/png'))return new Response('Upload failed',{status:500,headers});
   if(baseBytes&&!await uploadNew(admin,`${stagedPath}/base`,baseBytes,'image/png'))return new Response('Upload failed',{status:500,headers});
   const finalized=await user.rpc('finalize_staged_screenshot_replace',{
    target:id,replacement_id:replacementId,new_size:storedSize,base_size:baseSize,layers,
   });
   if(finalized.error||finalized.data!==true)return new Response('Upload could not be finalized',{status:403,headers});
   return new Response(JSON.stringify({id,replaced:true,...(layers?{layered:true}:{})}),{status:200,headers:{...headers,'Content-Type':'application/json'}});
  };

  if(parsed.kind==='layered'){
   const {base:baseBytes,layers}=parsed.layered;
   const size=baseBytes.length;
   if(replace)return stagedReplace(null,baseBytes,layers);
  const reservation=await user.rpc('reserve_layered_screenshot',{item_id:id,size_bytes:size,image_type:'image/png',base_size:size,layers});
  if(reservation.error)return new Response(isScreenshotQuotaFailure(reservation.error)?'Screenshot quota exceeded':'Unable to reserve image',{status:reserveFailureStatus(reservation.error),headers});
  if(reservation.data!==path)return new Response('Unable to reserve image',{status:403,headers});
  if(!await uploadNew(admin,`${path}/base`,baseBytes,'image/png'))return new Response('Upload failed',{status:500,headers});
  const completed=await user.rpc('finalize_screenshot',{item_id:id});
  if(completed.error||completed.data!==true)return new Response('Upload could not be finalized',{status:403,headers});
  return new Response(JSON.stringify({id,layered:true}),{status:201,headers:{...headers,'Content-Type':'application/json'}});
 }

  const bytes=parsed.flat,size=bytes.length;
  if(replace)return stagedReplace(bytes,null,null);
 const reservation=await user.rpc('reserve_screenshot',{item_id:id,size_bytes:size,image_type:'image/png'});
 if(reservation.error)return new Response(isScreenshotQuotaFailure(reservation.error)?'Screenshot quota exceeded':'Unable to reserve image',{status:reserveFailureStatus(reservation.error),headers});
 if(reservation.data!==path)return new Response('Unable to reserve image',{status:403,headers});
 if(!await uploadNew(admin,path,bytes,'image/png')){
  // Never remove here: another request may have finalized the same object.
  // The cleanup worker handles stale pending records after the upload window.
  return new Response('Upload failed',{status:500,headers});
 }
 const completed=await user.rpc('finalize_screenshot',{item_id:id});
 if(completed.error||completed.data!==true)return new Response('Upload could not be finalized',{status:403,headers});
 return new Response(JSON.stringify({id}),{status:201,headers:{...headers,'Content-Type':'application/json'}});
});
