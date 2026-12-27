import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editorScale, fitEditorViewport, zoomEditorViewport, pinchEditorViewport, MAX_EDITOR_SCALE, MIN_EDITOR_SCALE } from '../apps/web/src/editor-viewport.ts';
import { drawAnnotation } from '../apps/web/src/annotate.ts';

test('fit uses both dimensions, centres the image and supports tall screenshots below 25%', () => {
  for (const stage of [{ width: 390, height: 600 }, { width: 1440, height: 650 }]) {
    for (const image of [{ width: 2400, height: 1600 }, { width: 1200, height: 32000 }]) {
      const view = fitEditorViewport(image, stage);
      assert(view.x >= 11.9 && view.y >= 11.9);
      assert(image.width * view.scale <= stage.width - 23.9);
      assert(image.height * view.scale <= stage.height - 23.9);
    }
  }
  assert(fitEditorViewport({ width: 1200, height: 32000 }, { width: 390, height: 600 }).scale < 0.25);
  assert.equal(editorScale(Infinity), 1);
  assert.equal(editorScale(-1), MIN_EDITOR_SCALE);
  assert.equal(editorScale(1e6), MAX_EDITOR_SCALE);
});

test('zoom keeps the image anchor stationary and two-finger motion pans without changing scale', () => {
  const initial = { x: 20, y: 30, scale: 0.5 }, anchor = { x: 170, y: 180 };
  const zoomed = zoomEditorViewport(initial, 2, anchor);
  assert.equal((anchor.x - initial.x) / initial.scale, (anchor.x - zoomed.x) / zoomed.scale);
  assert.equal((anchor.y - initial.y) / initial.scale, (anchor.y - zoomed.y) / zoomed.scale);
  const start = [{ x: 100, y: 100 }, { x: 200, y: 100 }];
  const moved = pinchEditorViewport(initial, start, [{ x: 125, y: 140 }, { x: 225, y: 140 }]);
  assert.deepEqual(moved, { x: 45, y: 70, scale: 0.5 });
  const pinched = pinchEditorViewport(initial, start, [{ x: 50, y: 100 }, { x: 250, y: 100 }]);
  assert.equal(pinched.scale, 1);
  assert.equal((150 - initial.x) / initial.scale, (150 - pinched.x) / pinched.scale);
});

test('filled rectangles and ellipses honour the exact opacity without an extra transparency multiplier', () => {
  for (const type of ['rect', 'ellipse']) {
    for (const opacity of [10, 50, 100]) {
      const fills = [], strokes = [], stack = [];
      const ctx = {
        globalAlpha: 1,
        save() { stack.push(this.globalAlpha); },
        restore() { this.globalAlpha = stack.pop(); },
        beginPath() {}, roundRect() {}, ellipse() {},
        fill() { fills.push(this.globalAlpha); },
        stroke() { strokes.push(this.globalAlpha); },
      };
      drawAnnotation(ctx, { id: 'shape', type, x: 10, y: 10, w: 60, h: 60, size: 4, color: '#ff0000', fill: true, opacity }, 100, 100);
      assert.deepEqual(fills, [opacity / 100]);
      assert.deepEqual(strokes, [opacity / 100]);
      assert.equal(ctx.globalAlpha, 1);
    }
  }
});
