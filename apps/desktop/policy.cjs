'use strict';

const VALID_KEYS = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2]))$/;
const LIMIT = 65_536;

function shortcut(value) {
  if (!value || typeof value !== 'object' || !VALID_KEYS.test(value.code) || value.alt !== true
    || typeof value.ctrl !== 'boolean' || typeof value.shift !== 'boolean' || value.meta !== false) return null;
  const key = value.code.startsWith('Key') ? value.code.slice(3)
    : value.code.startsWith('Digit') ? value.code.slice(5) : value.code;
  return [value.ctrl && 'Control', 'Alt', value.shift && 'Shift', key].filter(Boolean).join('+');
}

function readableClipboard(value) {
  return typeof value === 'string' && value.length > 0
    && Buffer.byteLength(value, 'utf8') <= LIMIT;
}

function nextClipboard(previous, current, enabled) {
  if (!enabled || !readableClipboard(current) || current === previous) return null;
  return current;
}

module.exports = { shortcut, readableClipboard, nextClipboard, LIMIT };
