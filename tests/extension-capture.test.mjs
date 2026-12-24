import {test} from 'node:test';
import assert from 'node:assert/strict';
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
  assert.equal(normalizeAppUrl(DEFAULT_APP_URL), 'https://shasha.akeel2011llm.workers.dev/');
  assert.equal(normalizeAppUrl('http://127.0.0.1:5173/library?x=1'), 'http://127.0.0.1:5173/');
  assert.equal(normalizeAppUrl('https://evil.example/'), null);
  assert.equal(normalizeAppUrl('javascript:alert(1)'), null);
  assert.equal(normalizeAppUrl(''), null);
  assert.ok(ALLOWED_ORIGINS.includes('https://shasha.akeel2011llm.workers.dev'));
});
