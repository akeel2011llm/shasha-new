import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('Phase 1 real PostgreSQL RLS and RPC negative tests (disposable PGlite)',async()=>{
 const db=new PGlite();
 const owner='10000000-0000-4000-8000-000000000001', alice='10000000-0000-4000-8000-000000000002', bob='10000000-0000-4000-8000-000000000003', unverified='10000000-0000-4000-8000-000000000004';
 try{
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,storage to authenticated,anon;
    grant execute on function auth.uid() to authenticated,anon;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key,bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant select,insert,update,delete on storage.objects to authenticated;
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261220174941_phase1_access.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261220175027_phase1_audit_hardening.sql',import.meta.url),'utf8'));
  await db.query("insert into auth.users values ($1,'owner@test.invalid',now()),($2,'alice@test.invalid',now()),($3,'bob@test.invalid',now()),($4,'pending@test.invalid',null)",[owner,alice,bob,unverified]);
  assert.equal((await db.query('select count(*)::int as n from public.profiles where status=\'pending\'')).rows[0].n,4);
  const bucket=(await db.query("select public,file_size_limit from storage.buckets where id='shasha-media'")).rows[0];assert.equal(bucket.public,false);assert.equal(Number(bucket.file_size_limit),5242880);
  await db.query("update public.profiles set status='approved',role='admin' where id=$1",[owner]);
  const asUser=async(id)=>{await db.exec('reset role; set role authenticated;');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);};
  const approved=async()=> (await db.query('select public.is_approved() as ok')).rows[0].ok;
  const action=async(id,status)=> db.query('select public.set_account_status($1,$2)',[id,status]);
  const denied=async(fn)=>assert.rejects(fn);
  await db.exec('set role anon');await denied(()=>db.query('select * from public.profiles'));await db.exec('reset role');
  await asUser(alice);assert.equal(await approved(),false);
  assert.equal((await db.query('select * from public.profiles')).rows.length,1);
  assert.equal((await db.query('select * from public.profiles where id=$1',[bob])).rows.length,0);
  await denied(()=>db.query("update public.profiles set status='approved' where id=$1",[alice]));
  await denied(()=>db.query("update public.profiles set role='admin' where id=$1",[alice]));
  await denied(()=>action(alice,'approved'));
  await denied(()=>db.query('select * from public.account_audit'));
  await denied(()=>db.query("insert into storage.objects values ($1,'shasha-media','x')",[alice]));
  assert.equal((await db.query('select * from storage.objects')).rows.length,0);
  await asUser(owner);assert.equal(await approved(),true);
  assert.equal((await db.query('select public.is_active_admin() as ok')).rows[0].ok,true);
  assert.equal((await db.query('select * from public.profiles')).rows.length,4);
  await denied(()=>action(owner,'removed'));
  await denied(()=>action(unverified,'approved'));
  await action(alice,'approved');await action(bob,'rejected');
  await asUser(alice);assert.equal(await approved(),true);
  assert.equal((await db.query('select * from public.profiles')).rows.length,1);
  await denied(()=>action(bob,'approved'));
  await asUser(bob);assert.equal(await approved(),false);
  await asUser(owner);await action(alice,'suspended');
  await asUser(alice);assert.equal(await approved(),false); // same JWT subject after revocation
  await asUser(owner);await action(alice,'approved');await action(alice,'removed');
  await denied(()=>action(alice,'approved'));
  await asUser(alice);assert.equal(await approved(),false);
  await db.exec('reset role');assert.equal((await db.query('select count(*)::int as n from public.account_audit')).rows[0].n,5);
 }finally{await db.close();}
});
