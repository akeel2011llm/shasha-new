import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {
  MAX_LAYER_BYTES, normalizeLayerDocument, parseLayerDocumentText,
} from '../supabase/functions/screenshot-upload/layers.ts';

const arrow = {id: 'a1', type: 'arrow', from: {x: 1, y: 2}, to: {x: 30, y: 40}, color: '#e5484d', size: 2};
const rect = {id: 'r1', type: 'rect', x: 5, y: 6, w: 20, h: 30, color: '#2563eb', size: 3, fill: true, opacity: 80};
const pen = {id: 'p1', type: 'pen', points: [{x: 1, y: 1}, {x: 4, y: 5}], color: '#138a4b', size: 4};
const highlight = {id: 'h1', type: 'highlight', points: [{x: 8, y: 9}], color: '#f2b01e', size: 6, opacity: 40};
const text = {id: 't1', type: 'text', x: 10, y: 12, text: 'مرحبا', color: '#111827', size: 5, rtl: true};
const step = {id: 's1', type: 'step', x: 20, y: 22, number: 1, color: '#ffffff', size: 7, opacity: 90};
const ellipse = {id: 'e1', type: 'ellipse', x: 2, y: 3, w: 14, h: 15, color: '#e5484d', size: 2};
const doc = {version: 1, width: 640, height: 480, items: [arrow, rect, ellipse, pen, highlight, text, step]};

test('layer documents accept only known drawable marks and strip unknown fields', () => {
  const normalized = normalizeLayerDocument({
    ...doc,
    extra: 'dropped',
    items: [{...arrow, color: '#2563eb', opacity: 50, malicious: '<script>'}, {...rect, fill: false}, ellipse, pen, highlight, text, step],
  }, 640, 480);
  assert.ok(normalized);
  assert.equal(normalized.version, 1);
  assert.equal('extra' in normalized, false);
  assert.deepEqual(normalized.items[0], {...arrow, color: '#2563eb', opacity: 50});
  assert.equal('malicious' in normalized.items[0], false);
  assert.equal('rtl' in normalized.items[0], false);
  assert.deepEqual(normalized.items.map(item => item.type), ['arrow', 'rect', 'ellipse', 'pen', 'highlight', 'text', 'step']);
  assert.deepEqual(normalized.items[2], ellipse);
  assert.equal('opacity' in normalized.items[2], false);
});

test('layer documents reject redactions, invalid geometry, duplicate ids and mismatched dimensions', () => {
  const redact = {id: 'x1', type: 'redact', x: 0, y: 0, w: 10, h: 10};
  assert.equal(normalizeLayerDocument({...doc, items: [redact]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [arrow, {...arrow}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...arrow, id: ''}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...arrow, color: 'red'}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...arrow, size: 25}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...arrow, opacity: 5}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...arrow, from: {x: Number.NaN, y: 1}}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...pen, points: []}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...text, text: '   '}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...text, rtl: 'yes'}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...rect, fill: 1}]}), null);
  assert.equal(normalizeLayerDocument({...doc, items: [{...step, number: 0}]}), null);
  assert.equal(normalizeLayerDocument({...doc, width: 0}), null);
  assert.equal(normalizeLayerDocument({...doc, version: 2}), null);
  assert.equal(normalizeLayerDocument(doc, 641, 480), null);
  assert.equal(normalizeLayerDocument(doc, 640, 479), null);
  assert.equal(normalizeLayerDocument({version: 1, width: 1, height: 1, items: {}}), null);
  assert.deepEqual(parseLayerDocumentText(JSON.stringify(doc)), doc);
  assert.equal(parseLayerDocumentText('not json'), null);
  assert.equal(parseLayerDocumentText(null), null);
  const oversized = JSON.stringify({...doc, padding: 'x'.repeat(MAX_LAYER_BYTES)});
  assert.equal(parseLayerDocumentText(oversized), null);
});

