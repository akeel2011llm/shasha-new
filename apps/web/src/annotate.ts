// Screenshot annotation model and rendering helpers.
// Annotations are stored in natural image pixel coordinates so zoom never
// changes their meaning. Rendering is flattened to PNG for saving; redaction
// is applied directly to the source pixels before annotations are drawn.

export type AnnotateTool = 'arrow' | 'rect' | 'ellipse' | 'pen' | 'highlight' | 'text' | 'step' | 'redact';
export type SizeChoice = 1 | 2 | 3;
export type Point = { x: number; y: number };

export type Annotation =
  | { id: string; type: 'arrow'; from: Point; to: Point; color: string; size: SizeChoice }
  | { id: string; type: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; color: string; size: SizeChoice }
  | { id: string; type: 'pen' | 'highlight'; points: Point[]; color: string; size: SizeChoice }
  | { id: string; type: 'text'; x: number; y: number; text: string; color: string; size: SizeChoice; rtl: boolean }
  | { id: string; type: 'step'; x: number; y: number; number: number; color: string; size: SizeChoice }
  | { id: string; type: 'redact'; x: number; y: number; w: number; h: number };

export type AnnotationState = {
  items: Annotation[];
  past: Annotation[][];
  future: Annotation[][];
};

export const annotationColors = [
  { key: 'red', value: '#e5484d' },
  { key: 'blue', value: '#2563eb' },
  { key: 'green', value: '#138a4b' },
  { key: 'amber', value: '#f2b01e' },
  { key: 'ink', value: '#111827' },
  { key: 'white', value: '#ffffff' },
] as const;

export const annotateTools: AnnotateTool[] = ['arrow', 'rect', 'ellipse', 'pen', 'highlight', 'text', 'step', 'redact'];
export const HISTORY_LIMIT = 50;

export function emptyAnnotationState(): AnnotationState {
  return { items: [], past: [], future: [] };
}

export function commitAnnotation(state: AnnotationState, annotation: Annotation): AnnotationState {
  const past = [...state.past, state.items];
  if (past.length > HISTORY_LIMIT) past.shift();
  return { items: [...state.items, annotation], past, future: [] };
}

export function undoAnnotation(state: AnnotationState): AnnotationState {
  if (!state.past.length) return state;
  const previous = state.past[state.past.length - 1];
  return { items: previous, past: state.past.slice(0, -1), future: [state.items, ...state.future] };
}

export function redoAnnotation(state: AnnotationState): AnnotationState {
  if (!state.future.length) return state;
  const [next, ...future] = state.future;
  return { items: next, past: [...state.past, state.items], future };
}

export function nextStepNumber(items: Annotation[]): number {
  let max = 0;
  for (const item of items) if (item.type === 'step' && item.number > max) max = item.number;
  return max + 1;
}

export function detectRtl(text: string): boolean {
  const firstStrong = text.match(/[\p{L}]/u)?.[0];
  return !!firstStrong && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u.test(firstStrong);
}

export function clampPoint(point: Point, width: number, height: number): Point {
  return {
    x: Math.min(width, Math.max(0, Math.round(point.x))),
    y: Math.min(height, Math.max(0, Math.round(point.y))),
  };
}

