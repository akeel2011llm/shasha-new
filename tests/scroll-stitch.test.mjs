import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  findOverlap, layoutFrames, nextDownscale, pixelScaleLimit, STITCH_MAX_BYTES, MAX_STITCH_PIXELS,
} from '../apps/web/src/scrollStitch.ts';

// Builds a deterministic grayscale "document" with text-like horizontal bars.
function makeDocument(length, width = 120) {
  const data = new Uint8Array(length * width).fill(238);
  for (let row = 12; row < length - 12; row += 17) {
    const segment = (row * 31) % width;
    const barWidth = Math.min(width - 8, 18 + ((row * 7) % 46));
    for (let line = 0; line < 6; line += 1) {
      for (let column = segment; column < Math.min(width - 4, segment + barWidth); column += 1) {
        data[(row + line) * width + column] = 30 + ((row + line) % 5) * 12;
      }
    }
  }
  return {width, height: length, data};
}

function crop(image, start, length) {
  return {
    width: image.width,
    height: length,
    data: image.data.slice(start * image.width, (start + length) * image.width),
  };
}

test('vertical overlap is found for realistic scroll steps and rejects unrelated frames', () => {
  const doc = makeDocument(900);
  const frameHeight = 300;
  for (const scroll of [150, 200, 240]) {
    const first = crop(doc, 0, frameHeight);
    const second = crop(doc, scroll, frameHeight);
    const match = findOverlap(first, second, 'vertical');
    assert.equal(match.ok, true, `scroll ${scroll} should align`);
    assert.equal(match.overlap, frameHeight - scroll);
    assert.ok(match.diff < 1);

    const layout = layoutFrames([frameHeight, frameHeight], [match.overlap]);
    assert.deepEqual(layout.offsets, [0, scroll]);
    assert.equal(layout.total, scroll + frameHeight);
  }

  // Overlapping frames still align, and unrelated content is rejected.
  const first = crop(doc, 0, frameHeight);
  const third = crop(doc, 400, frameHeight).data;
  const shifted = crop(doc, 330, frameHeight);
  assert.equal(findOverlap(first, shifted, 'vertical').ok, false);
  const noise = new Uint8Array(third.length);
  for (let index = 0; index < noise.length; index += 1) noise[index] = (index * 53) % 255;
  assert.equal(findOverlap(first, {width: 120, height: frameHeight, data: noise}, 'vertical').ok, false);
});

test('horizontal overlap is found across wide captures', () => {
  const height = 90;
  const width = 1000;
  const data = new Uint8Array(height * width).fill(236);
  for (let column = 20; column < width - 20; column += 23) {
    for (let row = (column * 13) % 40; row < Math.min(height - 6, ((column * 13) % 40) + 26); row += 1) {
      for (let line = 0; line < 7; line += 1) data[row * width + column + line] = 40 + (column % 45);
    }
  }
  const left = {width: 400, height, data: data.slice(0, 400 * height)};
  const rightStart = 260;
  const right = {width: 400, height, data: data.slice(rightStart, (rightStart + 400) * height)};
  const match = findOverlap(left, right, 'horizontal');
  assert.equal(match.ok, true);
  assert.equal(match.overlap, 140);
  assert.equal(layoutFrames([400, 400], [match.overlap]).total, 400 + rightStart);
});

test('layout validation, pixel limits and downscale steps are bounded', () => {
  assert.throws(() => layoutFrames([100, 100], [100]));
  assert.throws(() => layoutFrames([100, 100], [0]));
  assert.deepEqual(layoutFrames([100, 100, 100], [20, 30]), {offsets: [0, 80, 150], total: 250});
  assert.equal(pixelScaleLimit(1920, 1080), 1);
  assert.ok(1920 * 30000 * pixelScaleLimit(1920, 30000) ** 2 <= MAX_STITCH_PIXELS + 0.01);
  assert.equal(nextDownscale(1), 0.85);
  assert.equal(nextDownscale(0.36), 0.35);
  assert.equal(nextDownscale(0.35), null);
  assert.equal(STITCH_MAX_BYTES, 5 * 1024 * 1024);
});
