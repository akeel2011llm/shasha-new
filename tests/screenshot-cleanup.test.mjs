import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanupBatch,cleanupLegacyObjects} from '../supabase/functions/screenshot-cleanup/cleanup.ts';
const item={id:'20000000-0000-4000-8000-000000000001',object_path:'10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001',status:'pending',created_at:'2020-01-01T00:00:00Z',expires_at:null};
test('cleanup does not discard metadata after storage failure and skips changed items',async()=>{
 let finished=0,removed=0;
 assert.equal(await cleanupBatch([item],{claim:async()=>true,remove:async()=>{removed++;throw Error('network')},finish:async()=>{finished++}}),false);
 assert.equal(removed,1);assert.equal(finished,0);
 assert.equal(await cleanupBatch([item],{claim:async()=>false,remove:async()=>{removed++},finish:async()=>{finished++}}),true);
 assert.equal(removed,1);assert.equal(finished,0);
 assert.equal(await cleanupBatch([{...item,object_path:'other/path'}],{claim:async()=>true,remove:async()=>{removed++},finish:async()=>{finished++}}),false);
 assert.equal(removed,1);assert.equal(finished,0);
 assert.equal(await cleanupBatch([{...item,status:'deleting'}],{claim:async()=>{throw Error('unneeded')},remove:async()=>{removed++},finish:async()=>{finished++}}),true);
 assert.equal(removed,2);assert.equal(finished,1);
});
test('cleanup removes the private base object of layered screenshots before metadata',async()=>{
 const removed=[];let finished=0;
 const layered={...item,status:'deleting',base_bytes:456};
 assert.equal(await cleanupBatch([layered],{claim:async()=>false,remove:async path=>{removed.push(path)},finish:async()=>{finished++}}),true);
 // New one-copy layered rows have no object at object_path; removing that
 // path is idempotent and still covers legacy two-copy rows.
 assert.deepEqual(removed,[layered.object_path,`${layered.object_path}/base`]);
 assert.equal(finished,1);
 // If base removal fails, metadata stays for a later retry.
 const partial=[];
 assert.equal(await cleanupBatch([layered],{claim:async()=>false,remove:async path=>{partial.push(path);if(partial.length===2)throw Error('base failed')},finish:async()=>{finished++}}),false);
 assert.deepEqual(partial,[layered.object_path,`${layered.object_path}/base`]);
 assert.equal(finished,1);
});
test('legacy flattened objects are removed only after Storage accepts deletion',async()=>{
 const removed=[];const finished=[];
 const legacy={object_path:'10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001'};
 assert.equal(await cleanupLegacyObjects([legacy],{remove:async path=>{removed.push(path)},finish:async path=>{finished.push(path);return true}}),true);
 assert.deepEqual(removed,[legacy.object_path]);
 assert.deepEqual(finished,[legacy.object_path]);
 // Storage failure keeps the entry for the next run.
 let finishCalled=false;
 assert.equal(await cleanupLegacyObjects([legacy],{remove:async()=>{throw Error('storage unavailable')},finish:async()=>{finishCalled=true;return true}}),false);
 assert.equal(finishCalled,false);
 // Invalid paths are refused and a failed RPC finish retains failed status.
 assert.equal(await cleanupLegacyObjects([{object_path:'../bad'}],{remove:async()=>{throw Error('should not remove')},finish:async()=>true}),false);
 assert.equal(await cleanupLegacyObjects([legacy],{remove:async()=>{},finish:async()=>false}),false);
});
