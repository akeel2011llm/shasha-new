// Pure scrolling-capture planning shared by the service worker and tests.

export const MAX_CAPTURE_PIXELS = 32_000_000;
export const MAX_FRAMES = 30;
export const MAX_OUTPUT_DIMENSION = 32_000;
export const MAX_PNG_BYTES = 5 * 1024 * 1024;
export const MIN_SCALE = 0.35;

function outputScale(width, height, dpr, maxPixels) {
  const raw = width * height * dpr * dpr;
  let scale = raw > maxPixels ? Math.sqrt(maxPixels / raw) : 1;
  const maxDimension = Math.max(width, height) * dpr;
  if (maxDimension * scale > MAX_OUTPUT_DIMENSION) scale = MAX_OUTPUT_DIMENSION / maxDimension;
  return Math.min(1, Math.max(0.05, Math.floor(scale * 1000) / 1000));
}

// metrics are CSS pixels from the active tab. Frames list exact scroll
// positions and where each captured viewport belongs in the final image.
export function planCapture(mode, metrics, options = {}) {
  const maxFrames = options.maxFrames ?? MAX_FRAMES;
  const maxPixels = options.maxPixels ?? MAX_CAPTURE_PIXELS;
  const dpr = Number.isFinite(options.dpr) && options.dpr > 0 ? options.dpr : 1;
  const viewportWidth = Math.max(1, Math.floor(metrics.viewportWidth || 0));
  const viewportHeight = Math.max(1, Math.floor(metrics.viewportHeight || 0));
  const scrollWidth = Math.max(viewportWidth, Math.ceil(metrics.scrollWidth || 0));
  const scrollHeight = Math.max(viewportHeight, Math.ceil(metrics.scrollHeight || 0));
  const vertical = mode === 'portrait';
  if (!vertical && mode !== 'landscape') return { ok: false, error: 'invalid-mode' };

  const outputWidth = vertical ? viewportWidth : scrollWidth;
  const outputHeight = vertical ? scrollHeight : viewportHeight;
  const pageLength = vertical ? scrollHeight : scrollWidth;
  const viewportSpan = vertical ? viewportHeight : viewportWidth;
  if (pageLength <= viewportSpan + 4) {
    return { ok: false, error: 'not-scrollable', axis: vertical ? 'vertical' : 'horizontal' };
  }
  const count = Math.ceil(pageLength / viewportSpan);
  if (count > maxFrames) return { ok: false, error: 'too-many-frames', frames: count, maxFrames };

  const frames = [];
  if (vertical) {
    for (let index = 0; index < count; index += 1) {
      const scrollY = Math.min(index * viewportHeight, outputHeight - viewportHeight);
      frames.push({
        scrollX: 0,
        scrollY,
        destX: 0,
        destY: scrollY,
        destWidth: outputWidth,
        destHeight: Math.min(viewportHeight, outputHeight - scrollY),
      });
    }
  } else {
    const startY = Math.max(0, Math.min(Math.floor(metrics.scrollY || 0), Math.max(0, scrollHeight - viewportHeight)));
    for (let index = 0; index < count; index += 1) {
      const scrollX = Math.min(index * viewportWidth, outputWidth - viewportWidth);
      frames.push({
        scrollX,
        scrollY: startY,
        destX: scrollX,
        destY: 0,
        destWidth: Math.min(viewportWidth, outputWidth - scrollX),
        destHeight: outputHeight,
      });
    }
  }
  const scale = outputScale(outputWidth, outputHeight, dpr, maxPixels);
  return {
    ok: true,
    mode,
    frames,
    outputWidth,
    outputHeight,
    dpr,
    outputScale: scale,
    pixelWidth: Math.max(1, Math.floor(outputWidth * dpr * scale)),
    pixelHeight: Math.max(1, Math.floor(outputHeight * dpr * scale)),
    downscaledForSize: scale < 1,
  };
}

export function nextDownscale(scale, factor = 0.85, minimum = MIN_SCALE) {
  if (!(scale > minimum)) return null;
  const next = Math.max(minimum, Math.round(scale * factor * 100) / 100);
  return next < scale ? next : null;
}
