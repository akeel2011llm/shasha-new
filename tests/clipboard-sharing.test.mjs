import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('clipboard sharing requires approval and respects revocation',async()=>{
 const db=new PGlite();const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',c='10000000-0000-4000-8000-000000000003',id='20000000-0000-4000-8000-000000000001';
 try{
 await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const f of ['20261220174941_phase1_access.sql','20261221052659_phase2_clipboard.sql'])await db.exec(await readFile(new URL('../supabase/migrations/'+f,import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../supabase/migrations/20261221054745_phase2_clipboard_sharing.sql',import.meta.url),'utf8'));
 await db.query("insert into auth.users values ($1,'a@test.invalid',now()),($2,'b@test.invalid',now()),($3,'c@test.invalid',now())",[a,b,c]);
 await db.exec("update public.profiles set status='approved'");
 const as=async x=>{await db.exec('reset role; set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[x]);};
 const count=async()=>(await db.query('select count(*)::int n from public.clipboard_items')).rows[0].n;
 const share=async(email,enable)=>db.query('select public.manage_clipboard_share($1,$2,$3)',[id,email,enable]);
 await as(a);await db.query('select public.save_clipboard($1,$2)',[id,'sample']);await share('b@test.invalid',true);
 await as(b);assert.equal(await count(),1);assert.equal((await db.query('delete from public.clipboard_items where id=$1 returning id',[id])).rows.length,0);await assert.rejects(()=>share('c@test.invalid',true));
 await as(c);assert.equal(await count(),0);
 await db.exec('reset role');await db.query("update public.profiles set status='suspended' where id=$1",[a]);await as(b);assert.equal(await count(),0);
 await db.exec('reset role');await db.query("update public.profiles set status='approved' where id=$1",[a]);await as(a);await share('b@test.invalid',false);await as(b);assert.equal(await count(),0);
 }finally{await db.close();}
});
