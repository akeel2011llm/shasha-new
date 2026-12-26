import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {planCapture, nextDownscale, MAX_FRAMES, MAX_OUTPUT_DIMENSION} from '../apps/extension/src/plan.js';
import {ALLOWED_ORIGINS, DEFAULT_APP_URL, normalizeAppUrl} from '../apps/extension/src/config.js';

test('portrait plans cover the full page with viewport-height steps and a clipped last frame', () => {
  const plan = planCapture('portrait', {viewportWidth: 1000, viewportHeight: 800, scrollWidth: 1000, scrollHeight: 2500}, {dpr: 2});
  assert.equal(plan.ok, true);
  assert.equal(plan.frames.length, 4);
  assert.deepEqual(plan.frames.map(frame => frame.scrollY), [0, 800, 1600, 1700]);
  assert.deepEqual(plan.frames.map(frame => frame.destY), [0, 800, 1600, 1700]);
  assert.equal(plan.frames[3].destHeight, 800);
  assert.equal(plan.outputHeight, 2500);
  assert.equal(plan.outputWidth, 1000);
  // 1000x2500 at 2x DPR is 10 MP, under the 32 MP cap.
  assert.equal(plan.outputScale, 1);
  assert.equal(plan.pixelWidth, 2000);
  assert.equal(plan.pixelHeight, 5000);
});

test('landscape plans move horizontally across the full width at the current vertical scroll', () => {
  const plan = planCapture('landscape', {
    viewportWidth: 800, viewportHeight: 600, scrollWidth: 2700, scrollHeight: 1200, scrollX: 0, scrollY: 240,
  }, {dpr: 1});
  assert.equal(plan.ok, true);
  assert.equal(plan.frames.length, 4);
  assert.deepEqual(plan.frames.map(frame => frame.scrollX), [0, 800, 1600, 1900]);
  assert.deepEqual(plan.frames.map(frame => frame.destX), [0, 800, 1600, 1900]);
  for (const frame of plan.frames) {
    assert.equal(frame.scrollY, 240);
    assert.equal(frame.destWidth, 800);
    assert.equal(frame.destHeight, 600);
  }
  assert.equal(plan.outputWidth, 2700);
  assert.equal(plan.outputHeight, 600);
});

test('non-scrollable pages and pages over the frame limit are rejected with reasons', () => {
  assert.deepEqual(
    planCapture('portrait', {viewportWidth: 1000, viewportHeight: 800, scrollWidth: 1000, scrollHeight: 804}),
    {ok: false, error: 'not-scrollable', axis: 'vertical'},
  );
  assert.deepEqual(
    planCapture('landscape', {viewportWidth: 1000, viewportHeight: 800, scrollWidth: 1004, scrollHeight: 800}),
    {ok: false, error: 'not-scrollable', axis: 'horizontal'},
  );
  const tall = planCapture('portrait', {viewportWidth: 1000, viewportHeight: 800, scrollWidth: 1000, scrollHeight: 800 * (MAX_FRAMES + 1)});
  assert.equal(tall.ok, false);
  assert.equal(tall.error, 'too-many-frames');
  assert.equal(tall.frames, MAX_FRAMES + 1);
  assert.equal(planCapture('square', {viewportWidth: 10, viewportHeight: 10, scrollWidth: 10, scrollHeight: 10}).error, 'invalid-mode');
});

test('very large pages are scaled down to the pixel and dimension caps', () => {
  const tall = planCapture('portrait', {viewportWidth: 1920, viewportHeight: 1080, scrollWidth: 1920, scrollHeight: 30000}, {dpr: 2, maxFrames: 40});
  assert.equal(tall.ok, true);
  assert.equal(tall.downscaledForSize, true);
  assert.ok(tall.pixelWidth * tall.pixelHeight <= 32_000_000);
  assert.ok(Math.max(tall.pixelWidth, tall.pixelHeight) <= MAX_OUTPUT_DIMENSION);
  const wide = planCapture('landscape', {viewportWidth: 800, viewportHeight: 800, scrollWidth: 60000, scrollHeight: 800}, {dpr: 1, maxFrames: 100});
  assert.equal(wide.ok, true);
  assert.ok(wide.pixelWidth <= MAX_OUTPUT_DIMENSION);
  assert.ok(wide.pixelWidth * wide.pixelHeight <= 32_000_000);
  // Tiny DPR or invalid metrics never produce a zero-sized output.
  const minimal = planCapture('portrait', {viewportWidth: 1, viewportHeight: 1, scrollWidth: 1, scrollHeight: 20}, {dpr: 0});
  assert.equal(minimal.ok, true);
  assert.ok(minimal.pixelWidth >= 1 && minimal.pixelHeight >= 1);
});

test('PNG downscale steps are bounded and app URL only accepts known Shasha origins', () => {
  assert.equal(nextDownscale(1), 0.85);
  assert.equal(nextDownscale(0.36), 0.35);
  assert.equal(nextDownscale(0.35), null);
  assert.equal(normalizeAppUrl(DEFAULT_APP_URL), 'https://shasha.akeel2011.workers.dev/');
  assert.equal(normalizeAppUrl('http://127.0.0.1:5173/library?x=1'), 'http://127.0.0.1:5173/');
  assert.equal(normalizeAppUrl('https://evil.example/'), null);
  assert.equal(normalizeAppUrl('javascript:alert(1)'), null);
  assert.equal(normalizeAppUrl(''), null);
  assert.ok(ALLOWED_ORIGINS.includes('https://shasha.akeel2011.workers.dev'));
  for (const origin of ['https://shasha1.vercel.app', 'https://shasha.gulfit.uk']) {
    assert.equal(normalizeAppUrl(`${origin}/some/path`), `${origin}/`);
  }
});

