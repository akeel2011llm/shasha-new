import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTURE_SHORTCUT_ACTIONS, DEFAULT_CAPTURE_SHORTCUTS, EXTENSION_CAPTURE_SHORTCUT_DEFAULTS, SHORTCUTS_KEY,
  bindingFromKeyboardEvent, formatShortcut, isModifierCode, isShortcutKey, matchesShortcut, normalizeShortcutBinding,
  readCaptureShortcuts, readExtensionShortcuts, sameShortcut, shortcutConflict, writeCaptureShortcuts,
} from '../apps/web/src/shortcuts.ts';

test('default capture shortcuts are distinct, include Alt and format readably', () => {
  assert.deepEqual(CAPTURE_SHORTCUT_ACTIONS, ['capture', 'assisted']);
  const {capture, assisted} = DEFAULT_CAPTURE_SHORTCUTS;
  assert.equal(sameShortcut(capture, assisted), false);
  assert.equal(capture.alt, true);
  assert.equal(assisted.alt, true);
  assert.equal(formatShortcut(capture), 'Alt+Shift+S');
  assert.equal(formatShortcut(assisted), 'Alt+Shift+A');
  assert.equal(formatShortcut({code: 'KeyP', alt: true, ctrl: true, meta: false, shift: false}), 'Ctrl+Alt+P');
  assert.equal(formatShortcut({code: 'F5', alt: true, ctrl: false, meta: true, shift: true}), 'Alt+Shift+Meta+F5');
  assert.equal(formatShortcut({code: 'Digit7', alt: true, ctrl: false, meta: false, shift: false}), 'Alt+7');
});

test('key recorder waits for a main key and requires Alt', () => {
  assert.equal(bindingFromKeyboardEvent({code: 'AltLeft', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false}), null);
  assert.equal(bindingFromKeyboardEvent({code: 'ShiftRight', altKey: false, ctrlKey: false, metaKey: false, shiftKey: true}), null);
  assert.deepEqual(
    bindingFromKeyboardEvent({code: 'KeyS', altKey: false, ctrlKey: false, metaKey: false, shiftKey: true}),
    {error: 'shortcutNeedsAlt'},
  );
  assert.deepEqual(
    bindingFromKeyboardEvent({code: 'Slash', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false}),
    {error: 'shortcutKeyUnsupported'},
  );
  assert.deepEqual(
    bindingFromKeyboardEvent({code: 'KeyK', altKey: true, ctrlKey: true, metaKey: false, shiftKey: true}),
    {binding: {code: 'KeyK', alt: true, ctrl: true, meta: false, shift: true}},
  );
  assert.deepEqual(
    bindingFromKeyboardEvent({code: 'F12', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false}),
    {binding: {code: 'F12', alt: true, ctrl: false, meta: false, shift: false}},
  );
});

test('shortcut matching and conflicts compare every modifier and key exactly', () => {
  const binding = {code: 'KeyS', alt: true, ctrl: false, meta: false, shift: true};
  assert.equal(matchesShortcut({code: 'KeyS', altKey: true, ctrlKey: false, metaKey: false, shiftKey: true}, binding), true);
  assert.equal(matchesShortcut({code: 'KeyS', altKey: true, ctrlKey: true, metaKey: false, shiftKey: true}, binding), false);
  assert.equal(matchesShortcut({code: 'KeyA', altKey: true, ctrlKey: false, metaKey: false, shiftKey: true}, binding), false);
  assert.equal(shortcutConflict(DEFAULT_CAPTURE_SHORTCUTS, 'assisted', {...binding}), 'capture');
  assert.equal(shortcutConflict(DEFAULT_CAPTURE_SHORTCUTS, 'assisted', {code: 'KeyA', alt: true, ctrl: false, meta: false, shift: true}), null);
  assert.equal(shortcutConflict(DEFAULT_CAPTURE_SHORTCUTS, 'capture', {...DEFAULT_CAPTURE_SHORTCUTS.capture}), null);
});

