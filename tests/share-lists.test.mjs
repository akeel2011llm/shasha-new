import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

async function migrate(db, name) {
  await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
}

test('share lists are owner-only, report recipient status and disappear on revocation', async () => {
  const db = new PGlite();
  const a = '10000000-0000-4000-8000-000000000001';
  const b = '10000000-0000-4000-8000-000000000002';
  const c = '10000000-0000-4000-8000-000000000003';
  const textId = '20000000-0000-4000-8000-000000000001';
  const otherTextId = '20000000-0000-4000-8000-000000000003';
  const imageId = '20000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create schema storage;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claim.role',true)$$;
      grant usage on schema auth to authenticated,service_role; grant execute on function auth.uid(),auth.role() to authenticated,service_role;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key,bucket_id text,name text,metadata jsonb);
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
    await db.query("insert into auth.users values ($1,'owner@test.invalid',now()),($2,'reader@test.invalid',now()),($3,'other@test.invalid',now())", [a, b, c]);
    await db.exec("update public.profiles set status='approved'; update public.profiles set role='admin' where id='" + c + "'");
    await db.exec(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,created_at,expires_at)
      values ('${imageId}','${a}','${a}/${imageId}',10,'image/png','active',now(),null)`);
    const as = async id => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
    };
    const listText = () => db.query('select * from public.list_clipboard_shares()');
    const listImage = () => db.query('select * from public.list_screenshot_shares()');

    await as(a);
    await db.query('select public.save_clipboard($1,$2)', [textId, 'private test text']);
    await db.query('select public.save_clipboard($1,$2)', [otherTextId, 'unshared text']);
    assert.deepEqual((await listText()).rows, []);
    assert.deepEqual((await listImage()).rows, []);
    assert.equal((await db.query('select public.manage_clipboard_share($1,$2,true) ok', [textId, 'reader@test.invalid'])).rows[0].ok, true);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [imageId, 'reader@test.invalid'])).rows[0].ok, true);

    const textShares = (await listText()).rows;
    assert.equal(textShares.length, 1);
    assert.equal(textShares[0].item_id, textId);
    assert.equal(textShares[0].recipient_email, 'reader@test.invalid');
    assert.equal(textShares[0].recipient_status, 'approved');
    assert.ok(textShares[0].shared_at);
    const imageShares = (await listImage()).rows;
    assert.equal(imageShares.length, 1);
    assert.equal(imageShares[0].item_id, imageId);
    assert.equal(imageShares[0].recipient_email, 'reader@test.invalid');
    assert.equal(imageShares[0].recipient_status, 'approved');
    assert.deepEqual(Object.keys(imageShares[0]).sort(), ['item_id', 'recipient_email', 'recipient_status', 'shared_at']);
    assert.equal('share_layers' in imageShares[0], false);

    // An approved recipient and an approved administrator only ever see their
    // own (empty) lists; sharing an item does not reveal its recipient list.
    for (const outsider of [b, c]) {
      await as(outsider);
      assert.deepEqual((await listText()).rows, []);
      assert.deepEqual((await listImage()).rows, []);
    }

    await db.exec('reset role');
    await db.exec(`insert into storage.objects(id,bucket_id,name) values (gen_random_uuid(),'shasha-media','${a}/${imageId}')`);
    await db.query("update public.profiles set status='suspended' where id=$1", [b]);
    await as(a);
    assert.equal((await listText()).rows[0].recipient_status, 'suspended');
    assert.equal((await listImage()).rows[0].recipient_status, 'suspended');
    assert.equal((await db.query('select public.manage_clipboard_share($1,$2,false) ok', [textId, 'reader@test.invalid'])).rows[0].ok, true);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,false) ok', [imageId, 'reader@test.invalid'])).rows[0].ok, true);
    assert.deepEqual((await listText()).rows, []);
    assert.deepEqual((await listImage()).rows, []);

    // Expired items drop out of the owner's recipient lists immediately.
    await db.query('select public.manage_clipboard_share($1,$2,true)', [textId, 'reader@test.invalid']);
    await db.query('select public.manage_screenshot_share($1,$2,true)', [imageId, 'reader@test.invalid']);
    await db.exec('reset role');
    await db.query("update public.clipboard_items set expires_at=now()-interval '1 second' where id=$1", [textId]);
    await db.query("update public.screenshot_items set expires_at=now()-interval '1 second' where id=$1", [imageId]);
    await as(a);
    assert.deepEqual((await listText()).rows, []);
    assert.deepEqual((await listImage()).rows, []);

    // Suspended owners cannot list shares even for their remaining items.
    await db.query('select public.manage_clipboard_share($1,$2,true)', [otherTextId, 'reader@test.invalid']);
    await db.exec('reset role');
    await db.query("update public.profiles set status='suspended' where id=$1", [a]);
    await as(a);
    await assert.rejects(() => listText());
    await assert.rejects(() => listImage());

    // Anonymous callers never reach either function.
    await db.exec('reset role; set role anon');
    await assert.rejects(() => listText());
    await assert.rejects(() => listImage());
  } finally {
    await db.close();
  }
});
