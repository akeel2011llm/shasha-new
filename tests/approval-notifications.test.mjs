import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('Verified pending registrations enqueue private deduplicated admin notifications', async()=>{
  const db=new PGlite();
  const admin='10000000-0000-4000-8000-000000000001', applicant='10000000-0000-4000-8000-000000000002', unverified='10000000-0000-4000-8000-000000000003', ordinary='10000000-0000-4000-8000-000000000004';
  try{
    // Disposable database. Vault and network are stubs; this test sends no real email.
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
      create schema net; create table net._http_response(id bigint,status_code integer,timed_out boolean);
      create table net.test_requests(id bigint generated always as identity,body jsonb,headers jsonb);
      create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer) returns bigint language sql as $$insert into net.test_requests(body,headers) values(body,headers) returning id$$;
      create schema extensions; create type extensions.http_header as (field text,value text);
      create type extensions.http_request as (method text,uri text,headers extensions.http_header[],content_type text,content text);
      create function extensions.http_header(field text,value text) returns extensions.http_header language sql as $$select row(field,value)::extensions.http_header$$;
      create table net.test_status(status integer); insert into net.test_status values(429);
      create function extensions.http(req extensions.http_request) returns table(status integer) language plpgsql as $$begin
        insert into net.test_requests(body,headers) values(req.content::jsonb,(select jsonb_object_agg(h.field,h.value) from unnest(req.headers) h));
        return query select s.status from net.test_status s; end$$;`);
    await db.exec(await readFile(new URL('../supabase/migrations/20261220174941_phase1_access.sql',import.meta.url),'utf8'));
    const folder=new URL('../supabase/migrations/',import.meta.url);
    const migration=(await readdir(folder)).find(n=>n.endsWith('_approval_notifications.sql'));
    const sql=await readFile(migration?new URL(migration,folder):new URL('../supabase/approval_notifications_draft.sql',import.meta.url),'utf8');
    await db.exec(sql.split('-- testable worker begins')[1].split('-- cron setup')[0]);
    const delivery=(await readdir(folder)).find(n=>n.endsWith('_approval_notification_delivery.sql'));
    const deliverySql=await readFile(delivery?new URL(delivery,folder):new URL('../supabase/approval_notification_delivery_draft.sql',import.meta.url),'utf8');
    await db.exec(deliverySql.split('-- testable worker begins')[1].split('-- cron setup')[0]);
    await db.query("insert into auth.users values ($1,'admin@test.invalid',now()),($2,'applicant@test.invalid',now()),($3,'unverified@test.invalid',null),($4,'ordinary@test.invalid',now())",[admin,applicant,unverified,ordinary]);
    await db.query("update public.profiles set status='approved',role='admin' where id=$1",[admin]);
    await db.query("update public.profiles set status='approved' where id=$1",[ordinary]);
    const run=()=>db.query('select shasha_private.process_approval_notifications()');
    const jobs=()=>db.query('select applicant_id,admin_id,state,attempts from shasha_private.approval_notifications order by applicant_id');
    const requests=()=>db.query('select id,body,headers from net.test_requests order by id');
    await run();await run();
    assert.deepEqual((await jobs()).rows,[{applicant_id:applicant,admin_id:admin,state:'queued',attempts:0}]);
    assert.equal((await requests()).rows.length,0); // No key, no send.
    await db.exec('set role authenticated');
    await assert.rejects(()=>run());
    await assert.rejects(()=>jobs());
    await db.exec('reset role; set role anon');
    await assert.rejects(()=>run());
    await db.exec("reset role; insert into vault.decrypted_secrets values ('shasha_approval_resend_key','test-key-only-not-real')");
    await run();assert.equal((await jobs()).rows[0].state,'sending');assert.equal((await requests()).rows.length,0);
    await run();
    const first=(await requests()).rows[0];
    assert.equal((await requests()).rows.length,1);
    assert.deepEqual(first.body.to,['admin@test.invalid']);
    assert.ok(!JSON.stringify(first.body).includes('applicant@test.invalid'));
    assert.equal((await jobs()).rows[0].state,'queued');
    await db.exec("update shasha_private.approval_notifications set next_attempt_at=now()-interval '1 minute'");
    await db.exec('update net.test_status set status=200');
    await run();await run();const second=(await requests()).rows[1];
    assert.equal(second.headers['Idempotency-Key'],first.headers['Idempotency-Key']);
    await run();await run();assert.equal((await jobs()).rows[0].state,'accepted');
    assert.equal((await requests()).rows.length,2);
    // Verification is required. A registration decided before dispatch is cancelled.
    await db.query('update auth.users set email_confirmed_at=now() where id=$1',[unverified]);
    await db.exec('delete from vault.decrypted_secrets');await run();
    assert.equal((await jobs()).rows[1].state,'queued');
    await db.query("update public.profiles set status='rejected' where id=$1",[unverified]);await run();
    assert.equal((await jobs()).rows[1].state,'cancelled');
  }finally{await db.close();}
});
