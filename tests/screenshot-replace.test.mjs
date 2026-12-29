import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

async function migrate(db, name) {
  await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
}

test('screenshot replacement is owner-only, preserves identity/shares and enforces quota', async () => {
  const db = new PGlite();
  const owner = '12000000-0000-4000-8000-000000000001';
  const reader = '12000000-0000-4000-8000-000000000002';
  const admin = '12000000-0000-4000-8000-000000000003';
  const target = '22000000-0000-4000-8000-000000000001';
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create schema storage;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claim.role',true)$$;
      grant usage on schema auth to authenticated,service_role; grant execute on function auth.uid(),auth.role() to authenticated,service_role;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,metadata jsonb);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated,service_role; grant select on storage.objects to authenticated,service_role;`);
    for (const name of [
      '20261220174941_phase1_access.sql',
      '20261221052659_phase2_clipboard.sql',
      '20261221054745_phase2_clipboard_sharing.sql',
      '20261221064551_phase2_screenshots.sql',
      '20261223090000_phase2_share_lists.sql',
      '20261224090100_phase2_screenshot_replace.sql',
      '20261225090000_phase2_screenshot_layers.sql',
      '20261225090100_phase2_screenshot_staged_replace.sql',
      '20261226090000_phase2_screenshot_layer_sharing.sql',
      '20261228090000_phase2_screenshot_quota_error.sql',
      '20261229090000_phase2_screenshot_single_copy.sql',
    ]) {
      await migrate(db, name);
    }
    await db.query(`insert into auth.users values
      ($1,'owner@test.invalid',now()),($2,'reader@test.invalid',now()),($3,'admin@test.invalid',now())`, [owner, reader, admin]);
    await db.exec(`update public.profiles set status='approved'; update public.profiles set role='admin' where id='${admin}'`);
    await db.exec(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,created_at,expires_at)
      values ('${target}','${owner}','${owner}/${target}',100,'image/png','active',now(),null)`);
    await db.exec(`insert into storage.objects(id,bucket_id,name,metadata)
      values (gen_random_uuid(),'shasha-media','${owner}/${target}','{"size":100,"mimetype":"image/png"}')`);
    const as = async id => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
    };
    const prepare = (id, size) => db.query('select public.prepare_screenshot_replace($1,$2) ok', [id, size]);
    const finalize = (id, size) => db.query('select public.finalize_screenshot_replace($1,$2) ok', [id, size]);

    await as(owner);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [target, 'reader@test.invalid'])).rows[0].ok, true);
    assert.equal((await prepare(target, 200)).rows[0].ok, true);
    // Metadata cannot be finalized until Storage reports the matching new object.
    assert.equal((await finalize(target, 200)).rows[0].ok, false);
    await db.exec('reset role');
    await db.exec(`update storage.objects set metadata='{"size":200,"mimetype":"image/png"}' where name='${owner}/${target}'`);
    await as(owner);
    assert.equal((await finalize(target, 200)).rows[0].ok, true);
    const updated = (await db.query("select id,owner_id,byte_size,mime_type,status from public.screenshot_items where id=$1", [target])).rows[0];
    assert.deepEqual(updated, { id: target, owner_id: owner, byte_size: 200, mime_type: 'image/png', status: 'active' });

    // The replacement keeps the item's identity, so the existing share still works.
    await as(reader);
    assert.deepEqual((await db.query('select id from public.screenshot_items where id=$1', [target])).rows, [{ id: target }]);
    assert.equal((await prepare(target, 300)).rows[0].ok, false);
    assert.equal((await finalize(target, 300)).rows[0].ok, false);
    await as(admin);
    assert.equal((await prepare(target, 300)).rows[0].ok, false);
    assert.equal((await finalize(target, 300)).rows[0].ok, false);

    // Size bounds are validated before any quota decision.
    await db.exec('reset role');
    await db.exec(`update storage.objects set metadata='{"size":200,"mimetype":"image/png"}' where name='${owner}/${target}'`);
    await as(owner);
    await assert.rejects(() => prepare(target, 0));
    await assert.rejects(() => prepare(target, 5242881));
    // Expired items cannot be replaced.
    await db.exec('reset role');
    await db.query("update public.screenshot_items set expires_at=now()-interval '1 second' where id=$1", [target]);
    await as(owner);
    assert.equal((await prepare(target, 300)).rows[0].ok, false);

    // Quota: fill 256 MiB with 53 five-megabyte items plus this item, leaving
    // no room for a full 5 MiB replacement but room for a small one.
    await db.exec('reset role');
    await db.query("update public.screenshot_items set expires_at=null where id=$1", [target]);
    for (let index = 0; index < 53; index += 1) {
      const extra = `22000000-0000-4000-8000-${String(100 + index).padStart(12, '0')}`;
      await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status)
        values ($1,$2,$3,5000000,'image/png','active')`, [extra, owner, `${owner}/${extra}`]);
    }
    await as(owner);
    assert.equal((await prepare(target, 5242880)).rows[0].ok, false);
    assert.equal((await prepare(target, 100)).rows[0].ok, true);

    // A suspended owner is rejected before any item lookup.
    await db.exec('reset role');
    await db.query("update public.profiles set status='suspended' where id=$1", [owner]);
    await as(owner);
    await assert.rejects(() => prepare(target, 100));
    await assert.rejects(() => finalize(target, 100));

    await db.exec('reset role; set role anon');
    await assert.rejects(() => prepare(target, 100));
    await assert.rejects(() => finalize(target, 100));
  } finally {
    await db.close();
  }
});
