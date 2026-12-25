import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLayerDocument, clampAnnotationSize, commitAnnotation, detectRtl, emptyAnnotationState, layerDocumentBytes,
  nextStepNumber, normalizeLayerDocument, panScroll, readableInk, rectFromPoints, redoAnnotation, undoAnnotation,
} from '../apps/web/src/annotate.ts';

const arrow = (id) => ({id, type: 'arrow', from: {x: 1, y: 2}, to: {x: 30, y: 40}, color: '#e5484d', size: 2});

test('annotation history supports commit, undo, redo and clears redo on a new mark', () => {
  let state = emptyAnnotationState();
  state = commitAnnotation(state, arrow('a'));
  state = commitAnnotation(state, arrow('b'));
  assert.deepEqual(state.items.map(item => item.id), ['a', 'b']);
  state = undoAnnotation(state);
  assert.deepEqual(state.items.map(item => item.id), ['a']);
  state = redoAnnotation(state);
  assert.deepEqual(state.items.map(item => item.id), ['a', 'b']);
  state = undoAnnotation(state);
  state = commitAnnotation(state, arrow('c'));
  assert.deepEqual(state.items.map(item => item.id), ['a', 'c']);
  assert.deepEqual(state.future, []);
  state = undoAnnotation(state);
  state = undoAnnotation(state);
  assert.deepEqual(state.items, []);
  assert.equal(undoAnnotation(state), state);
});

test('step numbers continue after the highest visible marker', () => {
  assert.equal(nextStepNumber([]), 1);
  assert.equal(nextStepNumber([
    {id: 's1', type: 'step', x: 0, y: 0, number: 1, color: '#e5484d', size: 2},
    arrow('a'),
    {id: 's2', type: 'step', x: 0, y: 0, number: 3, color: '#e5484d', size: 2},
  ]), 4);
});

test('text direction follows the first strong character', () => {
  assert.equal(detectRtl('مرحبا'), true);
  assert.equal(detectRtl('  "سلام" 123'), true);
  assert.equal(detectRtl('Hello'), false);
  assert.equal(detectRtl('123 - !'), false);
  assert.equal(detectRtl(''), false);
});

test('geometry helpers normalize rectangles and pick readable marker ink', () => {
  assert.deepEqual(rectFromPoints({x: 50, y: 20}, {x: 10, y: 55}), {x: 10, y: 20, w: 40, h: 35});
  assert.equal(readableInk('#f2b01e'), '#111827');
  assert.equal(readableInk('#2563eb'), '#ffffff');
  assert.equal(readableInk('#ffffff'), '#111827');
  assert.equal(readableInk('#111827'), '#ffffff');
});

test('annotation size clamps to supported point range', () => {
  assert.equal(clampAnnotationSize(4), 4);
  assert.equal(clampAnnotationSize(0), 1);
  assert.equal(clampAnnotationSize(99), 24);
  assert.equal(clampAnnotationSize(Number.NaN), 4);
});

test('space-drag panning follows the pointer in both axes', () => {
  // Dragging right/down pulls the image with the pointer, decreasing scroll offsets.
  assert.deepEqual(panScroll(100, 200, 30, 40), {left: 70, top: 160});
  assert.deepEqual(panScroll(100, 200, -30, -40), {left: 130, top: 240});
  assert.deepEqual(panScroll(0, 0, 25, -15), {left: -25, top: 15});
});

test('editable layer documents keep drawable marks and omit baked redactions', () => {
  const redact = {id: 'x1', type: 'redact', x: 4, y: 5, w: 10, h: 12};
  const text = {id: 't1', type: 'text', x: 8, y: 9, text: 'ملاحظة', color: '#111827', size: 5, rtl: true, opacity: 80};
  const doc = buildLayerDocument([arrow('a1'), redact, text], 640, 480);
  assert.deepEqual(doc, {version: 1, width: 640, height: 480, items: [arrow('a1'), text]});
  assert.equal(layerDocumentBytes(doc), new TextEncoder().encode(JSON.stringify(doc)).byteLength);
  // Redactions can never be reintroduced through an untrusted layer document.
  assert.equal(normalizeLayerDocument({version: 1, width: 640, height: 480, items: [redact]}), null);
  // Dimension constraints are enforced during round trips.
  assert.equal(normalizeLayerDocument(doc, 640, 480)?.items.length, 2);
  assert.equal(normalizeLayerDocument(doc, 641, 480), null);
  assert.equal(buildLayerDocument([], 640, 480)?.items.length, 0);
});
