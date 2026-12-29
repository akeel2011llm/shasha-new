export type Candidate={id:string;object_path:string;status:'pending'|'active'|'deleting';created_at:string;expires_at:string|null;base_bytes?:number|null};
export type CleanupOperations={
 claim:(item:Candidate)=>Promise<boolean>;
 remove:(path:string)=>Promise<void>;
 finish:(id:string)=>Promise<void>;
};
export type ReplacementCandidate={id:string;object_path:string;base_bytes:number|null};
export type ReplacementCleanupOperations={
 claim:(id:string)=>Promise<boolean>;
 remove:(path:string)=>Promise<void>;
 finish:(id:string)=>Promise<boolean>;
};
export type LegacyCleanupOperations={
 remove:(path:string)=>Promise<void>;
 finish:(path:string)=>Promise<boolean>;
};
// The first two components are owner/item UUIDs; replacements add a third,
// server-generated version UUID. Never delete an arbitrary object path.
const screenshotPath=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?$/i;
// Keep failed entries in the database for the next run. A metadata record is
// removed only after Storage confirms object deletion. Layered rows own a
// private redacted base object; newer one-copy rows have no flattened object at
// object_path, and Storage object removal is idempotent for a missing copy.
export async function cleanupBatch(items:Candidate[],ops:CleanupOperations):Promise<boolean>{
 let failed=false;
 for(const item of items){
   if(!screenshotPath.test(item.object_path)){failed=true;continue;}
  try{
   if(item.status!=='deleting'&&!await ops.claim(item))continue;
   await ops.remove(item.object_path);
   if(item.base_bytes!=null)await ops.remove(`${item.object_path}/base`);
   await ops.finish(item.id);
  }catch{failed=true;}
 }
 return !failed;
}

// Legacy layered rows stored a redundant flattened object at object_path;
// one-copy layered rows keep only object_path/base. Delete the flattened copy
// of migrated rows after the migration has switched them to the base-only
// layout. Storage failure retains the entry for the next run.
export async function cleanupLegacyObjects(items:{object_path:string}[],ops:LegacyCleanupOperations):Promise<boolean>{
 let failed=false;
 for(const item of items){
  if(!screenshotPath.test(item.object_path)){failed=true;continue;}
  try{
   await ops.remove(item.object_path);
   if(!await ops.finish(item.object_path))failed=true;
  }catch{failed=true;}
 }
 return !failed;
}

// Jobs are claimed by the service-role RPC before deletion; a staged upload
// cannot be finalized once claimed. The RPC also rejects a path still used by
// an active screenshot. Storage failure retains the job for the next run.
export async function cleanupReplacements(items:ReplacementCandidate[],ops:ReplacementCleanupOperations):Promise<boolean>{
 let failed=false;
 for(const item of items){
  if(!screenshotPath.test(item.object_path)){failed=true;continue;}
  try{
   if(!await ops.claim(item.id))continue;
   await ops.remove(item.object_path);
   if(item.base_bytes!=null)await ops.remove(`${item.object_path}/base`);
   if(!await ops.finish(item.id))failed=true;
  }catch{failed=true;}
 }
 return !failed;
}
