// Development draft. Requires a verified service-role JWT from a trusted
// scheduler. Never deploy until scheduler authentication and races are tested.
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {timingSafeEqual} from 'node:crypto';
import {cleanupBatch} from './cleanup.ts';
const base=Deno.env.get('SUPABASE_URL'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
Deno.serve(async req=>{
 if(req.method!=='POST'||!base||!service)return new Response('Unavailable',{status:503});
 const auth=req.headers.get('authorization')??'';
 if(!auth.startsWith('Bearer '))return new Response('Unauthorized',{status:401});
 const admin=createClient(base,service,{auth:{persistSession:false}});
 // The scheduler uses the project's existing legacy service-role JWT. The
 // gateway also verifies JWTs; exact token comparison prevents ordinary users
 // from invoking the privileged worker even when their session is valid.
 const supplied=new TextEncoder().encode(auth.slice(7)),expected=new TextEncoder().encode(service);
 if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))return new Response('Forbidden',{status:403});
 const now=new Date(),pendingBefore=new Date(now.getTime()-30*60*1000).toISOString();
 const candidates=await admin.from('screenshot_items').select('id,object_path,status,created_at,expires_at')
   .or(`status.eq.deleting,and(status.eq.pending,created_at.lt.${pendingBefore}),and(status.eq.active,expires_at.lte.${now.toISOString()})`)
   .limit(20);
 if(candidates.error)return new Response('Cleanup unavailable',{status:503});
 const ok=await cleanupBatch(candidates.data,{
  async claim(row){let query=admin.from('screenshot_items').update({status:'deleting'}).eq('id',row.id).eq('status',row.status);
   query=row.status==='pending'?query.lt('created_at',pendingBefore):query.lte('expires_at',now.toISOString());
   const result=await query.select('id');if(result.error)throw result.error;return result.data.length===1;},
  async remove(path){const result=await admin.storage.from('shasha-media').remove([path]);if(result.error)throw result.error;},
  async finish(id){const result=await admin.from('screenshot_items').delete().eq('id',id).eq('status','deleting');if(result.error)throw result.error;}
 });
 return new Response(null,{status:ok?204:503,headers:{'Cache-Control':'no-store'}});
});
