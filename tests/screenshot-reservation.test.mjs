import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('screenshot reservation enforces ownership and size without granting upload access',async()=>{
 const db=new PGlite();const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',id='20000000-0000-4000-8000-000000000001';
 try{
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text,metadata jsonb);`);
 await db.exec(await readFile(new URL('../supabase/migrations/20261220174941_phase1_access.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../supabase/phase2_screenshots_draft.sql',import.meta.url),'utf8'));
 await db.query("insert into auth.users values ($1,'a@test.invalid',now()),($2,'b@test.invalid',now())",[a,b]);await db.exec("update public.profiles set status='approved'");
 const as=async x=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[x]);};
 await as(a);const reserve=()=>db.query('select public.reserve_screenshot($1,$2,$3) p',[id,123,'image/png']);assert.equal((await reserve()).rows[0].p,a+'/'+id);assert.equal((await reserve()).rows[0].p,a+'/'+id);
 assert.equal((await db.query('select count(*)::int n from public.screenshot_items')).rows[0].n,0);
 await assert.rejects(()=>db.query('select public.reserve_screenshot($1,$2,$3)',['20000000-0000-4000-8000-000000000002',5242881,'image/png']));
 await assert.rejects(()=>db.query("insert into public.screenshot_items values ($1,$2,$3,1,'image/png','active',now(),null)",[id,a,a+'/'+id]));
 await as(b);await assert.rejects(()=>reserve());
 assert.equal((await db.query('select public.finalize_screenshot($1) ok',[id])).rows[0].ok,false);
 await db.exec('reset role');await db.query("insert into storage.objects values('shasha-media',$1,$2::jsonb)",[a+'/'+id,JSON.stringify({size:122,mimetype:'image/png'})]);
 await as(a);assert.equal((await db.query('select public.finalize_screenshot($1) ok',[id])).rows[0].ok,false);
 await db.exec('reset role');await db.query("update storage.objects set metadata=$1::jsonb where name=$2",[JSON.stringify({size:123,mimetype:'image/png'}),a+'/'+id]);
 await as(a);assert.equal((await db.query('select public.finalize_screenshot($1) ok',[id])).rows[0].ok,true);
 await as(b);assert.equal((await db.query('select count(*)::int n from public.screenshot_items')).rows[0].n,0);
 await db.exec('reset role');await db.query("update public.profiles set status='suspended' where id=$1",[a]);await as(a);await assert.rejects(()=>reserve());
 }finally{await db.close();}
});
