// Offscreen document: stitches captured viewports onto a canvas, enforces the
// 32 MP / 32,000 px limits and re-encodes PNG until it fits the 5 MB upload cap.
import { MAX_CAPTURE_PIXELS, MAX_OUTPUT_DIMENSION, MAX_PNG_BYTES, nextDownscale } from './src/plan.js';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen' || message.type !== 'shasha-stitch') return;
  stitch(message).then(result => sendResponse(result)).catch(error => sendResponse({ ok: false, error: String(error && error.message || error) }));
  return true;
});

async function loadBitmap(dataUrl) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return createImageBitmap(blob);
}

function encode(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('encode-failed')), 'image/png');
  });
}

function scaledCanvas(source, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas-unavailable');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('encode-failed'));
    reader.readAsDataURL(blob);
  });
}

async function stitch(payload) {
  const { mode, frames, plan, crop } = payload;
  if (!Array.isArray(frames) || !frames.length || !plan) throw new Error('invalid-payload');
  const vertical = mode === 'portrait';
  const outputWidth = Math.max(1, Number(plan.outputWidth) || 0);
  const outputHeight = Math.max(1, Number(plan.outputHeight) || 0);
  const first = await loadBitmap(frames[0].dataUrl);
  let canvas = null;
  try {
    const capturedScale = first.width / Math.max(1, frames[0].destWidth);
    const cropX = crop ? Math.max(0, Math.round(crop.x * capturedScale)) : 0;
    const cropY = crop ? Math.max(0, Math.round(crop.y * capturedScale)) : 0;
    const cropW = crop ? Math.max(1, Math.round(crop.w * capturedScale)) : 0;
    const cropH = crop ? Math.max(1, Math.round(crop.h * capturedScale)) : 0;
    const rawWidth = crop ? cropW : outputWidth * capturedScale;
    const rawHeight = crop ? cropH : outputHeight * capturedScale;
    let limit = 1;
    const pixels = rawWidth * rawHeight;
    if (pixels > MAX_CAPTURE_PIXELS) limit = Math.sqrt(MAX_CAPTURE_PIXELS / pixels);
    const maxDimension = Math.max(rawWidth, rawHeight);
    if (maxDimension * limit > MAX_OUTPUT_DIMENSION) limit = MAX_OUTPUT_DIMENSION / maxDimension;
    const finalScale = capturedScale * limit;
    const width = Math.max(1, Math.floor((crop ? cropW : outputWidth * capturedScale) * limit));
    const height = Math.max(1, Math.floor((crop ? cropH : outputHeight * capturedScale) * limit));

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas-unavailable');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);

    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      const bitmap = index === 0 ? first : await loadBitmap(frame.dataUrl);
      try {
        if (crop) {
          const sx = Math.min(bitmap.width - 1, cropX);
          const sy = Math.min(bitmap.height - 1, cropY);
          const sw = Math.min(bitmap.width - sx, cropW);
          const sh = Math.min(bitmap.height - sy, cropH);
          context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
        } else {
          const sourceWidth = vertical ? bitmap.width : Math.min(bitmap.width, Math.round(frame.destWidth * capturedScale));
          const sourceHeight = vertical ? Math.min(bitmap.height, Math.round(frame.destHeight * capturedScale)) : bitmap.height;
          const destWidth = vertical ? width : Math.max(1, Math.round(frame.destWidth * finalScale));
          const destHeight = vertical ? Math.max(1, Math.round(frame.destHeight * finalScale)) : height;
          const destX = vertical ? 0 : Math.max(0, Math.round(frame.destX * finalScale));
          const destY = vertical ? Math.max(0, Math.round(frame.destY * finalScale)) : 0;
          context.drawImage(bitmap, 0, 0, sourceWidth, sourceHeight, destX, destY, destWidth, destHeight);
        }
      } finally {
        if (index !== 0) bitmap.close();
      }
    }

    let scale = 1;
    let blob = await encode(canvas);
    while (blob.size > MAX_PNG_BYTES) {
      const next = nextDownscale(scale);
      if (next === null) return { ok: false, error: 'too-large' };
      scale = next;
      const reduced = scaledCanvas(canvas, scale);
      blob = await encode(reduced);
      reduced.width = 0;
      reduced.height = 0;
    }
    const dataUrl = await blobToDataUrl(blob);
    return {
      ok: true,
      dataUrl,
      width: Math.round(width * scale),
      height: Math.round(height * scale),
      scale: scale * limit,
      bytes: blob.size,
      mode,
    };
  } finally {
    first.close();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}