test('extension manifest host permissions and content scripts match the allowed origins', async () => {
  const manifest = JSON.parse(await readFile(new URL('../apps/extension/manifest.json', import.meta.url), 'utf8'));
  const allowed = ALLOWED_ORIGINS.slice().sort();
  assert.deepEqual(manifest.host_permissions.map(pattern => pattern.replace(/\/\*$/, '')).sort(), allowed);
  assert.deepEqual(manifest.content_scripts[0].matches.map(pattern => pattern.replace(/\/\*$/, '')).sort(), allowed);
  for (const origin of ['https://shasha1.vercel.app', 'https://shasha.gulfit.uk']) {
    assert.ok(manifest.host_permissions.includes(`${origin}/*`));
    assert.ok(manifest.content_scripts[0].matches.includes(`${origin}/*`));
  }
});

test('extension registers one command per capture mode and routes it in the worker', async () => {
  const manifest = JSON.parse(await readFile(new URL('../apps/extension/manifest.json', import.meta.url), 'utf8'));
  const background = await readFile(new URL('../apps/extension/background.js', import.meta.url), 'utf8');
  const expected = {
    'capture-visible': {mode: 'visible', key: 'Alt+Shift+1'},
    'capture-area': {mode: 'area', key: 'Alt+Shift+2'},
    'capture-portrait': {mode: 'portrait', key: 'Alt+Shift+3'},
    'capture-landscape': {mode: 'landscape', key: 'Alt+Shift+4'},
  };
  assert.deepEqual(Object.keys(manifest.commands).sort(), Object.keys(expected).sort());
  for (const [command, info] of Object.entries(expected)) {
    assert.equal(manifest.commands[command].suggested_key.default, info.key);
    assert.ok(manifest.commands[command].description.length > 0);
    assert.ok(background.includes(`'${command}': '${info.mode}'`), `${command} should map to ${info.mode}`);
  }
  assert.ok(background.includes('chrome.commands.onCommand.addListener'));
  assert.equal(manifest.commands.capture_visible, undefined);
});

test('extension shows actual browser shortcut assignments and offers the browser shortcut settings', async () => {
  const popup = await readFile(new URL('../apps/extension/popup.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../apps/extension/popup.js', import.meta.url), 'utf8');
  for (const command of ['capture-visible', 'capture-area', 'capture-portrait', 'capture-landscape']) {
    assert.ok(popup.includes(`data-command="${command}"`));
  }
  assert.ok(script.includes('chrome.commands.getAll()'));
  assert.ok(script.includes('chrome://extensions/shortcuts'));
  assert.ok(script.includes("assigned || tr('Not assigned'"));
});

test('page clipboard opt-in uses optional per-site hosts, never broad default access', async () => {
  const manifest = JSON.parse(await readFile(new URL('../apps/extension/manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);
  assert.ok(!manifest.content_scripts.some(item => item.matches.includes('https://*/*')));
  const background = await readFile(new URL('../apps/extension/background.js', import.meta.url), 'utf8');
  assert.ok(background.includes('chrome.permissions.contains'));
  assert.ok(background.includes('chrome.permissions.remove'));
  assert.ok(background.includes('chrome.scripting.registerContentScripts'));
  assert.ok(background.includes('clipboardPaused'));
});

test('opt-in page listener ignores password inputs, synthetic events, and oversize copies', async () => {
  const script = await readFile(new URL('../apps/extension/site-copy.js', import.meta.url), 'utf8');
  const listeners = {}, sent = [];
  class Input {
    constructor(type, value, start, end) {
      Object.assign(this, {type, value, selectionStart:start, selectionEnd:end});
    }
    closest(selector) { return selector === 'input[type="password"]' && this.type === 'password' ? this : null; }
  }
  const context = {
    document: { activeElement: null, addEventListener: (event, listener) => { listeners[event] = listener; } },
    window: { getSelection: () => ({ toString: () => 'selected page text' }) },
    globalThis: {}, HTMLInputElement: Input, HTMLTextAreaElement: class {},
    chrome: { runtime: { sendMessage: message => { sent.push(message); return Promise.resolve(); } } },
    TextEncoder,
  };
  vm.runInNewContext(script, context);
  assert.equal(typeof listeners.copy, 'function');
  assert.equal(typeof listeners.cut, 'function');
  context.document.activeElement = new Input('password', 'secret', 0, 6);
  listeners.copy({isTrusted:true});
  context.document.activeElement = new Input('text', 'hello world', 0, 5);
  listeners.copy({isTrusted:false});
  listeners.copy({isTrusted:true});
  context.document.activeElement = new Input('text', 'a'.repeat(65_537), 0, 65_537);
  listeners.cut({isTrusted:true});
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'hello');
});