test('layered screenshot storage is owner-only, quota-counted, finalized and share-safe', async () => {
  const db = new PGlite();
  const owner = '13000000-0000-4000-8000-000000000001';
  const reader = '13000000-0000-4000-8000-000000000002';
  const admin = '13000000-0000-4000-8000-000000000003';
  const id = '23000000-0000-4000-8000-000000000001';
  const target = '23000000-0000-4000-8000-000000000002';
  const flat = '23000000-0000-4000-8000-000000000003';
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,metadata jsonb);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated; grant select on storage.objects to authenticated;`);
    for (const name of [
      '20261220174941_phase1_access.sql',
      '20261221052659_phase2_clipboard.sql',
      '20261221054745_phase2_clipboard_sharing.sql',
      '20261221064551_phase2_screenshots.sql',
      '20261223090000_phase2_share_lists.sql',
      '20261224090100_phase2_screenshot_replace.sql',
      '20261225090000_phase2_screenshot_layers.sql',
      '20261226090000_phase2_screenshot_layer_sharing.sql',
    ]) {
      await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
    }
    await db.query(`insert into auth.users values
      ($1,'owner@test.invalid',now()),($2,'reader@test.invalid',now()),($3,'admin@test.invalid',now())`, [owner, reader, admin]);
    await db.exec(`update public.profiles set status='approved'; update public.profiles set role='admin' where id='${admin}'`);
    const as = async userId => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [userId]);
    };
    const layersFor = docValue => db.query('select public.get_screenshot_layers($1) layers', [id]);
    const storageNames = async () => (await db.query('select name from storage.objects order by name')).rows.map(row => row.name);
    const reserve = () => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb) path', [id, 1000, 'image/png', 700, JSON.stringify(doc)]);
    const finalize = () => db.query('select public.finalize_screenshot($1) ok', [id]);

    await as(owner);
    // Layered payload bounds and approval are enforced before any quota work.
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 5242881, 'image/png', 700, JSON.stringify(doc)]));
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 1000, 'image/png', 0, JSON.stringify(doc)]));
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 1000, 'image/png', 700, JSON.stringify([])]));
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 1000, 'image/png', 700, 'null']));
    assert.equal((await reserve()).rows[0].path, `${owner}/${id}`);
    assert.equal((await reserve()).rows[0].path, `${owner}/${id}`);
    // A layered row cannot be reused as a different payload or as a flat one.
    await assert.rejects(() => db.query('select public.reserve_screenshot($1,$2,$3)', [id, 1000, 'image/png']));
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 1001, 'image/png', 700, JSON.stringify(doc)]));

    // Layer data and base metadata are not exposed through ordinary table reads.
    await assert.rejects(() => db.query('select annotations from public.screenshot_items'));
    await assert.rejects(() => db.query('select base_bytes from public.screenshot_items'));
    assert.equal((await db.query('select count(*)::int n from public.screenshot_items')).rows[0].n, 0);

    // Both Storage objects must exist with matching metadata before activation.
    assert.equal((await finalize()).rows[0].ok, false);
    await db.exec('reset role');
    await db.query("insert into storage.objects(bucket_id,name,metadata) values('shasha-media',$1,$2::jsonb)", [`${owner}/${id}`, JSON.stringify({size: 1000, mimetype: 'image/png'})]);
    await as(owner);
    assert.equal((await finalize()).rows[0].ok, false);
    await db.exec('reset role');
    await db.query("insert into storage.objects(bucket_id,name,metadata) values('shasha-media',$1,$2::jsonb)", [`${owner}/${id}/base`, JSON.stringify({size: 699, mimetype: 'image/png'})]);
    await as(owner);
    assert.equal((await finalize()).rows[0].ok, false);
    await db.exec('reset role');
    await db.query("update storage.objects set metadata=$1::jsonb where name=$2", [JSON.stringify({size: 700, mimetype: 'image/png'}), `${owner}/${id}/base`]);
    await as(owner);
    assert.equal((await finalize()).rows[0].ok, true);
    assert.equal((await finalize()).rows[0].ok, true);
    assert.deepEqual((await layersFor()).rows[0].layers, doc);
    assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n, 2);

    // Recipients keep access to the flattened image and shares, never layers or the base.
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    await as(reader);
    assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n, 1);
    assert.deepEqual(await storageNames(), [`${owner}/${id}`]);
    assert.equal((await layersFor()).rows[0].layers, null);
    await assert.rejects(() => db.query('select annotations from public.screenshot_items'));
    await assert.rejects(() => db.query('select share_layers from shasha_private.screenshot_shares'));
    assert.deepEqual((await db.query('select * from public.list_screenshot_shares()')).rows, []);
    assert.equal((await db.query('select public.set_screenshot_layer_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, false);
    await as(owner);
    assert.deepEqual((await db.query('select share_layers from public.list_screenshot_shares() where item_id=$1', [id])).rows, [{share_layers: false}]);
    assert.equal((await db.query('select public.set_screenshot_layer_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    assert.deepEqual((await db.query('select share_layers from public.list_screenshot_shares() where item_id=$1', [id])).rows, [{share_layers: true}]);
    await as(reader);
    assert.deepEqual(await storageNames(), [`${owner}/${id}`, `${owner}/${id}/base`]);
    assert.deepEqual((await layersFor()).rows[0].layers, doc);
    await assert.rejects(() => db.query('select annotations from public.screenshot_items'));
    await db.exec('reset role');
    await db.query("update public.profiles set status='suspended' where id=$1", [reader]);
    await as(reader);
    assert.equal((await layersFor()).rows[0].layers, null, 'recipient suspension blocks fresh layer reads');
    assert.deepEqual(await storageNames(), [], 'recipient suspension blocks both downloads');
    await as(owner);
    assert.equal((await db.query('select public.set_screenshot_layer_share($1,$2,false) ok', [id, 'reader@test.invalid'])).rows[0].ok, true,
      'owner can revoke layers while a recipient is suspended');
    await db.exec('reset role');
    await db.query("update public.profiles set status='approved' where id=$1", [reader]);
    await as(reader);
    assert.equal((await layersFor()).rows[0].layers, null, 'restored approval cannot restore revoked layers');
    await as(owner);
    assert.equal((await db.query('select public.set_screenshot_layer_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    await as(reader);
    assert.deepEqual((await layersFor()).rows[0].layers, doc, 'a new explicit grant enables layers again');
    await as(owner);
    assert.equal((await db.query('select public.set_screenshot_layer_share($1,$2,false) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    await as(reader);
    assert.deepEqual(await storageNames(), [`${owner}/${id}`]);
    assert.equal((await layersFor()).rows[0].layers, null);
    await as(admin);
    assert.equal((await layersFor()).rows[0].layers, null);

    // Revocation blocks fresh downloads and layer reads immediately.
    await as(owner);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,false) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    await as(reader);
    assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n, 0);
    await as(owner);
    assert.equal((await db.query('select public.set_screenshot_layer_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, false, 'no image share cannot enable layers');
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    assert.equal((await db.query('select public.set_screenshot_layer_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);

    // Suspension blocks reservations and owner layer access.
    await db.exec('reset role');
    await db.query("update public.profiles set status='suspended' where id=$1", [owner]);
    await as(owner);
    await assert.rejects(() => reserve());
    assert.equal((await layersFor()).rows[0].layers, null);
    assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n, 0);
    await as(reader);
    assert.equal((await layersFor()).rows[0].layers, null, 'suspended owner also blocks recipient layer reads');
    assert.deepEqual(await storageNames(), [], 'suspended owner blocks recipient downloads');
    await db.exec('reset role');
    await db.query("update public.profiles set status='approved' where id=$1", [owner]);
    await as(owner);
    assert.equal((await layersFor()).rows[0].layers !== null, true);
    await as(reader);
    assert.deepEqual((await layersFor()).rows[0].layers, doc);
    await as(owner);
    // Expiry hides layers and Storage reads immediately.
    await assert.rejects(() => db.query("select public.set_screenshot_expiry($1,now()-interval '1 second')", [id]));
    await db.exec('reset role');
    await db.query("update public.screenshot_items set expires_at=now()-interval '1 second' where id=$1", [id]);
    await as(owner);
    assert.equal((await layersFor()).rows[0].layers, null);
    assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n, 0);
    await as(reader);
    assert.equal((await layersFor()).rows[0].layers, null, 'expiry blocks recipient layer reads immediately');
    assert.deepEqual(await storageNames(), [], 'expiry blocks recipient downloads');

    // Layered replacement: prepare checks quota/ownership, finalize waits for
    // both Storage objects, item identity and shares stay intact, and raw
    // replacement can no longer leave stale layer metadata behind.
    await db.exec('reset role');
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,created_at,expires_at)
      values ($1,$2,$3,100,'image/png','active',now(),null)`, [target, owner, `${owner}/${target}`]);
    await db.query("insert into storage.objects(bucket_id,name,metadata) values('shasha-media',$1,$2::jsonb)", [`${owner}/${target}`, JSON.stringify({size: 100, mimetype: 'image/png'})]);
    await as(owner);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [target, 'reader@test.invalid'])).rows[0].ok, true);
    const newDoc = {...doc, items: [{...arrow, id: 'a2', color: '#2563eb'}]};
    const prepareLayered = () => db.query('select public.prepare_layered_screenshot_replace($1,$2,$3) ok', [target, 1200, 800]);
    const finalizeLayered = () => db.query('select public.finalize_layered_screenshot_replace($1,$2,$3,$4::jsonb) ok', [target, 1200, 800, JSON.stringify(newDoc)]);
    await assert.rejects(() => db.query('select public.prepare_layered_screenshot_replace($1,$2,$3)', [target, 1200, 0]));
    assert.equal((await prepareLayered()).rows[0].ok, true);
    assert.equal((await finalizeLayered()).rows[0].ok, false);
    await db.exec('reset role');
    await db.query("update storage.objects set metadata=$1::jsonb where name=$2", [JSON.stringify({size: 1200, mimetype: 'image/png'}), `${owner}/${target}`]);
    await as(owner);
    assert.equal((await finalizeLayered()).rows[0].ok, false);
    await db.exec('reset role');
    await db.query("insert into storage.objects(bucket_id,name,metadata) values('shasha-media',$1,$2::jsonb)", [`${owner}/${target}/base`, JSON.stringify({size: 800, mimetype: 'image/png'})]);
    await as(owner);
    assert.equal((await finalizeLayered()).rows[0].ok, true);
    const targetLayers = await db.query('select public.get_screenshot_layers($1) layers', [target]);
    assert.deepEqual(targetLayers.rows[0].layers, newDoc);
    assert.equal((await db.query('select public.prepare_screenshot_replace($1,$2) ok', [target, 900])).rows[0].ok, false);
    assert.equal((await db.query('select public.finalize_screenshot_replace($1,$2) ok', [target, 900])).rows[0].ok, false);
    await as(reader);
    assert.deepEqual((await db.query('select id from public.screenshot_items where id=$1', [target])).rows, [{id: target}]);
    assert.deepEqual(await storageNames(), [`${owner}/${target}`]);
    await as(owner);
    assert.equal((await db.query('select public.set_screenshot_layer_share($1,$2,true) ok', [target, 'reader@test.invalid'])).rows[0].ok, true);
    await db.exec('reset role');
    await db.query('update public.screenshot_items set annotations=null,base_bytes=null where id=$1', [target]);
    await db.query('update public.screenshot_items set annotations=$1::jsonb,base_bytes=800 where id=$2', [JSON.stringify(newDoc), target]);
    await as(owner);
    assert.deepEqual((await db.query('select share_layers from public.list_screenshot_shares() where item_id=$1', [target])).rows,
      [{share_layers: false}], 'flat replacement clears the permission even if layers return later');
    await as(reader);
    assert.equal((await db.query('select public.get_screenshot_layers($1) layers', [target])).rows[0].layers, null);

    // An unlayered item still accepts the original flat replacement path.
    await db.exec('reset role');
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,created_at,expires_at)
      values ($1,$2,$3,100,'image/png','active',now(),null)`, [flat, owner, `${owner}/${flat}`]);
    await db.query("insert into storage.objects(bucket_id,name,metadata) values('shasha-media',$1,$2::jsonb)", [`${owner}/${flat}`, JSON.stringify({size: 150, mimetype: 'image/png'})]);
    await as(owner);
    assert.equal((await db.query('select public.prepare_screenshot_replace($1,$2) ok', [flat, 150])).rows[0].ok, true);
    assert.equal((await db.query('select public.finalize_screenshot_replace($1,$2) ok', [flat, 150])).rows[0].ok, true);

    // Quota counts flattened and base bytes together.
    await db.exec('reset role');
    const extra = '23000000-0000-4000-8000-000000000010';
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,base_bytes,annotations,created_at,expires_at)
      values ($1,$2,$3,5000000,'image/png','active',5000000,$4::jsonb,now(),null)`, [extra, owner, `${owner}/${extra}`, JSON.stringify(doc)]);
    await as(owner);
    const bigId = '23000000-0000-4000-8000-000000000004';
    // Existing 5 MB + 5 MB layered row leaves 15 MB; a 5 MB + 5 MB new item still fits,
    // but the next one does not.
    assert.equal((await db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb) p', [bigId, 5000000, 'image/png', 5000000, JSON.stringify(doc)])).rows[0].p.startsWith(owner + '/'), true);
    const overId = '23000000-0000-4000-8000-000000000005';
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [overId, 5000000, 'image/png', 5000000, JSON.stringify(doc)]));
  } finally {
    await db.close();
  }
});
