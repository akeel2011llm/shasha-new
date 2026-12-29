import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';

const require = createRequire(import.meta.url);
const code = readFileSync(new URL('../apps/desktop/main.cjs', import.meta.url), 'utf8');

function harness(lock) {
  const events = new Map();
  const calls = [];
  const app = {
    getVersion: () => '0.1.5',
    requestSingleInstanceLock: () => lock,
    quit: () => calls.push('quit'),
    on: (name, callback) => events.set(name, callback),
    whenReady: () => {
      calls.push('whenReady');
      return { then: () => ({ catch() {} }) };
    },
  };
  const electron = {
    app,
    Menu: { buildFromTemplate: entries => entries },
    globalShortcut: { unregister() {}, unregisterAll() {} },
  };
  const fakeRequire = name => {
    if (name === 'electron') return electron;
    if (name === './package.json') return {};
    if (name === './policy.cjs') return require('../apps/desktop/policy.cjs');
    if (name === './capture.cjs') return {};
    return require(name);
  };
  const state = compileFunction(code + `
    return {
      hideToTray, updateStatus,
      fixtures(w, t) { window = w; tray = t; },
    };
  `, ['require', '__dirname'])(fakeRequire, 'unused');
  return { state, calls, events };
}

test('secondary desktop launch quits before initializing native lifecycle', () => {
  const { state, calls, events } = harness(false);
  assert.equal(state, undefined);
  assert.deepEqual(calls, ['quit']);
  assert.equal(events.size, 0);
});

test('hide-to-tray is silent and tray Exit completely directly quits', () => {
  const { state, calls } = harness(true);
  let hidden = 0;
  let menu;
  state.fixtures({ hide() { hidden++; }, isDestroyed: () => true }, {
    setToolTip() {},
    setContextMenu(value) { menu = value; },
    displayBalloon() { assert.fail('Hiding must not show a notification'); },
  });
  state.hideToTray();
  assert.equal(hidden, 1);
  state.updateStatus();
  menu.find(item => item.label === 'Exit completely').click();
  assert.deepEqual(calls, ['whenReady', 'quit']);
  assert.doesNotMatch(code, /askHowToClose|closePrompt/);
});

test('desktop CSP allows local blob reads needed for annotation without enabling inline scripts', () => {
  assert.match(code, /connect-src 'self' blob:/);
  assert.doesNotMatch(code, /script-src[^;]*'unsafe-inline'/);
});
