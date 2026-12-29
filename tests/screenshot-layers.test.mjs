import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {
  MAX_LAYER_BYTES, normalizeLayerDocument, parseLayerDocumentText,
} from '../supabase/functions/screenshot-upload/layers.ts';
import {cleanupLegacyObjects} from '../supabase/functions/screenshot-cleanup/cleanup.ts';

const arrow = {id: 'a1', type: 'arrow', from: {x: 1, y: 2}, to: {x: 30, y: 40}, color: '#e5484d', size: 2};
const rect = {id: 'r1', type: 'rect', x: 5, y: 6, w: 20, h: 30, color: '#2563eb', size: 3, fill: true, opacity: 80};
const pen = {id: 'p1', type: 'pen', points: [{x: 1, y: 1}, {x: 4, y: 5}], color: '#138a4b', size: 4};
const highlight = {id: 'h1', type: 'highlight', points: [{x: 8, y: 9}], color: '#f2b01e', size: 6, opacity: 40};
const text = {id: 't1', type: 'text', x: 10, y: 12, text: 'مرحبا', color: '#111827', size: 5, rtl: true};
const step = {id: 's1', type: 'step', x: 20, y: 22, number: 1, color: '#ffffff', size: 7, opacity: 90};
const ellipse = {id: 'e1', type: 'ellipse', x: 2, y: 3, w: 14, h: 15, color: '#e5484d', size: 2};
const doc = {version: 1, width: 640, height: 480, items: [arrow, rect, ellipse, pen, highlight, text, step]};

const migrations = [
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
];

