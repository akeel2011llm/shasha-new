import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createDownloadHandler } from '../supabase/functions/screenshot-download/handler.ts';
import { downloadScreenshot } from '../apps/web/src/screenshot-download.ts';

const owner = '13000000-0000-4000-8000-000000000001';
const recipient = '13000000-0000-4000-8000-000000000002';
const admin = '13000000-0000-4000-8000-000000000003';
const id = '23000000-0000-4000-8000-000000000001';
const path = `${owner}/${id}`;
const origin = 'https://shasha1.vercel.app';
const request = (input = { id, asset: 'image' }, headers = {}) => new Request('https://example.test/download', {
  method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ordinary-session', 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(input),
});

test('download endpoint always authorizes before and after bytes and forbids caching', async () => {
  const calls = [];
  const handler = createDownloadHandler({
    async identity() { calls.push('identity'); return true; },
    async resolve() { calls.push('resolve'); return { path }; },
    async download(value) { calls.push(value); return new Blob(['PNG fixture']); },
  });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.deepEqual(calls, ['identity', 'resolve', path, 'resolve']);
  for (const header of ['Cache-Control', 'CDN-Cache-Control', 'Cloudflare-CDN-Cache-Control', 'Surrogate-Control']) {
    assert.match(response.headers.get(header), /no-store/);
  }
  assert.equal(response.headers.get('Content-Type'), 'application/octet-stream');
  assert.match(response.headers.get('Vary'), /Authorization/);
  assert.equal(await response.text(), 'PNG fixture');

  // Layered rows serve the private base path for both selectors; immutable
  // replacement versions and malformed extra segments stay validated.
  const layered = createDownloadHandler({
    async identity() { return true; },
    async resolve(_token, _id, asset) { return { path: asset === 'base' || asset === 'image' ? `${path}/base` : null }; },
    async download(value) { return value.endsWith('/base') ? new Blob(['BASE']) : null; },
  });
  const image = await layered(request({ id, asset: 'image' }));
  assert.equal(image.status, 200);
  assert.match(image.headers.get('Content-Disposition'), /-base\.png/);
  assert.equal(await image.text(), 'BASE');
  const base = await layered(request({ id, asset: 'base' }));
  assert.equal(base.status, 200);
  assert.match(base.headers.get('Content-Disposition'), /-base\.png/);
  const malformed = createDownloadHandler({
    async identity() { return true; },
    async resolve() { return { path: `${path}/base/extra` }; },
    async download() { throw new Error('must not download'); },
  });
  assert.equal((await malformed(request())).status, 503);
});

test('download endpoint fails closed for invalid requests, lost grants, changed versions and rate limits', async () => {
  let current = path, identity = true, downloads = 0, limited = false;
  const handler = createDownloadHandler({
    async identity() { return identity; },
    async resolve() { return { path: current, limited }; },
    async download() { downloads++; current = null; return new Blob(['PNG fixture']); },
  });
  assert.equal((await handler(request())).status, 403, 'revocation during fetch withholds bytes');
  assert.equal(downloads, 1);
  assert.equal((await handler(request())).status, 403);
  assert.equal(downloads, 1, 'denied request never touches Storage');
  identity = false;
  assert.equal((await handler(request())).status, 401);
  identity = true; limited = true;
  assert.equal((await handler(request())).status, 429);
  assert.equal((await handler(request({ id: '../secret', asset: 'image' }))).status, 400);
  assert.equal((await handler(request({ id, asset: 'arbitrary-path' }))).status, 400);
  assert.equal((await handler(request({ id, asset: 'image', padding: 'x'.repeat(600) }))).status, 400);
  assert.equal((await handler(request(undefined, { Origin: 'https://untrusted.test' }))).status, 403);
  assert.equal((await handler(request(undefined, { Authorization: '' }))).status, 401);
  assert.equal((await handler(new Request('https://example.test/download', { headers: { Origin: origin } }))).status, 405);

  let n = 0;
  const changed = createDownloadHandler({
    async identity() { return true; },
    async resolve() { return { path: n++ ? `${path}/33000000-0000-4000-8000-000000000001` : path }; },
    async download() { return new Blob(['old version']); },
  });
  assert.equal((await changed(request())).status, 403);
});

test('web screenshot downloads require the authenticated endpoint without Storage fallback', async () => {
  const calls = [];
  const client = { functions: { async invoke(name, input) { calls.push({ name, input }); return { data: new Blob(['png']), error: null }; } } };
  const image = await downloadScreenshot(client, id);
  assert.equal(image.type, 'image/png');
  await downloadScreenshot(client, id, 'base');
  assert.deepEqual(calls.map(c => [c.name, c.input.body.asset]), [['screenshot-download', 'image'], ['screenshot-download', 'base']]);
  await assert.rejects(() => downloadScreenshot({ functions: { invoke: async () => ({ error: new Error('Forbidden') }) } }, id));
});

