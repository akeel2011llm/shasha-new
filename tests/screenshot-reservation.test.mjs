import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('screenshot reservation enforces ownership and size without granting upload access',async()=>{
 const db=new PGlite();const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',id='20000000-0000-4000-8000-000000000001';
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claim.role',true)$$;
 grant usage on schema auth to authenticated,service_role;grant execute on function auth.uid(),auth.role() to authenticated,service_role;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text,metadata jsonb);
 alter table storage.objects enable row level security;grant usage on schema storage to authenticated,service_role;grant select on storage.objects to authenticated,service_role;`);
 for(const name of [
  '20261220174941_phase1_access.sql','20261221052659_phase2_clipboard.sql','20261221054745_phase2_clipboard_sharing.sql',
  '20261221064551_phase2_screenshots.sql','20261223090000_phase2_share_lists.sql','20261224090100_phase2_screenshot_replace.sql',
  '20261225090000_phase2_screenshot_layers.sql','20261225090100_phase2_screenshot_staged_replace.sql',
  '20261226090000_phase2_screenshot_layer_sharing.sql','20261228090000_phase2_screenshot_quota_error.sql',
  '20261229090000_phase2_screenshot_single_copy.sql',
 ]) await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'));
 await db.query("insert into auth.users values ($1,'a@test.invalid',now()),($2,'b@test.invalid',now())",[a,b]);await db.exec("update public.profiles set status='approved'");
 const as=async x=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[x]);};
 await as(a);const reserve=()=>db.query('select public.reserve_screenshot($1,$2,$3) p',[id,123,'image/png']);assert.equal((await reserve()).rows[0].p,a+'/'+id);assert.equal((await reserve()).rows[0].p,a+'/'+id);
 assert.equal((await db.query('select count(*)::int n from public.screenshot_items')).rows[0].n,0);
 await assert.rejects(()=>db.query('select public.reserve_screenshot($1,$2,$3)',['20000000-0000-4000-8000-000000000002',5242881,'image/png']));
 await assert.rejects(()=>db.query("insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,created_at,expires_at) values ($1,$2,$3,1,'image/png','active',now(),null)",[id,a,a+'/'+id]));
 await as(b);await assert.rejects(()=>reserve());
 assert.equal((await db.query('select public.finalize_screenshot($1) ok',[id])).rows[0].ok,false);
 await db.exec('reset role');await db.query("insert into storage.objects values('shasha-media',$1,$2::jsonb)",[a+'/'+id,JSON.stringify({size:122,mimetype:'image/png'})]);
 await as(a);assert.equal((await db.query('select public.finalize_screenshot($1) ok',[id])).rows[0].ok,false);
 await db.exec('reset role');await db.query("update storage.objects set metadata=$1::jsonb where name=$2",[JSON.stringify({size:123,mimetype:'image/png'}),a+'/'+id]);
 await as(a);assert.equal((await db.query('select public.finalize_screenshot($1) ok',[id])).rows[0].ok,true);
 assert.equal((await db.query('select public.finalize_screenshot($1) ok',[id])).rows[0].ok,true);
 assert.equal((await reserve()).rows[0].p,a+'/'+id);
 await as(b);assert.equal((await db.query('select count(*)::int n from public.screenshot_items')).rows[0].n,0);
 assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n,0);
 await as(a);assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n,1);
 assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok',[id,'b@test.invalid'])).rows[0].ok,true);
 await as(b);assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n,1);
 assert.equal((await db.query('select public.mark_screenshot_deleting($1) ok',[id])).rows[0].ok,false);
 await db.exec('reset role');await db.query("update public.profiles set status='suspended' where id=$1",[a]);
 await as(b);assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n,0);
 await db.exec('reset role');await db.query("update public.profiles set status='approved' where id=$1",[a]);
 await as(a);assert.equal((await db.query('select public.manage_screenshot_share($1,$2,false) ok',[id,'b@test.invalid'])).rows[0].ok,true);
 await as(b);assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n,0);
 await as(a);assert.equal((await db.query("select public.set_screenshot_expiry($1,now()+interval '1 day') ok",[id])).rows[0].ok,true);
 await db.exec('reset role');await db.query("update public.screenshot_items set expires_at=now()-interval '1 second' where id=$1",[id]);
 await as(a);assert.equal((await db.query('select count(*)::int n from public.screenshot_items')).rows[0].n,0);
 assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n,0);
 assert.equal((await db.query('select public.set_screenshot_expiry($1,null) ok',[id])).rows[0].ok,false);
 await db.exec('reset role');await db.query("update public.profiles set status='suspended' where id=$1",[a]);await as(a);await assert.rejects(()=>reserve());
 }finally{await db.close();}
});