async function setup() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claim.role',true)$$;
    grant usage on schema auth to authenticated,service_role;
    grant execute on function auth.uid(),auth.role() to authenticated,service_role;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,metadata jsonb);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated,service_role; grant select on storage.objects to authenticated,service_role;`);
  return db;
}

async function migrate(db, list = migrations) {
  for (const name of list) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
  }
}

function helpers(db) {
  const as = async (id, role = 'authenticated') => {
    await db.exec(`reset role; set role ${role}`);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? '']);
    await db.query("select set_config('request.jwt.claim.role',$1,false)", [role]);
  };
  const addObject = async (path, size, mimetype = 'image/png') => {
    await db.exec('reset role');
    await db.query(
      "insert into storage.objects(bucket_id,name,metadata) values ('shasha-media',$1,$2::jsonb)",
      [path, JSON.stringify({size, mimetype})],
    );
  };
  const canRead = async path => (await db.query(
    "select count(*)::int n from storage.objects where bucket_id='shasha-media' and name=$1", [path],
  )).rows[0].n;
  const layersFor = target => db.query('select public.get_screenshot_layers($1) layers', [target]);
  const meta = async id => {
    await db.exec('reset role');
    return (await db.query('select object_path,byte_size,base_bytes,annotations,has_layers,status from public.screenshot_items where id=$1', [id])).rows[0];
  };
  return {as, addObject, canRead, layersFor, meta};
}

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

test('one-copy layered storage, unified sharing and 256 MiB quota enforce fresh authorization', async () => {
  const db = await setup();
  const owner = '13000000-0000-4000-8000-000000000001';
  const reader = '13000000-0000-4000-8000-000000000002';
  const admin = '13000000-0000-4000-8000-000000000003';
  const id = '23000000-0000-4000-8000-000000000001';
  const target = '23000000-0000-4000-8000-000000000002';
  const flat = '23000000-0000-4000-8000-000000000003';
  const pendingOld = '23000000-0000-4000-8000-000000000006';
  const fitId = '23000000-0000-4000-8000-000000000010';
  const overId = '23000000-0000-4000-8000-000000000011';
  try {
    await migrate(db);
    await db.query(`insert into auth.users values
      ($1,'owner@test.invalid',now()),($2,'reader@test.invalid',now()),($3,'admin@test.invalid',now())`, [owner, reader, admin]);
    await db.exec(`update public.profiles set status='approved'; update public.profiles set role='admin' where id='${admin}'`);
    const {as, addObject, canRead, layersFor, meta} = helpers(db);
    const ownerPath = `${owner}/${id}`;

    await as(owner);
    // Layered payload bounds and approval are enforced before any quota work.
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 5242881, 'image/png', 700, JSON.stringify(doc)]));
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 700, 'image/png', 0, JSON.stringify(doc)]));
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 700, 'image/png', 700, JSON.stringify([])]));
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 700, 'image/png', 700, 'null']));
    const reserve = () => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb) path', [id, 700, 'image/png', 700, JSON.stringify(doc)]);
    assert.equal((await reserve()).rows[0].path, ownerPath);
    assert.equal((await reserve()).rows[0].path, ownerPath);
    // A layered row counts once, cannot be reused as a flat reservation, and
    // cannot be reused with a different base size or layer payload. A legacy
    // caller's redundant flattened size is ignored, never stored or charged.
    await assert.rejects(() => db.query('select public.reserve_screenshot($1,$2,$3)', [id, 700, 'image/png']));
    assert.equal((await db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb) path', [id, 701, 'image/png', 700, JSON.stringify(doc)])).rows[0].path, ownerPath);
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 700, 'image/png', 701, JSON.stringify(doc)]));
    await assert.rejects(() => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [id, 700, 'image/png', 700, JSON.stringify({...doc, items: []})]));

    // Layer data and base metadata are not exposed through ordinary table reads,
    // while the generated has_layers flag is selectable.
    await assert.rejects(() => db.query('select annotations from public.screenshot_items'));
    await assert.rejects(() => db.query('select base_bytes from public.screenshot_items'));
    assert.equal((await db.query('select count(*)::int n from public.screenshot_items where has_layers')).rows[0].n, 0);

    // One-copy layered finalization requires and stores only the redacted base.
    const finalize = () => db.query('select public.finalize_screenshot($1) ok', [id]);
    assert.equal((await finalize()).rows[0].ok, false);
    await addObject(`${ownerPath}/base`, 699);
    await as(owner);
    assert.equal((await finalize()).rows[0].ok, false);
    await db.exec('reset role');
    await db.query("update storage.objects set metadata=$1::jsonb where name=$2", [JSON.stringify({size: 700, mimetype: 'image/png'}), `${ownerPath}/base`]);
    await as(owner);
    assert.equal((await finalize()).rows[0].ok, true);
    assert.equal((await finalize()).rows[0].ok, true);
    assert.deepEqual((await layersFor(id)).rows[0].layers, doc);
    assert.equal(await canRead(ownerPath), 0);
    assert.equal(await canRead(`${ownerPath}/base`), 1);
    assert.deepEqual(await meta(id), {
      object_path: ownerPath, byte_size: 700, base_bytes: 700, annotations: doc, has_layers: true, status: 'active',
    });

    // Unified sharing: any active share exposes the redacted base and layers.
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    const shareRows = (await db.query('select * from public.list_screenshot_shares()')).rows;
    assert.equal(shareRows.length, 1);
    assert.deepEqual(Object.keys(shareRows[0]).sort(), ['item_id', 'recipient_email', 'recipient_status', 'shared_at']);
    assert.equal('share_layers' in shareRows[0], false);
    await as(reader);
    assert.deepEqual((await layersFor(id)).rows[0].layers, doc);
    assert.equal(await canRead(ownerPath), 0);
    assert.equal(await canRead(`${ownerPath}/base`), 1);
    await assert.rejects(() => db.query('select annotations from public.screenshot_items'));
    assert.deepEqual((await db.query('select * from public.list_screenshot_shares()')).rows, []);
    await assert.rejects(() => db.query('select public.set_screenshot_layer_share($1,$2,true)', [id, 'reader@test.invalid']));
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int n from information_schema.columns where table_schema='shasha_private' and table_name='screenshot_shares' and column_name='share_layers'")).rows[0].n, 0);
    await as(admin);
    assert.equal((await layersFor(id)).rows[0].layers, null);
    assert.equal(await canRead(ownerPath), 0);
    assert.equal(await canRead(`${ownerPath}/base`), 0);

    // Recipient suspension blocks fresh reads immediately; restoring approval
    // cannot restore an already revoked share.
    await db.exec('reset role');
    await db.query("update public.profiles set status='suspended' where id=$1", [reader]);
    await as(reader);
    assert.equal((await layersFor(id)).rows[0].layers, null);
    assert.equal(await canRead(`${ownerPath}/base`), 0);
    await as(owner);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,false) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    await db.exec('reset role');
    await db.query("update public.profiles set status='approved' where id=$1", [reader]);
    await as(reader);
    assert.equal((await layersFor(id)).rows[0].layers, null, 'restored approval cannot restore a revoked share');
    assert.equal(await canRead(`${ownerPath}/base`), 0);
    await as(owner);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    await as(reader);
    assert.deepEqual((await layersFor(id)).rows[0].layers, doc);
    assert.equal(await canRead(`${ownerPath}/base`), 1);

    // Revocation blocks fresh downloads and layer reads immediately.
    await as(owner);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,false) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);
    await as(reader);
    assert.equal((await layersFor(id)).rows[0].layers, null);
    assert.equal(await canRead(`${ownerPath}/base`), 0);
    await as(owner);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [id, 'reader@test.invalid'])).rows[0].ok, true);

    // Suspension blocks reservations and owner/recipient access.
    await db.exec('reset role');
    await db.query("update public.profiles set status='suspended' where id=$1", [owner]);
    await as(owner);
    await assert.rejects(() => reserve());
    assert.equal((await layersFor(id)).rows[0].layers, null);
    assert.equal(await canRead(`${ownerPath}/base`), 0);
    await as(reader);
    assert.equal((await layersFor(id)).rows[0].layers, null, 'suspended owner also blocks recipient layer reads');
    assert.equal(await canRead(`${ownerPath}/base`), 0, 'suspended owner blocks recipient base downloads');
    await db.exec('reset role');
    await db.query("update public.profiles set status='approved' where id=$1", [owner]);
    await as(owner);
    assert.equal((await layersFor(id)).rows[0].layers !== null, true);
    await as(reader);
    assert.deepEqual((await layersFor(id)).rows[0].layers, doc);
    assert.equal(await canRead(`${ownerPath}/base`), 1);

    // Expiry hides layers and Storage reads immediately.
    await db.exec('reset role');
    await db.query("update public.screenshot_items set expires_at=now()-interval '1 second' where id=$1", [id]);
    await as(owner);
    assert.equal((await layersFor(id)).rows[0].layers, null);
    assert.equal(await canRead(`${ownerPath}/base`), 0);
    await as(reader);
    assert.equal((await layersFor(id)).rows[0].layers, null, 'expiry blocks recipient layer reads immediately');
    assert.equal(await canRead(`${ownerPath}/base`), 0, 'expiry blocks recipient base downloads');
    await db.exec('reset role');
    await db.query('update public.screenshot_items set expires_at=null where id=$1', [id]);

    // Legacy direct layered replacement still updates to one-copy metadata,
    // requires only the base object, keeps other users read-only and queues
    // any old flattened object for cleanup.
    await db.exec('reset role');
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,created_at,expires_at)
      values ($1,$2,$3,100,'image/png','active',now(),null)`, [target, owner, `${owner}/${target}`]);
    await addObject(`${owner}/${target}`, 100);
    await as(owner);
    assert.equal((await db.query('select public.manage_screenshot_share($1,$2,true) ok', [target, 'reader@test.invalid'])).rows[0].ok, true);
    const newDoc = {...doc, items: [{...arrow, id: 'a2', color: '#2563eb'}]};
    await assert.rejects(() => db.query('select public.prepare_layered_screenshot_replace($1,$2,$3)', [target, 1200, 0]));
    assert.equal((await db.query('select public.prepare_layered_screenshot_replace($1,$2,$3) ok', [target, 1200, 800])).rows[0].ok, true);
    assert.equal((await db.query('select public.finalize_layered_screenshot_replace($1,$2,$3,$4::jsonb) ok', [target, 1200, 800, JSON.stringify(newDoc)])).rows[0].ok, false);
    await addObject(`${owner}/${target}/base`, 800);
    await as(owner);
    assert.equal((await db.query('select public.finalize_layered_screenshot_replace($1,$2,$3,$4::jsonb) ok', [target, 1200, 800, JSON.stringify(newDoc)])).rows[0].ok, true);
    assert.deepEqual((await layersFor(target)).rows[0].layers, newDoc);
    assert.equal((await db.query('select public.prepare_screenshot_replace($1,$2) ok', [target, 900])).rows[0].ok, false);
    assert.equal((await db.query('select public.finalize_screenshot_replace($1,$2) ok', [target, 900])).rows[0].ok, false);
    assert.deepEqual(await meta(target), {
      object_path: `${owner}/${target}`, byte_size: 800, base_bytes: 800, annotations: newDoc, has_layers: true, status: 'active',
    });
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from shasha_private.screenshot_legacy_objects where object_path=$1', [`${owner}/${target}`])).rows[0].n, 1);
    await as(reader);
    assert.deepEqual((await layersFor(target)).rows[0].layers, newDoc);
    assert.equal(await canRead(`${owner}/${target}/base`), 1);
    assert.equal(await canRead(`${owner}/${target}`), 0, 'legacy flattened copy is never shared after becoming layered');

    // A rolling-deploy old client may still upload both copies; finalization
    // succeeds from the base and queues the redundant flattened copy.
    await as(owner);
    assert.equal((await db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb) p', [pendingOld, 700, 'image/png', 700, JSON.stringify(doc)])).rows[0].p, `${owner}/${pendingOld}`);
    await addObject(`${owner}/${pendingOld}`, 700);
    await addObject(`${owner}/${pendingOld}/base`, 700);
    await as(owner);
    assert.equal((await db.query('select public.finalize_screenshot($1) ok', [pendingOld])).rows[0].ok, true);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from shasha_private.screenshot_legacy_objects where object_path=$1', [`${owner}/${pendingOld}`])).rows[0].n, 1);
    await as(reader);
    assert.equal(await canRead(`${owner}/${pendingOld}`), 0);
    assert.equal(await canRead(`${owner}/${pendingOld}/base`), 0, 'new unshared item stays private');

    // Flat items still support the original raw replacement path.
    await db.exec('reset role');
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,created_at,expires_at)
      values ($1,$2,$3,100,'image/png','active',now(),null)`, [flat, owner, `${owner}/${flat}`]);
    await addObject(`${owner}/${flat}`, 100);
    await as(owner);
    assert.equal((await db.query('select public.prepare_screenshot_replace($1,$2) ok', [flat, 150])).rows[0].ok, true);
    assert.equal((await db.query('select public.finalize_screenshot_replace($1,$2) ok', [flat, 150])).rows[0].ok, false);
    await db.exec('reset role');
    await db.query("update storage.objects set metadata=$1::jsonb where name=$2", [JSON.stringify({size: 150, mimetype: 'image/png'}), `${owner}/${flat}`]);
    await as(owner);
    assert.equal((await db.query('select public.finalize_screenshot_replace($1,$2) ok', [flat, 150])).rows[0].ok, true);
    assert.deepEqual(await meta(flat), {
      object_path: `${owner}/${flat}`, byte_size: 150, base_bytes: null, annotations: null, has_layers: false, status: 'active',
    });

    // One-copy quota: four active rows total 2,350 bytes. 51 five-MiB layered
    // rows count once each (267,386,880), leaving 1,046,226 bytes. A 1,000,000
    // byte layered save fits; a 50,000 byte one does not.
    await db.exec('reset role');
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,base_bytes,annotations)
      select ('24000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,$1::uuid,
        $1::text||'/24000000-0000-4000-8000-'||lpad(g::text,12,'0'),
        5242880,'image/png','active',5242880,$2::jsonb
      from generate_series(1,51) g`, [owner, JSON.stringify(doc)]);
    await as(owner);
    assert.equal((await db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb) p', [fitId, 1000000, 'image/png', 1000000, JSON.stringify(doc)])).rows[0].p, `${owner}/${fitId}`);
    await assert.rejects(
      () => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', [overId, 50000, 'image/png', 50000, JSON.stringify(doc)]),
      error => error.code === '54000' && /quota/i.test(error.message),
    );

    // The 250-item limit is enforced independently of byte usage.
    await db.exec('reset role');
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,base_bytes,annotations)
      select ('25000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,$1::uuid,
        $1::text||'/25000000-0000-4000-8000-'||lpad(g::text,12,'0'),
        1,'image/png','active',1,$2::jsonb
      from generate_series(1,194) g`, [owner, JSON.stringify(doc)]);
    assert.equal((await db.query('select count(*)::int n from public.screenshot_items where owner_id=$1', [owner])).rows[0].n, 250);
    await as(owner);
    await assert.rejects(
      () => db.query('select public.reserve_layered_screenshot($1,$2,$3,$4,$5::jsonb)', ['23000000-0000-4000-8000-000000000099', 1, 'image/png', 1, JSON.stringify(doc)]),
      error => error.code === '54000' && /quota/i.test(error.message),
    );
  } finally {
    await db.close();
  }
});

test('migration re-counts legacy layered rows, unifies existing shares and protects live flat objects during legacy cleanup', async () => {
  const db = await setup();
  const owner = '14000000-0000-4000-8000-000000000001';
  const reader = '14000000-0000-4000-8000-000000000002';
  const legacyId = '26000000-0000-4000-8000-000000000001';
  const flatId = '27000000-0000-4000-8000-000000000001';
  const revLegacy = '36000000-0000-4000-8000-000000000001';
  const revStaged = '36000000-0000-4000-8000-000000000002';
  try {
    const prior = migrations.slice(0, -1);
    await migrate(db, prior);
    await db.query("insert into auth.users values ($1,'owner@test.invalid',now()),($2,'reader@test.invalid',now())", [owner, reader]);
    await db.exec("update public.profiles set status='approved'");
    const legacyPath = `${owner}/${legacyId}`;
    const flatPath = `${owner}/${flatId}`;
    const oldJobPath = `${owner}/${legacyId}/${revLegacy}`;
    const stagedJobPath = `${owner}/${legacyId}/${revStaged}`;
    const {as, addObject, canRead, layersFor, meta} = helpers(db);
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,base_bytes,annotations)
      values ($1,$2,$3,1000,'image/png','active',700,$4::jsonb)`, [legacyId, owner, legacyPath, JSON.stringify(doc)]);
    await addObject(legacyPath, 1000);
    await addObject(`${legacyPath}/base`, 700);
    await db.query('insert into shasha_private.screenshot_shares(item_id,recipient_id,share_layers) values ($1,$2,false)', [legacyId, reader]);
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status)
      values ($1,$2,$3,500,'image/png','active')`, [flatId, owner, flatPath]);
    await addObject(flatPath, 500);
    await db.query(`insert into shasha_private.screenshot_replacement_jobs(id,item_id,owner_id,object_path,base_bytes,byte_size,status,created_at)
      values ($1,$2,$3,$4,700,900,'orphan',now())`, [revLegacy, legacyId, owner, oldJobPath]);
    await addObject(oldJobPath, 900);
    await db.query(`insert into shasha_private.screenshot_replacement_jobs(id,item_id,owner_id,object_path,base_bytes,byte_size,status,created_at)
      values ($1,$2,$3,$4,650,950,'staged',now())`, [revStaged, legacyId, owner, stagedJobPath]);
    await addObject(stagedJobPath, 950);

    await migrate(db, ['20261229090000_phase2_screenshot_single_copy.sql']);
    // Simulate a stale cleanup row pointing at a live flat item path.
    await db.query('insert into shasha_private.screenshot_legacy_objects(object_path) values ($1)', [flatPath]);

    assert.deepEqual(await meta(legacyId), {
      object_path: legacyPath, byte_size: 700, base_bytes: 700, annotations: doc, has_layers: true, status: 'active',
    });
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int n from information_schema.columns where table_schema='shasha_private' and table_name='screenshot_shares' and column_name='share_layers'")).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int n from shasha_private.screenshot_legacy_objects where object_path=$1', [stagedJobPath])).rows[0].n, 0, 'fresh staged job is not queued for legacy deletion');
    await as(owner);
    const shareRows = (await db.query('select * from public.list_screenshot_shares()')).rows;
    assert.equal(shareRows.length, 1);
    assert.deepEqual(Object.keys(shareRows[0]).sort(), ['item_id', 'recipient_email', 'recipient_status', 'shared_at']);
    await as(reader);
    assert.deepEqual((await layersFor(legacyId)).rows[0].layers, doc, 'existing image share grants layers after migration');
    assert.equal(await canRead(`${legacyPath}/base`), 1);
    assert.equal(await canRead(legacyPath), 0, 'legacy flattened copy is not readable under layered policy');
    assert.equal(await canRead(oldJobPath), 0);
    assert.equal(await canRead(stagedJobPath), 0);
    await assert.rejects(() => db.query('select * from public.list_screenshot_legacy_cleanup()'));

    await as(null, 'service_role');
    const legacyRows = (await db.query('select * from public.list_screenshot_legacy_cleanup()')).rows;
    assert.deepEqual(legacyRows.map(row => row.object_path).sort(), [legacyPath, oldJobPath].sort());
    assert.equal((await db.query('select public.finish_screenshot_legacy_cleanup($1) ok', [flatPath])).rows[0].ok, false, 'live flat item path is protected');
    const removed = [];
    const finished = [];
    const ok = await cleanupLegacyObjects(legacyRows, {
      remove: async path => {
        removed.push(path);
        await db.exec('reset role');
        await db.query('delete from storage.objects where name=$1', [path]);
        await as(null, 'service_role');
      },
      finish: async path => {
        finished.push(path);
        return (await db.query('select public.finish_screenshot_legacy_cleanup($1) ok', [path])).rows[0].ok;
      },
    });
    assert.equal(ok, true);
    assert.deepEqual(removed.sort(), [legacyPath, oldJobPath].sort());
    assert.deepEqual(finished.sort(), [legacyPath, oldJobPath].sort());
    assert.deepEqual((await db.query('select * from public.list_screenshot_legacy_cleanup()')).rows, []);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from storage.objects where name=$1', [legacyPath])).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int n from storage.objects where name=$1', [`${legacyPath}/base`])).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int n from storage.objects where name=$1', [oldJobPath])).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int n from storage.objects where name=$1', [flatPath])).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int n from storage.objects where name=$1', [stagedJobPath])).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int n from shasha_private.screenshot_legacy_objects where object_path=$1', [flatPath])).rows[0].n, 1, 'protected stale entry is retained but never listed');
  } finally {
    await db.close();
  }
});
