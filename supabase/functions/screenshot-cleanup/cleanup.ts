export type Candidate={id:string;object_path:string;status:'pending'|'active'|'deleting';created_at:string;expires_at:string|null;base_bytes?:number|null};
export type CleanupOperations={
 claim:(item:Candidate)=>Promise<boolean>;
 remove:(path:string)=>Promise<void>;
 finish:(id:string)=>Promise<void>;
};
// Keep failed entries in the database for the next run. A metadata record is
// removed only after Storage confirms every object deletion. Layered rows also
// own a private redacted base object beside the flattened PNG.
export async function cleanupBatch(items:Candidate[],ops:CleanupOperations):Promise<boolean>{
 let failed=false;
 for(const item of items){
  if(!/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(item.object_path)){failed=true;continue;}
  try{
   if(item.status!=='deleting'&&!await ops.claim(item))continue;
   await ops.remove(item.object_path);
   if(item.base_bytes!=null)await ops.remove(`${item.object_path}/base`);
   await ops.finish(item.id);
  }catch{failed=true;}
 }
 return !failed;
}
