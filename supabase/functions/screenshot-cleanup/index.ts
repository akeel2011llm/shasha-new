// Development draft. Requires a verified service-role JWT from a trusted
// scheduler. Never deploy until scheduler authentication and races are tested.
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
const base=Deno.env.get('SUPABASE_URL'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
Deno.serve(async req=>{
 if(req.method!=='POST'||!base||!service)return new Response('Unavailable',{status:503});
 const auth=req.headers.get('authorization')??'';
 if(!auth.startsWith('Bearer '))return new Response('Unauthorized',{status:401});
 const admin=createClient(base,service,{auth:{persistSession:false}});
 const claims=await admin.auth.getClaims(auth.slice(7));
 if(claims.error||claims.data?.claims?.role!=='service_role')return new Response('Forbidden',{status:403});
 const now=new Date(),pendingBefore=new Date(now.getTime()-30*60*1000).toISOString();
 const candidates=await admin.from('screenshot_items').select('id,object_path,status,created_at,expires_at')
   .or(`status.eq.deleting,and(status.eq.pending,created_at.lt.${pendingBefore}),and(status.eq.active,expires_at.lte.${now.toISOString()})`)
   .limit(20);
 if(candidates.error)return new Response('Cleanup unavailable',{status:503});
 let failed=false;
 for(const row of candidates.data){
   if(!/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(row.object_path)){failed=true;continue;}
   if(row.status!=='deleting'){
     let claim=admin.from('screenshot_items').update({status:'deleting'}).eq('id',row.id).eq('status',row.status);
     claim=row.status==='pending'?claim.lt('created_at',pendingBefore):claim.lte('expires_at',now.toISOString());
     const locked=await claim.select('id');if(locked.error){failed=true;continue;}if(!locked.data.length)continue;
   }
   const removed=await admin.storage.from('shasha-media').remove([row.object_path]);
   if(removed.error){failed=true;continue;}
   const deleted=await admin.from('screenshot_items').delete().eq('id',row.id).eq('status','deleting');
   if(deleted.error)failed=true;
 }
 return new Response(null,{status:failed?503:204,headers:{'Cache-Control':'no-store'}});
});
