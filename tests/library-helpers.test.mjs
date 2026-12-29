import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS, SAVE_MODE_KEY, encodedLength, filterLibraryItems, isLayeredUnsupportedError, isScreenshotQuotaError,
  readAnnotationSaveMode, recipientOptions, retainedUntil, screenshotUploadRequest, sharedByMe, sharesForItem, shouldAutoSaveCapture, summarizeDiff,
  writeAnnotationSaveMode,
} from '../apps/web/src/library.ts';

const now = Date.UTC(2026, 11, 23, 10, 0, 0);
const owner = 'owner';
const reader = 'reader';
const items = [
  {id: 'a', owner_id: owner, created_at: '2026-12-23T09:00:00Z', expires_at: null, content: 'mine'},
  {id: 'b', owner_id: owner, created_at: '2026-12-23T08:00:00Z', expires_at: '2026-12-24T08:00:00Z', content: 'shared by me'},
  {id: 'c', owner_id: reader, created_at: '2026-12-23T07:00:00Z', expires_at: null, content: 'shared with me'},
];
const shares = [
  {item_id: 'b', recipient_email: 'reader@example.com', recipient_status: 'approved', shared_at: '2026-12-23T09:30:00Z'},
];

test('retention choices produce deterministic expiry and keep forever as the default', () => {
  assert.equal(retainedUntil('forever', now), null);
  assert.equal(retainedUntil('1d', now), new Date(now + DAY_MS).toISOString());
  assert.equal(retainedUntil('7d', now), new Date(now + 7 * DAY_MS).toISOString());
});

test('library filters separate owned, incoming and shared-by-me items', () => {
  const outgoing = sharedByMe(shares);
  assert.deepEqual(filterLibraryItems(items, 'all', owner, outgoing).map(item => item.id), ['a', 'b', 'c']);
  assert.deepEqual(filterLibraryItems(items, 'mine', owner, outgoing).map(item => item.id), ['a', 'b']);
  assert.deepEqual(filterLibraryItems(items, 'incoming', owner, outgoing).map(item => item.id), ['c']);
  assert.deepEqual(filterLibraryItems(items, 'outgoing', owner, outgoing).map(item => item.id), ['b']);
  assert.equal(sharesForItem(shares, 'b').length, 1);
  assert.equal(sharesForItem(shares, 'a').length, 0);
});

test('polling diffs fetch content only for newly visible items', () => {
  const cached = new Map([
    ['a', items[0]],
    ['old', {id: 'old', owner_id: owner, created_at: '2026-12-22T09:00:00Z', expires_at: null, content: 'gone'}],
  ]);
  const incoming = [
    {id: 'a', owner_id: owner, created_at: '2026-12-23T09:00:00Z', expires_at: null},
    {id: 'b', owner_id: owner, created_at: '2026-12-23T08:00:00Z', expires_at: '2026-12-24T08:00:00Z'},
    {id: 'c', owner_id: reader, created_at: '2026-12-23T07:00:00Z', expires_at: null},
  ];
  const diff = summarizeDiff(cached, incoming);
  assert.deepEqual(diff.needsContent, ['b', 'c']);
  assert.deepEqual(diff.removed, ['old']);
  assert.deepEqual(diff.changed, []);

  const changed = summarizeDiff(new Map([['a', {...incoming[0], expires_at: '2026-12-30T00:00:00Z'}]]), incoming);
  assert.deepEqual(changed.needsContent, ['b', 'c']);
  assert.deepEqual(changed.changed.map(item => item.id), ['a']);
});

test('text size is measured in UTF-8 bytes', () => {
  assert.equal(encodedLength('hello'), 5);
  assert.equal(encodedLength('مرحبا'), 10);
});

test('share picker offers only approved accounts without existing access and supports filtering', () => {
  const directory = ['Zeta@example.com', 'reader@example.com', 'admin@example.com', 'reader@example.com', ' '];
  assert.deepEqual(recipientOptions(directory, ['READER@example.com']), ['admin@example.com', 'Zeta@example.com']);
  assert.deepEqual(recipientOptions(directory, [], 'ADM'), ['admin@example.com']);
  assert.deepEqual(recipientOptions(directory, [], 'nobody'), []);
  assert.deepEqual(recipientOptions([], ['a@example.com']), []);
});

test('annotation save mode defaults to replace and preserves explicit copy preference', () => {
  const data = new Map();
  const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)};
  assert.equal(readAnnotationSaveMode(null), 'replace');
  assert.equal(readAnnotationSaveMode(storage), 'replace');
  writeAnnotationSaveMode('replace', storage);
  assert.equal(data.get(SAVE_MODE_KEY), 'replace');
  assert.equal(readAnnotationSaveMode(storage), 'replace');
  writeAnnotationSaveMode('copy', storage);
  assert.equal(readAnnotationSaveMode(storage), 'copy');
  data.set(SAVE_MODE_KEY, 'something-else');
  assert.equal(readAnnotationSaveMode(storage), 'replace');
  assert.equal(readAnnotationSaveMode({getItem() { throw new Error('blocked'); }}), 'replace');
  assert.doesNotThrow(() => writeAnnotationSaveMode('copy', {setItem() { throw new Error('blocked'); }}));
});

