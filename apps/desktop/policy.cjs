'use strict';

const VALID_KEYS = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2]))$/;
const LIMIT = 65_536;
const DEFAULT_BINDINGS = {
  capture: { code: 'KeyS', alt: true, ctrl: false, meta: false, shift: true },
  assisted: { code: 'KeyA', alt: true, ctrl: false, meta: false, shift: true },
};

function shortcut(value) {
  if (!value || typeof value !== 'object' || typeof value.code !== 'string' || !VALID_KEYS.test(value.code) || value.alt !== true
    || typeof value.ctrl !== 'boolean' || typeof value.shift !== 'boolean' || value.meta !== false) return null;
  const key = value.code.startsWith('Key') ? value.code.slice(3)
    : value.code.startsWith('Digit') ? value.code.slice(5) : value.code;
  return [value.ctrl && 'Control', 'Alt', value.shift && 'Shift', key].filter(Boolean).join('+');
}

function captureBindings(value) {
  const active = shortcut(value?.capture);
  const picker = shortcut(value?.assisted);
  if (!active || !picker || active === picker) return null;
  return { capture: clean(value.capture), assisted: clean(value.assisted) };
}

function clean({ code, alt, ctrl, meta, shift }) {
  return { code, alt, ctrl, meta, shift };
}

function readableClipboard(value) {
  return typeof value === 'string' && value.length > 0
    && Buffer.byteLength(value, 'utf8') <= LIMIT;
}

function nextClipboard(previous, current, enabled) {
  if (!enabled || !readableClipboard(current) || current === previous) return null;
  return current;
}

module.exports = { shortcut, captureBindings, DEFAULT_BINDINGS, readableClipboard, nextClipboard, LIMIT };
