import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

async function migrate(db, name) {
  await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
}

test('share recipient directory lists only verified approved accounts except the caller', async () => {
  const db = new PGlite();
  const owner = '11000000-0000-4000-8000-000000000001';
  const reader = '11000000-0000-4000-8000-000000000002';
  const admin = '11000000-0000-4000-8000-000000000003';
  const pending = '11000000-0000-4000-8000-000000000004';
  const suspended = '11000000-0000-4000-8000-000000000005';
  const removed = '11000000-0000-4000-8000-000000000006';
  const unverified = '11000000-0000-4000-8000-000000000007';
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key,bucket_id text,name text,metadata jsonb);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated; grant select on storage.objects to authenticated;`);
    await migrate(db, '20261220174941_phase1_access.sql');
    await migrate(db, '20261224090000_phase2_share_recipients.sql');
    await db.query(`insert into auth.users values
      ($1,'owner@test.invalid',now()),
      ($2,'zeta@test.invalid',now()),
      ($3,'admin@test.invalid',now()),
      ($4,'pending@test.invalid',now()),
      ($5,'suspended@test.invalid',now()),
      ($6,'removed@test.invalid',now()),
      ($7,'unverified@test.invalid',null)`, [owner, reader, admin, pending, suspended, removed, unverified]);
    await db.exec(`update public.profiles set status='approved'
        where id in ('${owner}','${reader}','${admin}','${unverified}');
      update public.profiles set status='suspended' where id='${suspended}';
      update public.profiles set status='removed' where id='${removed}';
      update public.profiles set role='admin' where id='${admin}';`);
    const as = async id => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
    };
    const list = () => db.query('select email from public.list_share_recipients()');

    await as(owner);
    assert.deepEqual((await list()).rows.map(row => row.email), ['admin@test.invalid', 'zeta@test.invalid']);
    // The directory does not lift profile RLS: an ordinary user still reads only their own profile row.
    assert.deepEqual((await db.query('select id from public.profiles')).rows.map(row => row.id), [owner]);

    await as(reader);
    assert.deepEqual((await list()).rows.map(row => row.email), ['admin@test.invalid', 'owner@test.invalid']);

    await as(admin);
    assert.deepEqual((await list()).rows.map(row => row.email), ['owner@test.invalid', 'zeta@test.invalid']);

    // Pending, suspended and unverified callers are rejected outright.
    for (const outsider of [pending, suspended, unverified]) {
      await as(outsider);
      await assert.rejects(() => list());
    }

    // Anonymous callers never gain execute permission.
    await db.exec('reset role; set role anon');
    await assert.rejects(() => list());
  } finally {
    await db.close();
  }
});
