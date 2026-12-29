// The Supabase server wrapper authenticates the project secret key.
import {withSupabase} from 'npm:@supabase/server@1.10.0';
import {cleanupBatch,cleanupLegacyObjects,cleanupReplacements} from './cleanup.ts';
Deno.serve(withSupabase({auth:'secret'},async(req,ctx)=>{
 if(req.method!=='POST')return new Response('Method not allowed',{status:405});
 const admin=ctx.supabaseAdmin;
 const now=new Date(),pendingBefore=new Date(now.getTime()-30*60*1000).toISOString();
 const candidates=await admin.from('screenshot_items').select('id,object_path,status,created_at,expires_at,base_bytes')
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
  const jobs=await admin.rpc('list_screenshot_replacement_cleanup');
  if(jobs.error)return new Response('Cleanup unavailable',{status:503});
  const replacementsOk=await cleanupReplacements(jobs.data,{
   async claim(id){const result=await admin.rpc('claim_screenshot_replacement_cleanup',{target:id});if(result.error)throw result.error;return result.data===true;},
   async remove(path){const result=await admin.storage.from('shasha-media').remove([path]);if(result.error)throw result.error;},
   async finish(id){const result=await admin.rpc('finish_screenshot_replacement_cleanup',{target:id});if(result.error)throw result.error;return result.data===true;}
  });
  const legacy=await admin.rpc('list_screenshot_legacy_cleanup');
  if(legacy.error)return new Response('Cleanup unavailable',{status:503});
  const legacyOk=await cleanupLegacyObjects(legacy.data??[],{
   async remove(path){const result=await admin.storage.from('shasha-media').remove([path]);if(result.error)throw result.error;},
   async finish(path){const result=await admin.rpc('finish_screenshot_legacy_cleanup',{target:path});if(result.error)throw result.error;return result.data===true;}
  });
  return new Response(null,{status:ok&&replacementsOk&&legacyOk?204:503,headers:{'Cache-Control':'no-store'}});
}));