export function rectFromPoints(a: Point, b: Point): { x: number; y: number; w: number; h: number } {
  const x = Math.round(Math.min(a.x, b.x));
  const y = Math.round(Math.min(a.y, b.y));
  const w = Math.round(Math.abs(a.x - b.x));
  const h = Math.round(Math.abs(a.y - b.y));
  return { x, y, w, h };
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const sizeFactor = (size: SizeChoice, small: number, medium: number, large: number) =>
  size === 1 ? small : size === 3 ? large : medium;

export function strokeWidth(size: SizeChoice, width: number, height: number): number {
  const base = Math.max(2, Math.min(width, height) * 0.004);
  return Math.max(2, Math.round(base * sizeFactor(size, 0.7, 1, 1.5)));
}

export function textFontSize(size: SizeChoice, width: number, height: number): number {
  const base = Math.max(16, Math.min(width, height) * 0.03);
  return Math.round(base * sizeFactor(size, 0.8, 1, 1.35));
}

export function stepRadius(size: SizeChoice, width: number, height: number): number {
  const base = Math.max(14, Math.min(width, height) * 0.022);
  return Math.round(base * sizeFactor(size, 0.8, 1, 1.25));
}

export function redactionBlockSize(width: number, height: number): number {
  return Math.max(10, Math.round(Math.min(width, height) * 0.028));
}

export function readableInk(hex: string): '#ffffff' | '#111827' {
  const value = hex.replace('#', '');
  if (value.length !== 6) return '#ffffff';
  const channels = [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16) / 255);
  const linear = channels.map(channel => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return luminance > 0.5 ? '#111827' : '#ffffff';
}

function drawPen(ctx: CanvasRenderingContext2D, points: Point[], color: string, size: SizeChoice, width: number, height: number, highlight: boolean) {
  if (!points.length) return;
  const lineWidth = highlight ? strokeWidth(size, width, height) * 3.2 : strokeWidth(size, width, height);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = highlight ? 0.38 : 1;
  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length - 1; index += 1) {
      const current = points[index];
      const next = points[index + 1];
      ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawArrow(ctx: CanvasRenderingContext2D, from: Point, to: Point, color: string, size: SizeChoice, width: number, height: number) {
  const lineWidth = strokeWidth(size, width, height);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const headLength = Math.max(14, lineWidth * 4.5);
  const headWidth = Math.max(10, lineWidth * 2.6);
  const baseX = to.x - Math.cos(angle) * headLength;
  const baseY = to.y - Math.sin(angle) * headLength;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(baseX + Math.cos(angle) * lineWidth * 0.4, baseY + Math.sin(angle) * lineWidth * 0.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - Math.cos(angle) * headLength - Math.sin(angle) * headWidth, to.y - Math.sin(angle) * headLength + Math.cos(angle) * headWidth);
  ctx.lineTo(to.x - Math.cos(angle) * headLength + Math.sin(angle) * headWidth, to.y - Math.sin(angle) * headLength - Math.cos(angle) * headWidth);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawText(ctx: CanvasRenderingContext2D, item: Extract<Annotation, { type: 'text' }>, width: number, height: number) {
  const fontSize = textFontSize(item.size, width, height);
  ctx.save();
  ctx.font = `700 ${fontSize}px "IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = item.rtl ? 'rtl' : 'ltr';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, fontSize * 0.16);
  ctx.strokeStyle = readableInk(item.color) === '#ffffff' ? 'rgba(0,0,0,0.72)' : 'rgba(255,255,255,0.92)';
  ctx.strokeText(item.text, item.x, item.y);
  ctx.fillStyle = item.color;
  ctx.fillText(item.text, item.x, item.y);
  ctx.restore();
}

export function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  item: Annotation,
  width: number,
  height: number,
  preview = false,
) {
  if (item.type === 'redact') {
    if (preview) {
      ctx.save();
      ctx.fillStyle = 'rgba(17,24,39,0.28)';
      ctx.strokeStyle = 'rgba(17,24,39,0.85)';
      ctx.lineWidth = Math.max(2, Math.min(width, height) * 0.003);
      ctx.setLineDash([Math.max(8, width * 0.012), Math.max(6, width * 0.008)]);
      ctx.fillRect(item.x, item.y, item.w, item.h);
      ctx.strokeRect(item.x, item.y, item.w, item.h);
      ctx.restore();
    }
    return;
  }
  if (item.type === 'arrow') {
    drawArrow(ctx, item.from, item.to, item.color, item.size, width, height);
    return;
  }
  if (item.type === 'rect' || item.type === 'ellipse') {
    const lineWidth = strokeWidth(item.size, width, height);
    ctx.save();
    ctx.strokeStyle = item.color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (item.type === 'rect') {
      const inset = lineWidth / 2;
      ctx.roundRect(item.x + inset, item.y + inset, Math.max(0, item.w - lineWidth), Math.max(0, item.h - lineWidth), Math.min(lineWidth * 2, item.w / 4, item.h / 4));
    } else {
      ctx.ellipse(item.x + item.w / 2, item.y + item.h / 2, Math.max(1, item.w / 2 - lineWidth / 2), Math.max(1, item.h / 2 - lineWidth / 2), 0, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (item.type === 'pen' || item.type === 'highlight') {
    drawPen(ctx, item.points, item.color, item.size, width, height, item.type === 'highlight');
    return;
  }
  if (item.type === 'text') {
    if (item.text.trim()) drawText(ctx, item, width, height);
    return;
  }
  if (item.type === 'step') {
    const radius = stepRadius(item.size, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.arc(item.x, item.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.lineWidth = Math.max(2, radius * 0.1);
    ctx.strokeStyle = readableInk(item.color) === '#ffffff' ? 'rgba(255,255,255,0.9)' : 'rgba(17,24,39,0.35)';
    ctx.stroke();
    ctx.fillStyle = readableInk(item.color);
    ctx.font = `700 ${Math.round(radius * 1.15)}px "IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(item.number), item.x, item.y + radius * 0.05);
    ctx.restore();
  }
}

function applyRedactions(ctx: CanvasRenderingContext2D, source: CanvasImageSource, blocks: Extract<Annotation, { type: 'redact' }>[], width: number, height: number) {
  if (!blocks.length) return;
  const size = redactionBlockSize(width, height);
  const scratch = document.createElement('canvas');
  const scratchCtx = scratch.getContext('2d');
  if (!scratchCtx) return;
  for (const block of blocks) {
    const x = Math.max(0, Math.min(width, block.x));
    const y = Math.max(0, Math.min(height, block.y));
    const w = Math.max(0, Math.min(width - x, block.w));
    const h = Math.max(0, Math.min(height - y, block.h));
    if (w < 2 || h < 2) continue;
    const smallW = Math.max(1, Math.ceil(w / size));
    const smallH = Math.max(1, Math.ceil(h / size));
    scratch.width = smallW;
    scratch.height = smallH;
    scratchCtx.imageSmoothingEnabled = true;
    scratchCtx.drawImage(source, x, y, w, h, 0, 0, smallW, smallH);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(scratch, 0, 0, smallW, smallH, x, y, smallW * size, smallH * size);
    ctx.restore();
  }
  scratch.width = 0;
  scratch.height = 0;
}

// Paints the source image, pixelated redactions and all annotations into ctx.
export function renderAnnotated(ctx: CanvasRenderingContext2D, source: CanvasImageSource, items: Annotation[], width: number, height: number) {
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  ctx.restore();
  applyRedactions(ctx, source, items.filter((item): item is Extract<Annotation, { type: 'redact' }> => item.type === 'redact'), width, height);
  for (const item of items) drawAnnotation(ctx, item, width, height);
}

export async function blobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob);
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 32_000_000) throw new Error('invalid-image');
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('invalid-image');
    context.drawImage(bitmap, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}

export async function exportAnnotatedPng(source: HTMLCanvasElement, items: Annotation[]): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('export-failed');
    renderAnnotated(context, source, items, source.width, source.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(value => value ? resolve(value) : reject(new Error('export-failed')), 'image/png');
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