test('screenshot upload requests keep flat PNGs raw and send layered saves as multipart', async () => {
  const itemId = '00000000-0000-4000-8000-000000000001';
  const flat = new Blob([new Uint8Array([1, 2, 3])], {type: 'image/png'});
  const raw = screenshotUploadRequest(itemId, flat, null, false);
  assert.equal(raw.body, flat);
  assert.equal(raw.headers['Content-Type'], 'application/octet-stream');
  assert.equal(raw.headers['x-item-id'], itemId);
  assert.equal(raw.headers['x-replace'], undefined);
  const replacementId = '00000000-0000-4000-8000-000000000002';
  const replaceRaw = screenshotUploadRequest(itemId, flat, undefined, true, replacementId);
  assert.equal(replaceRaw.body, flat);
  assert.equal(replaceRaw.headers['x-replace'], 'true');
  assert.equal(replaceRaw.headers['x-replace-id'], replacementId);

  const base = new Blob([new Uint8Array([4, 5])], {type: 'image/png'});
  const layers = {version: 1, width: 10, height: 20, items: []};
  const layered = screenshotUploadRequest(itemId, flat, {base, layers}, true, replacementId);
  assert.ok(layered.body instanceof FormData);
  // The browser must set the multipart boundary itself.
  assert.equal(layered.headers['Content-Type'], undefined);
  assert.equal(layered.headers['x-item-id'], itemId);
  assert.equal(layered.headers['x-replace'], 'true');
  assert.equal(layered.headers['x-replace-id'], replacementId);
  // One-copy layered storage sends only the redacted base and layer JSON; the
  // merged image is rendered locally on demand and never uploaded.
  assert.equal(layered.body.get('image'), null);
  const basePart = layered.body.get('base');
  assert.ok(basePart instanceof Blob);
  assert.equal(basePart.size, 2);
  assert.equal(layered.body.get('layers'), JSON.stringify(layers));
  const uploaded = await new Response(basePart).arrayBuffer();
  assert.deepEqual([...new Uint8Array(uploaded)], [4, 5]);
});

test('captures auto-save only for the approved owner present at capture time while online', () => {
  const blob = new Blob([new Uint8Array([1])], {type: 'image/png'});
  const desktop = {blob, id: 'capture-1', at: 1, autoSaveFor: 'approved-owner'};
  assert.equal(shouldAutoSaveCapture(desktop, 'approved-owner', true), true);
  // Offline keeps the capture as a manual retry preview.
  assert.equal(shouldAutoSaveCapture(desktop, 'approved-owner', false), false);
  // A capture can never auto-save for another signed-in account.
  assert.equal(shouldAutoSaveCapture(desktop, 'other-user', true), false);
  // Extension/manual imports carry autoSaveFor null and always need Save.
  assert.equal(shouldAutoSaveCapture({...desktop, autoSaveFor: null}, 'approved-owner', true), false);
});

test('only pre-reservation statuses allow a safe layered-to-flat retry', () => {
  for (const status of [400, 404, 415, 503]) {
    assert.equal(isLayeredUnsupportedError({context: new Response(null, {status})}), true, `Response ${status}`);
    assert.equal(isLayeredUnsupportedError({context: {status}}), true, `context ${status}`);
  }
  for (const status of [401, 403, 409, 413, 429, 500, 507]) {
    assert.equal(isLayeredUnsupportedError({context: new Response(null, {status})}), false, `Response ${status}`);
  }
  assert.equal(isLayeredUnsupportedError(null), false);
  assert.equal(isLayeredUnsupportedError(undefined), false);
  assert.equal(isLayeredUnsupportedError(new Error('network')), false);
  assert.equal(isLayeredUnsupportedError({context: {}}), false);
  assert.equal(isLayeredUnsupportedError({context: {status: '415'}}), false);
});

test('only a quota rejection reports HTTP 507 and allows a flattened quota fallback', () => {
  assert.equal(isScreenshotQuotaError({context: new Response(null, {status: 507})}), true);
  assert.equal(isScreenshotQuotaError({context: {status: 507}}), true);
  for (const status of [400, 401, 403, 404, 413, 415, 500, 503]) {
    assert.equal(isScreenshotQuotaError({context: new Response(null, {status})}), false, `Response ${status}`);
  }
  assert.equal(isScreenshotQuotaError(null), false);
  assert.equal(isScreenshotQuotaError(undefined), false);
  assert.equal(isScreenshotQuotaError(new Error('network')), false);
  assert.equal(isScreenshotQuotaError({context: {}}), false);
  assert.equal(isScreenshotQuotaError({context: {status: '507'}}), false);
});
