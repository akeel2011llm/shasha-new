import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('clipboard owner isolation, quota and account suspension',async()=>{
 const db=new PGlite();const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',id='20000000-0000-4000-8000-000000000001';
 try{
  await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage; create schema cron;
   create function cron.schedule(text,text,text) returns integer language sql as $$select 1$$;
   create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
   create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261220174941_phase1_access.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261221052659_phase2_clipboard.sql',import.meta.url),'utf8'));
  await db.query("insert into auth.users values ($1,'a@test.invalid',now()),($2,'b@test.invalid',now())",[a,b]);
  await db.exec("update public.profiles set status='approved'");
  const as=async x=>{await db.exec('reset role; set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[x]);};
  await as(a);await db.query('select public.save_clipboard($1,$2)',[id,'test content']);await db.query('select public.save_clipboard($1,$2)',[id,'test content']);
  assert.equal((await db.query('select count(*)::int n from public.clipboard_items')).rows[0].n,1);
  await assert.rejects(()=>db.query('select public.save_clipboard($1,$2)',[id,'changed']));
  await assert.rejects(()=>db.query('select public.save_clipboard($1,$2)', ['20000000-0000-4000-8000-000000000003','x'.repeat(65537)]));
  await as(b);assert.equal((await db.query('select count(*)::int n from public.clipboard_items')).rows[0].n,0);
  assert.equal((await db.query('delete from public.clipboard_items where id=$1 returning id',[id])).rows.length,0);
  await assert.rejects(()=>db.query('select public.save_clipboard($1,$2)',[id,'test content']));
  await db.exec('reset role');await db.query("update public.profiles set status='suspended' where id=$1",[a]);await as(a);
  assert.equal((await db.query('select count(*)::int n from public.clipboard_items')).rows[0].n,0);
  await assert.rejects(()=>db.query('select public.save_clipboard($1,$2)',[id,'test content']));
 }finally{await db.close();}
});