test('stored shortcuts reject malformed values, duplicates and blocked storage', () => {
  assert.equal(isModifierCode('ControlLeft'), true);
  assert.equal(isModifierCode('KeyS'), false);
  assert.equal(isShortcutKey('KeyS'), true);
  assert.equal(isShortcutKey('Digit4'), true);
  assert.equal(isShortcutKey('F10'), true);
  assert.equal(isShortcutKey('F13'), false);
  assert.equal(isShortcutKey('Enter'), false);
  assert.equal(normalizeShortcutBinding({...DEFAULT_CAPTURE_SHORTCUTS.capture, alt: false}), null);
  assert.equal(normalizeShortcutBinding({...DEFAULT_CAPTURE_SHORTCUTS.capture, code: 'Enter'}), null);
  assert.equal(normalizeShortcutBinding({...DEFAULT_CAPTURE_SHORTCUTS.capture, extra: true})?.code, 'KeyS');

  const data = new Map();
  const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)};
  assert.deepEqual(readCaptureShortcuts(null), DEFAULT_CAPTURE_SHORTCUTS);
  const custom = {
    capture: {code: 'F1', alt: true, ctrl: false, meta: false, shift: false},
    assisted: {code: 'F2', alt: true, ctrl: true, meta: false, shift: false},
  };
  writeCaptureShortcuts(custom, storage);
  assert.deepEqual(readCaptureShortcuts(storage), custom);
  assert.deepEqual(JSON.parse(data.get(SHORTCUTS_KEY)), custom);

  // The assisted shortcut collides with the default capture shortcut, so it is ignored.
  data.set(SHORTCUTS_KEY, JSON.stringify({
    capture: DEFAULT_CAPTURE_SHORTCUTS.capture,
    assisted: DEFAULT_CAPTURE_SHORTCUTS.capture,
  }));
  assert.deepEqual(readCaptureShortcuts(storage), DEFAULT_CAPTURE_SHORTCUTS);

  // Missing Alt, unknown keys and non-object JSON fall back to defaults.
  data.set(SHORTCUTS_KEY, JSON.stringify({
    capture: {...DEFAULT_CAPTURE_SHORTCUTS.capture, code: 'Enter'},
    assisted: {...DEFAULT_CAPTURE_SHORTCUTS.assisted, alt: false},
  }));
  assert.deepEqual(readCaptureShortcuts(storage), DEFAULT_CAPTURE_SHORTCUTS);
  data.set(SHORTCUTS_KEY, 'not json');
  assert.deepEqual(readCaptureShortcuts(storage), DEFAULT_CAPTURE_SHORTCUTS);
  data.set(SHORTCUTS_KEY, '[]');
  assert.deepEqual(readCaptureShortcuts(storage), DEFAULT_CAPTURE_SHORTCUTS);
  assert.doesNotThrow(() => writeCaptureShortcuts(DEFAULT_CAPTURE_SHORTCUTS, {setItem() { throw new Error('blocked'); }}));
  assert.deepEqual(readCaptureShortcuts({getItem() { throw new Error('blocked'); }}), DEFAULT_CAPTURE_SHORTCUTS);
});

test('extension shortcut announcements are whitespace-trimmed, bounded and restricted to capture modes', () => {
  const long = 'Alt+Shift+' + 'X'.repeat(80);
  const parsed = readExtensionShortcuts({
    visible: '  Alt+Shift+1  ',
    area: '',
    portrait: long,
    landscape: 42,
    extra: 'Alt+Shift+9',
  });
  assert.equal(parsed.visible, 'Alt+Shift+1');
  assert.equal(parsed.area, undefined);
  assert.equal(parsed.portrait?.length, 48);
  assert.equal(parsed.landscape, undefined);
  assert.equal('extra' in parsed, false);
  assert.deepEqual(readExtensionShortcuts(null), {});
  assert.deepEqual(readExtensionShortcuts('bad'), {});
  assert.deepEqual(readExtensionShortcuts([]), {});
  assert.deepEqual(Object.keys(EXTENSION_CAPTURE_SHORTCUT_DEFAULTS), ['visible', 'area', 'portrait', 'landscape']);
});
