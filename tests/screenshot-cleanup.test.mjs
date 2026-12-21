import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanupBatch} from '../supabase/functions/screenshot-cleanup/cleanup.ts';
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

