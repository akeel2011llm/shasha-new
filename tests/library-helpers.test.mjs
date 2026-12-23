import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS, encodedLength, filterLibraryItems, retainedUntil, sharedByMe, sharesForItem, summarizeDiff,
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