test('download RPC enforces current grants and approval while direct Storage reads are closed', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,metadata jsonb);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated,service_role; grant select on storage.objects to authenticated,service_role;`);
    for (const name of [
      '20261220174941_phase1_access.sql', '20261221052659_phase2_clipboard.sql',
      '20261221054745_phase2_clipboard_sharing.sql', '20261221064551_phase2_screenshots.sql',
      '20261223090000_phase2_share_lists.sql', '20261224090100_phase2_screenshot_replace.sql',
      '20261225090000_phase2_screenshot_layers.sql', '20261225090100_phase2_screenshot_staged_replace.sql',
      '20261226090000_phase2_screenshot_layer_sharing.sql',
      '20261227090000_screenshot_download_authorization.sql', '20261227090100_screenshot_download_lockdown.sql',
      '20261229090000_phase2_screenshot_single_copy.sql',
    ]) await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
    await db.query(`insert into auth.users values ($1,'owner@test.invalid',now()),($2,'reader@test.invalid',now()),($3,'admin@test.invalid',now())`, [owner, recipient, admin]);
    await db.exec(`update public.profiles set status='approved'; update public.profiles set role='admin' where id='${admin}'`);
    await db.query(`insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status,base_bytes,annotations)
      values($1,$2,$3,1000,'image/png','active',700,$4::jsonb)`, [id, owner, path, JSON.stringify({ version: 1, width: 640, height: 480, items: [] })]);
    await db.query(`insert into storage.objects(bucket_id,name,metadata) values('shasha-media',$1,'{"size":1000}'::jsonb),('shasha-media',$2,'{"size":700}'::jsonb)`, [path, `${path}/base`]);
    const as = async uid => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
    };
    const resolve = async (asset = 'image') => (await db.query('select public.resolve_screenshot_download($1,$2) path', [id, asset])).rows[0].path;
    const share = async enabled => db.query('select public.manage_screenshot_share($1,$2,$3)', [id, 'reader@test.invalid', enabled]);
    await as(owner);
    // One-copy layered rows serve their redacted base for both selectors; the
    // old flattened object is never returned.
    assert.equal(await resolve(), `${path}/base`);
    assert.equal(await resolve('base'), `${path}/base`);
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [], 'owner cannot bypass the endpoint');
    await assert.rejects(() => db.query('select * from shasha_private.screenshot_download_rate_limits'));
    await share(true);
    await as(recipient);
    assert.equal(await resolve(), `${path}/base`);
    assert.equal(await resolve('base'), `${path}/base`, 'an active image share also grants the redacted base');
    assert.deepEqual((await db.query('select name from storage.objects')).rows, []);
    await assert.rejects(() => db.query('select public.set_screenshot_layer_share($1,$2,true)', [id, 'reader@test.invalid']));
    await as(admin);
    assert.equal(await resolve(), null, 'admin role does not grant content access');
    await as(owner);
    await share(false);
    await as(recipient);
    assert.equal(await resolve(), null);
    assert.equal(await resolve('base'), null);
    await as(owner);
    await share(true);
    await db.exec('reset role');
    await db.query("update public.profiles set status='suspended' where id=$1", [owner]);
    await as(owner); assert.equal(await resolve(), null);
    await as(recipient); assert.equal(await resolve(), null);
    await db.exec('reset role');
    await db.query("update public.profiles set status='approved' where id=$1", [owner]);
    await db.query("update public.profiles set status='suspended' where id=$1", [recipient]);
    await as(recipient); assert.equal(await resolve(), null);
    await as(owner); assert.equal(await resolve(), `${path}/base`);
    await db.exec('reset role');
    await db.query("update public.screenshot_items set expires_at=now()-interval '1 second' where id=$1", [id]);
    await as(owner); assert.equal(await resolve(), null);
    await db.exec('reset role');
    await db.query("update public.screenshot_items set expires_at=null,status='deleting' where id=$1", [id]);
    await as(owner); assert.equal(await resolve(), null);
    await db.exec('reset role');
    await db.query("update shasha_private.screenshot_download_rate_limits set attempts=600 where user_id=$1", [owner]);
    await as(owner); await assert.rejects(resolve, /Too many downloads/);
    await db.exec('reset role; set role anon');
    await assert.rejects(() => db.query('select public.resolve_screenshot_download($1,$2)', [id, 'image']));
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n, 2, 'backend retains Storage access');
  } finally { await db.close(); }
});
