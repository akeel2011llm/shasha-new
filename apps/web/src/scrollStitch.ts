// Pure helpers for experimental assisted scrolling capture.
// Frames are matched by searching for the overlap between the bottom (or
// right) edge of the previous frame and the top (or left) edge of the next.

export type StitchDirection = 'vertical' | 'horizontal';

export type GrayFrame = { width: number; height: number; data: Uint8Array };

export type OverlapResult = { ok: boolean; overlap: number; diff: number };

export type OverlapOptions = {
  minRatio?: number;
  maxRatio?: number;
  threshold?: number;
};

export const MAX_STITCH_PIXELS = 32_000_000;
export const STITCH_MAX_BYTES = 5 * 1024 * 1024;

const ALIGN_ROWS = 18;
const ALIGN_COLS = 40;

export function findOverlap(
  previous: GrayFrame,
  next: GrayFrame,
  direction: StitchDirection,
  options: OverlapOptions = {},
): OverlapResult {
  const vertical = direction === 'vertical';
  const acrossLength = vertical ? previous.width : previous.height;
  if ((vertical ? previous.width !== next.width : previous.height !== next.height) || acrossLength < 2) {
    return { ok: false, overlap: 0, diff: Infinity };
  }
  const prevLength = vertical ? previous.height : previous.width;
  const nextLength = vertical ? next.height : next.width;
  const span = Math.min(prevLength, nextLength);
  // Requiring at least 12% keeps blank bands from producing false tiny overlaps.
  // When several overlaps match equally well, the smallest safe one can only add
  // blank space, never cut content.
  const minOverlap = Math.max(4, Math.round(span * (options.minRatio ?? 0.12)));
  const maxOverlap = Math.max(minOverlap, Math.min(span - 1, Math.round(span * (options.maxRatio ?? 0.6))));
  // Correct overlaps of static captures differ only by tiny rendering noise;
  // sparse text makes wrong alignments average only a few levels apart, so the
  // acceptable mean difference must stay tight.
  const threshold = options.threshold ?? 5;
  if (maxOverlap < minOverlap || prevLength < 2 || nextLength < 2) {
    return { ok: false, overlap: 0, diff: Infinity };
  }

  const acrossStep = Math.max(1, Math.floor(acrossLength / ALIGN_COLS));

  const evaluate = (overlap: number): number => {
    let total = 0;
    let count = 0;
    const prevBase = prevLength - overlap;
    for (let sample = 0; sample < ALIGN_ROWS; sample += 1) {
      const local = Math.min(overlap - 1, Math.floor(((sample + 0.5) * overlap) / ALIGN_ROWS));
      for (let across = 0; across < acrossLength; across += acrossStep) {
        const prevIndex = vertical
          ? (prevBase + local) * previous.width + across
          : across * previous.width + (prevBase + local);
        const nextIndex = vertical
          ? local * next.width + across
          : across * next.width + local;
        total += Math.abs(previous.data[prevIndex] - next.data[nextIndex]);
        count += 1;
      }
    }
    return count ? total / count : Infinity;
  };

  let bestDiff = Infinity;
  let bestOverlap = 0;
  let ties: { overlap: number; diff: number }[] = [];
  for (let overlap = maxOverlap; overlap >= minOverlap; overlap -= 1) {
    const diff = evaluate(overlap);
    if (diff < bestDiff - 0.35) {
      bestDiff = diff;
      bestOverlap = overlap;
      ties = [{ overlap, diff }];
    } else if (diff <= bestDiff + 0.35) {
      ties.push({ overlap, diff });
      if (diff < bestDiff) bestDiff = diff;
    }
  }
  if (!bestOverlap) return { ok: false, overlap: 0, diff: bestDiff };
  // When several overlaps match equally well (for example a blank band), the
  // smallest overlap is safest: it can only repeat blank space, never cut content.
  const chosen = ties.reduce((smallest, item) => item.overlap < smallest.overlap ? item : smallest, ties[0]);
  const diff = ties.reduce((lowest, item) => Math.min(lowest, item.diff), Infinity);
  const ok = Number.isFinite(diff) && diff <= threshold;
  return { ok, overlap: ok ? chosen.overlap : 0, diff: Number.isFinite(diff) ? diff : Infinity };
}

export function layoutFrames(lengths: number[], overlaps: number[]): { offsets: number[]; total: number } {
  if (!lengths.length) return { offsets: [], total: 0 };
  if (overlaps.length !== lengths.length - 1) throw new Error('overlap count mismatch');
  const offsets = [0];
  let total = lengths[0];
  for (let index = 1; index < lengths.length; index += 1) {
    const overlap = overlaps[index - 1];
    if (!Number.isFinite(overlap) || overlap <= 0 || overlap >= Math.min(lengths[index - 1], lengths[index])) {
      throw new Error('invalid overlap');
    }
    offsets.push(total - overlap);
    total = total - overlap + lengths[index];
  }
  return { offsets, total };
}

export function pixelScaleLimit(width: number, height: number, maxPixels = MAX_STITCH_PIXELS): number {
  const pixels = width * height;
  if (!(pixels > 0) || pixels <= maxPixels) return 1;
  return Math.sqrt(maxPixels / pixels);
}

export function nextDownscale(scale: number, factor = 0.85, minimum = 0.35): number | null {
  if (!(scale > minimum)) return null;
  const next = Math.max(minimum, Math.round(scale * factor * 100) / 100);
  return next < scale ? next : null;
}
