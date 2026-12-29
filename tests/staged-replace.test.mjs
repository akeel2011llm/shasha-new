import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {cleanupReplacements} from '../supabase/functions/screenshot-cleanup/cleanup.ts';

const owner = '13000000-0000-4000-8000-000000000001';
const reader = '13000000-0000-4000-8000-000000000002';
const item = '23000000-0000-4000-8000-000000000001';
const rev1 = '33000000-0000-4000-8000-000000000001';
const rev2 = '33000000-0000-4000-8000-000000000002';
const stage = rev => `${owner}/${item}/${rev}`;
const source = `${owner}/${item}`;
const layers = {version: 1, width: 640, height: 480, items: []};

test('upload service stages raw and base-only layered replacements without overwriting a live object', async () => {
  const code = await readFile(new URL('../supabase/functions/screenshot-upload/index.ts', import.meta.url), 'utf8');
  assert.match(code, /if\(replace\)return stagedReplace\(null,baseBytes,layers\)/);
  assert.match(code, /if\(replace\)return stagedReplace\(bytes,null,null\)/);
  assert.match(code, /prepare_staged_screenshot_replace/);
  assert.match(code, /finalize_staged_screenshot_replace/);
  assert.doesNotMatch(code, /upsert:true/);
  // Layered saves store only the redacted base object; there is no flattened
  // permanent upload at the active item path.
  assert.doesNotMatch(code, /uploadNew\(admin,path,image/);
  assert.match(code, /uploadNew\(admin,`\$\{path\}\/base`,baseBytes/);
  assert.match(code, /cacheControl:'0'/, 'new private objects must not advertise a positive cache lifetime');
});

test('staged replacements finalize one-copy layers, switch pointers atomically and clean abandoned jobs', async () => {
  const db = new PGlite();
  try {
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
      await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
    }
    await db.query("insert into auth.users values ($1,'owner@test.invalid',now()),($2,'reader@test.invalid',now())", [owner, reader]);
    await db.exec("update public.profiles set status='approved'");
    const as = async (id, role = 'authenticated') => {
      await db.exec(`reset role; set role ${role}`);
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? '']);
      await db.query("select set_config('request.jwt.claim.role',$1,false)", [role]);
    };
    const addObject = async (path, size) => {
      await db.exec('reset role');
      await db.query(
        "insert into storage.objects(bucket_id,name,metadata) values ('shasha-media',$1,$2::jsonb)",
        [path, JSON.stringify({size, mimetype: 'image/png'})],
      );
    };
    const meta = async () => {
      const previous = (await db.query("select current_setting('role') role")).rows[0].role;
      await db.exec('reset role');
      try {
        return (await db.query('select object_path,byte_size,base_bytes,annotations,has_layers from public.screenshot_items where id=$1', [item])).rows[0];
      } finally {
        if (previous !== 'none') await db.exec(`set role ${previous}`);
      }
    };
    const prepare = (who, rev, size, base) => db.query(
      'select public.prepare_staged_screenshot_replace($1,$2,$3,$4) path', [item, rev, size, base],
    );
    const finish = (rev, size, base, doc) => db.query(
      'select public.finalize_staged_screenshot_replace($1,$2,$3,$4,$5::jsonb) ok',
      [item, rev, size, base, doc === null ? null : JSON.stringify(doc)],
    );
    const objectRead = path => db.query(
      "select count(*)::integer n from storage.objects where bucket_id='shasha-media' and name=$1", [path],
    );

    await as(owner);
    assert.equal((await db.query("select public.reserve_screenshot($1,1000,'image/png') path", [item])).rows[0].path, source);
    await addObject(source, 1000);
    await as(owner);
    assert.equal((await db.query('select public.finalize_screenshot($1) ok', [item])).rows[0].ok, true);
    const original = await meta();
    assert.equal(original.object_path, source);
    assert.equal(original.has_layers, false);

    await as(reader);
    assert.equal((await prepare(reader, rev1, 700, 700)).rows[0].path, null, 'another approved user cannot stage a replacement');
    assert.equal((await finish(rev1, 700, 700, layers)).rows[0].ok, false, 'another user cannot finalize it');
    await assert.rejects(() => db.query('select * from public.list_screenshot_replacement_cleanup()'));
    await as(owner);
    assert.equal((await prepare(owner, rev1, 700, 700)).rows[0].path, stage(rev1));
    assert.equal((await prepare(owner, rev1, 700, 700)).rows[0].path, stage(rev1), 'identical preparation is idempotent');
    assert.equal((await prepare(owner, rev2, 1200, null)).rows[0].path, null, 'another replacement cannot overwrite a pending stage');
    assert.equal((await finish(rev1, 700, 700, layers)).rows[0].ok, false, 'metadata does not change without the staged base');
    assert.equal((await meta()).object_path, source);
    // One-copy layers need only object_path/base; no flattened object is staged.
    await addObject(stage(rev1) + '/base', 700);
    await as(owner);
    assert.equal((await finish(rev1, 700, 700, layers)).rows[0].ok, true);
    const layered = await meta();
    assert.equal(layered.object_path, stage(rev1));
    assert.equal(layered.byte_size, 700);
    assert.equal(layered.base_bytes, 700);
    assert.deepEqual(layered.annotations, layers);
    assert.equal(layered.has_layers, true);
    assert.equal((await objectRead(stage(rev1))).rows[0].n, 0);
    assert.equal((await finish(rev1, 700, 700, layers)).rows[0].ok, true, 'successful retry remains idempotent');

    await as(reader);
    // Unified sharing exposes the redacted base and layers of the current row,
    // never the previous flattened object.
    await db.exec('reset role');
    await db.query('insert into shasha_private.screenshot_shares(item_id,recipient_id) values($1,$2)', [item, reader]);
    await as(reader);
    assert.equal((await objectRead(source)).rows[0].n, 0);
    assert.equal((await objectRead(stage(rev1))).rows[0].n, 0);
    assert.equal((await objectRead(stage(rev1) + '/base')).rows[0].n, 1);
    assert.deepEqual((await db.query('select public.get_screenshot_layers($1) layers', [item])).rows[0].layers, layers);

    await as(owner);
    assert.equal((await prepare(owner, rev2, 1200, null)).rows[0].path, stage(rev2));
    assert.equal((await finish(rev2, 1200, null, null)).rows[0].ok, false);
    await addObject(stage(rev2), 1200);
    await as(owner);
    assert.equal((await finish(rev2, 1200, null, null)).rows[0].ok, true);
    const flat = await meta();
    assert.equal(flat.object_path, stage(rev2));
    assert.equal(flat.base_bytes, null);
    assert.equal(flat.annotations, null);
    assert.equal(flat.has_layers, false);
    assert.equal(flat.byte_size, 1200);
    await db.exec('reset role');
    const orphan = (await db.query(
      "select object_path,base_bytes,status from shasha_private.screenshot_replacement_jobs where id=$1", [rev2],
    )).rows[0];
    assert.deepEqual(orphan, {object_path: stage(rev1), base_bytes: 700, status: 'orphan'});

    await as(null, 'service_role');
    await assert.rejects(() => db.query('select * from shasha_private.screenshot_replacement_jobs'), 'service role cannot directly inspect private jobs');
    const jobs = await db.query('select * from public.list_screenshot_replacement_cleanup()');
    assert.deepEqual(jobs.rows.map(row => row.object_path).sort(), [source, stage(rev1)].sort());
    const removed = [];
    const ok = await cleanupReplacements(jobs.rows, {
      claim: async id => (await db.query('select public.claim_screenshot_replacement_cleanup($1) ok', [id])).rows[0].ok,
      remove: async path => { removed.push(path); await db.exec('reset role'); await db.query('delete from storage.objects where name=$1', [path]); await as(null, 'service_role'); },
      finish: async id => (await db.query('select public.finish_screenshot_replacement_cleanup($1) ok', [id])).rows[0].ok,
    });
    assert.equal(ok, true);
    assert.deepEqual(removed.sort(), [source, stage(rev1), stage(rev1) + '/base'].sort());
    assert.equal((await db.query('select count(*)::integer n from public.list_screenshot_replacement_cleanup()')).rows[0].n, 0);

    // A staged upload abandoned for >30 minutes is privately cleaned; no
    // changes to an active item's current path are permitted.
    const rev3 = '33000000-0000-4000-8000-000000000003';
    await as(owner);
    assert.equal((await prepare(owner, rev3, 1300, null)).rows[0].path, stage(rev3));
    await addObject(stage(rev3), 1300);
    await db.exec('reset role');
    await db.query("update shasha_private.screenshot_replacement_jobs set created_at=now()-interval '31 minutes' where id=$1", [rev3]);
    await as(owner);
    assert.equal((await finish(rev3, 1300, null, null)).rows[0].ok, false);
    assert.equal((await meta()).object_path, stage(rev2));
    await as(null, 'service_role');
    assert.deepEqual((await db.query('select object_path from public.list_screenshot_replacement_cleanup()')).rows, [{object_path: stage(rev3)}]);
    assert.equal((await db.query('select public.claim_screenshot_replacement_cleanup($1) ok', [rev3])).rows[0].ok, true);
    await as(owner);
    assert.equal((await finish(rev3, 1300, null, null)).rows[0].ok, false, 'claimed stage cannot be finalized');
    assert.equal((await meta()).object_path, stage(rev2));
    const rev4 = '33000000-0000-4000-8000-000000000004';
    assert.equal((await prepare(owner, rev4, 1400, null)).rows[0].path, stage(rev4));
    await addObject(stage(rev4), 1400);
    await db.exec('reset role');
    // 52 * 5 MiB exceeds the 256 MiB quota. The staged flat replacement no
    // longer fits, while the old pixels remain active.
    await db.query(`with extra as (
        select gen_random_uuid() id from generate_series(1,52)
      )
      insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status)
      select id,$1::uuid,$1::text||'/'||id::text,5242880,'image/png','active' from extra`, [owner]);
    await as(owner);
    assert.equal((await finish(rev4, 1400, null, null)).rows[0].ok, false, 'quota is checked again if usage grows after staging');
    assert.equal((await meta()).object_path, stage(rev2), 'quota failure leaves old pixels available');
    await db.exec('reset role');
    await db.query('delete from shasha_private.screenshot_replacement_jobs where id=$1', [rev4]);
    await as(owner);
    await assert.rejects(
      () => prepare(owner, '33000000-0000-4000-8000-000000000005', 1400, null),
      error => error.code === '54000' && /quota/i.test(error.message),
      'quota rejection is reported as Postgres program_limit_exceeded',
    );
    await db.exec('reset role');
    await db.query("update public.profiles set status='suspended' where id=$1", [owner]);
    await as(owner);
    await assert.rejects(() => prepare(owner, '33000000-0000-4000-8000-000000000006', 1300, null), 'suspended owner cannot reserve a replacement');
    await assert.rejects(() => finish(rev3, 1300, null, null), 'suspended owner cannot finalize a replacement');
    assert.equal((await meta()).object_path, stage(rev2), 'suspension cannot change the active screenshot');
  } finally {
    await db.close();
  }
});

test('replacement cleanup keeps jobs when Storage deletion fails', async () => {
  const path = stage(rev1);
  let finished = false;
  const ok = await cleanupReplacements([{id: rev1, object_path: path, base_bytes: 700}], {
    claim: async () => true,
    remove: async p => { if (p.endsWith('/base')) throw new Error('storage unavailable'); },
    finish: async () => { finished = true; return true; },
  });
  assert.equal(ok, false);
  assert.equal(finished, false);
  assert.equal(await cleanupReplacements([{id: rev1, object_path: '../bad', base_bytes: null}], {
    claim: async () => { throw new Error('should not claim'); },
    remove: async () => {},
    finish: async () => true,
  }), false);
});
