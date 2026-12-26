import { createRequire } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { shortcut, readableClipboard, nextClipboard, LIMIT } = require('../apps/desktop/policy.cjs');

test('desktop global shortcuts require an explicit Alt binding and reject command injection', () => {
  const binding = { code: 'KeyS', alt: true, ctrl: false, shift: true, meta: false };
  assert.equal(shortcut(binding), 'Alt+Shift+S');
  assert.equal(shortcut({ ...binding, code: 'F12', ctrl: true }), 'Control+Alt+Shift+F12');
  for (const bad of [
    null, { ...binding, alt: false }, { ...binding, meta: true },
    { ...binding, code: 'Space' }, { ...binding, code: 'S;notepad' },
    { ...binding, code: 'KeyS', ctrl: 'true' },
  ]) assert.equal(shortcut(bad), null);
});

test('clipboard monitor only accepts new plain text up to the server limit', () => {
  assert.equal(nextClipboard('old', 'new', false), null);
  assert.equal(nextClipboard('same', 'same', true), null);
  assert.equal(nextClipboard('old', 'مرحبا', true), 'مرحبا');
  assert.equal(nextClipboard('old', '', true), null);
  assert.equal(readableClipboard('a'.repeat(LIMIT)), true);
  assert.equal(readableClipboard('a'.repeat(LIMIT + 1)), false);
  assert.equal(nextClipboard('', '😀'.repeat(LIMIT / 4 + 1), true), null);
  assert.equal(nextClipboard('', { text: 'secret' }, true), null);
});
