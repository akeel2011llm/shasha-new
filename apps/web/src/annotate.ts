// Screenshot annotation model and rendering helpers.
// Annotations are stored in natural image pixel coordinates so zoom never
// changes their meaning. Rendering is flattened to PNG for saving; redaction
// is applied directly to the source pixels before annotations are drawn.

export type AnnotateTool = 'select' | 'crop' | 'arrow' | 'rect' | 'ellipse' | 'pen' | 'highlight' | 'text' | 'step' | 'redact';
export type SizeChoice = number;
export type Point = { x: number; y: number };

export type Annotation =
  | { id: string; type: 'arrow'; from: Point; to: Point; color: string; size: SizeChoice; opacity?: number }
  | { id: string; type: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; color: string; size: SizeChoice; fill?: boolean; opacity?: number }
  | { id: string; type: 'pen' | 'highlight'; points: Point[]; color: string; size: SizeChoice; opacity?: number }
  | { id: string; type: 'text'; x: number; y: number; text: string; color: string; size: SizeChoice; rtl: boolean; opacity?: number }
  | { id: string; type: 'step'; x: number; y: number; number: number; color: string; size: SizeChoice; opacity?: number }
  | { id: string; type: 'redact'; x: number; y: number; w: number; h: number };

export type AnnotationState = {
  items: Annotation[];
  past: Annotation[][];
  future: Annotation[][];
};

// Redactions are destructive: they are baked into the private base PNG and
// never kept as editable layer marks. All other marks can be reloaded and
// edited later alongside the flattened PNG.
export type PersistedAnnotation = Exclude<Annotation, { type: 'redact' }>;
export type AnnotationLayerDocument = {
  version: 1;
  width: number;
  height: number;
  items: PersistedAnnotation[];
};

export const MAX_LAYER_BYTES = 262_144;
export const MAX_LAYER_ITEMS = 2000;
export const MAX_LAYER_POINTS = 2000;
const LAYER_TYPES = new Set(['arrow', 'rect', 'ellipse', 'pen', 'highlight', 'text', 'step']);
const LAYER_COLOR = /^#[0-9a-f]{6}$/i;

function isLayerRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function layerFinite(value: unknown, min = -1_000_000, max = 1_000_000): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
function layerInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}
function layerPoint(value: unknown): Point | null {
  if (!isLayerRecord(value) || !layerFinite(value.x) || !layerFinite(value.y)) return null;
  return { x: value.x, y: value.y };
}
function layerOpacity(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  return layerFinite(value, 10, 100) ? value : null;
}

// Validates an untrusted layer document (for example a value returned by the
// owner-only RPC) and returns only the fields the editor understands. Returns
// null when the dimension pair or any mark is invalid.
export function normalizeLayerDocument(value: unknown, expectedWidth?: number, expectedHeight?: number): AnnotationLayerDocument | null {
  if (!isLayerRecord(value) || value.version !== 1) return null;
  if (!layerInteger(value.width, 1, 32_000) || !layerInteger(value.height, 1, 32_000)) return null;
  if (expectedWidth !== undefined && value.width !== expectedWidth) return null;
  if (expectedHeight !== undefined && value.height !== expectedHeight) return null;
  if (!Array.isArray(value.items) || value.items.length > MAX_LAYER_ITEMS) return null;
  const seen = new Set<string>();
  const items: PersistedAnnotation[] = [];
  for (const raw of value.items) {
    if (!isLayerRecord(raw) || typeof raw.type !== 'string' || !LAYER_TYPES.has(raw.type)) return null;
    if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > 80 || seen.has(raw.id)) return null;
    seen.add(raw.id);
    const alpha = layerOpacity(raw.opacity);
    if (alpha === null || typeof raw.color !== 'string' || !LAYER_COLOR.test(raw.color) || !layerInteger(raw.size, 1, 24)) return null;
    const base = { id: raw.id, color: raw.color, size: raw.size, ...(alpha === undefined ? {} : { opacity: alpha }) };
    if (raw.type === 'arrow') {
      const from = layerPoint(raw.from); const to = layerPoint(raw.to);
      if (!from || !to) return null;
      items.push({ ...base, type: 'arrow', from, to });
    } else if (raw.type === 'rect' || raw.type === 'ellipse') {
      if (!layerFinite(raw.x) || !layerFinite(raw.y) || !layerFinite(raw.w, 0) || !layerFinite(raw.h, 0)) return null;
      if (raw.fill !== undefined && typeof raw.fill !== 'boolean') return null;
      items.push({ ...base, type: raw.type, x: raw.x, y: raw.y, w: raw.w, h: raw.h, ...(raw.fill === undefined ? {} : { fill: raw.fill }) });
    } else if (raw.type === 'pen' || raw.type === 'highlight') {
      if (!Array.isArray(raw.points) || raw.points.length < 1 || raw.points.length > MAX_LAYER_POINTS) return null;
      const points: Point[] = [];
      for (const candidate of raw.points) {
        const point = layerPoint(candidate);
        if (!point) return null;
        points.push(point);
      }
      items.push({ ...base, type: raw.type, points });
    } else if (raw.type === 'text') {
      if (!layerFinite(raw.x) || !layerFinite(raw.y) || typeof raw.text !== 'string' || !raw.text.trim() || raw.text.length > 120 || typeof raw.rtl !== 'boolean') return null;
      items.push({ ...base, type: 'text', x: raw.x, y: raw.y, text: raw.text, rtl: raw.rtl });
    } else if (raw.type === 'step') {
      if (!layerFinite(raw.x) || !layerFinite(raw.y) || !layerInteger(raw.number, 1, 100_000)) return null;
      items.push({ ...base, type: 'step', x: raw.x, y: raw.y, number: raw.number });
    } else {
      return null;
    }
  }
  return { version: 1, width: value.width, height: value.height, items };
}

// Builds the layer document for the given marks. Redactions are excluded
// because they are already baked into the base PNG. Returns null if a mark
// cannot be represented safely (for example a malformed imported layer).
export function buildLayerDocument(items: Annotation[], width: number, height: number): AnnotationLayerDocument | null {
  const drawable = items.filter((item): item is PersistedAnnotation => item.type !== 'redact');
  return normalizeLayerDocument({ version: 1, width, height, items: drawable }, width, height);
}

export function layerDocumentBytes(document: AnnotationLayerDocument): number {
  return new TextEncoder().encode(JSON.stringify(document)).byteLength;
}

export const annotationColors = [
  { key: 'red', value: '#e5484d' },
  { key: 'blue', value: '#2563eb' },
  { key: 'green', value: '#138a4b' },
  { key: 'amber', value: '#f2b01e' },
  { key: 'ink', value: '#111827' },
  { key: 'white', value: '#ffffff' },
] as const;

export const annotateTools: AnnotateTool[] = ['select', 'crop', 'arrow', 'rect', 'ellipse', 'pen', 'highlight', 'text', 'step', 'redact'];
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

// Panning follows the pointer: dragging right/down moves the visible image
// with the pointer, so the scroll offsets decrease by the pointer delta.
export function panScroll(scrollLeft: number, scrollTop: number, dx: number, dy: number): { left: number; top: number } {
  return { left: scrollLeft - dx, top: scrollTop - dy };
}

export const MIN_ANNOTATION_SIZE = 1;
export const MAX_ANNOTATION_SIZE = 24;
export const DEFAULT_ANNOTATION_SIZE = 4;
export const DEFAULT_ANNOTATION_OPACITY = 100;
export function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ANNOTATION_OPACITY;
  return Math.min(100, Math.max(10, Math.round(value)));
}

export function clampAnnotationSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_ANNOTATION_SIZE;
  return Math.min(MAX_ANNOTATION_SIZE, Math.max(MIN_ANNOTATION_SIZE, Math.round(size)));
}

// `size` is a point value chosen by the user (1-24). The image's shorter
// dimension scales it so marks remain proportional on small and large shots.
function pointScale(width: number, height: number): number {
  return Math.max(0.45, Math.min(width, height) / 900);
}

export function strokeWidth(size: SizeChoice, width: number, height: number): number {
  return Math.max(1, Math.round(clampAnnotationSize(size) * pointScale(width, height)));
}

export function textFontSize(size: SizeChoice, width: number, height: number): number {
  return Math.max(10, Math.round(clampAnnotationSize(size) * 4.2 * pointScale(width, height)));
}

export function stepRadius(size: SizeChoice, width: number, height: number): number {
  return Math.max(10, Math.round(clampAnnotationSize(size) * 2.6 * pointScale(width, height)));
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

function drawPen(ctx: CanvasRenderingContext2D, points: Point[], color: string, size: SizeChoice, width: number, height: number, highlight: boolean, opacity = 100) {
  if (!points.length) return;
  const lineWidth = highlight ? strokeWidth(size, width, height) * 3.2 : strokeWidth(size, width, height);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = (highlight ? 0.38 : 1) * (clampOpacity(opacity) / 100);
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

function drawArrow(ctx: CanvasRenderingContext2D, from: Point, to: Point, color: string, size: SizeChoice, width: number, height: number, opacity = 100) {
  const lineWidth = strokeWidth(size, width, height);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const headLength = Math.max(14, lineWidth * 4.5);
  const headWidth = Math.max(10, lineWidth * 2.6);
  const baseX = to.x - Math.cos(angle) * headLength;
  const baseY = to.y - Math.sin(angle) * headLength;
  ctx.save();
  ctx.globalAlpha = clampOpacity(opacity) / 100;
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
  ctx.globalAlpha = clampOpacity(item.opacity ?? 100) / 100;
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

export type Box = { x: number; y: number; w: number; h: number };
export type CropHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

export function cropBoxFromPoints(a: Point, b: Point, width: number, height: number): Box | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8
    || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return null;
  const left = Math.max(0, Math.min(width, Math.floor(Math.min(a.x, b.x))));
  const top = Math.max(0, Math.min(height, Math.floor(Math.min(a.y, b.y))));
  const right = Math.max(0, Math.min(width, Math.ceil(Math.max(a.x, b.x))));
  const bottom = Math.max(0, Math.min(height, Math.ceil(Math.max(a.y, b.y))));
  return right - left >= 8 && bottom - top >= 8 ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

export function cropAnnotations(items: Annotation[], crop: Box, width: number, height: number): PersistedAnnotation[] {
  return items.filter((item): item is PersistedAnnotation => {
    if (item.type === 'redact') return false; // baked into the cropped base, never persisted
    if (item.type === 'text') return item.x >= crop.x && item.x < crop.x + crop.w
      && item.y >= crop.y && item.y < crop.y + crop.h;
    const box = annotationBox(item, width, height);
    return box.x < crop.x + crop.w && box.y < crop.y + crop.h
      && box.x + box.w > crop.x && box.y + box.h > crop.y;
  }).map(item => moveAnnotation(item, -crop.x, -crop.y) as PersistedAnnotation);
}

export function hitTestCrop(point: Point, crop: Box, radius: number): CropHandle | null {
  const x2 = crop.x + crop.w; const y2 = crop.y + crop.h;
  const handles: Array<[CropHandle, Point]> = [
    ['nw', { x: crop.x, y: crop.y }], ['ne', { x: x2, y: crop.y }],
    ['sw', { x: crop.x, y: y2 }], ['se', { x: x2, y: y2 }],
    ['n', { x: crop.x + crop.w / 2, y: crop.y }], ['s', { x: crop.x + crop.w / 2, y: y2 }],
    ['w', { x: crop.x, y: crop.y + crop.h / 2 }], ['e', { x: x2, y: crop.y + crop.h / 2 }],
  ];
  for (const [handle, center] of handles) {
    if (Math.abs(point.x - center.x) <= radius && Math.abs(point.y - center.y) <= radius) return handle;
  }
  return point.x >= crop.x && point.x <= x2 && point.y >= crop.y && point.y <= y2 ? 'move' : null;
}

export function adjustCrop(crop: Box, handle: CropHandle, dx: number, dy: number, width: number, height: number): Box {
  const deltaX = Math.round(dx); const deltaY = Math.round(dy);
  if (handle === 'move') return {
    ...crop, x: Math.max(0, Math.min(width - crop.w, crop.x + deltaX)),
    y: Math.max(0, Math.min(height - crop.h, crop.y + deltaY)),
  };
  const x2 = crop.x + crop.w; const y2 = crop.y + crop.h;
  const left = handle.includes('w') ? Math.max(0, Math.min(x2 - 8, crop.x + deltaX)) : crop.x;
  const right = handle.includes('e') ? Math.min(width, Math.max(left + 8, x2 + deltaX)) : x2;
  const top = handle.includes('n') ? Math.max(0, Math.min(y2 - 8, crop.y + deltaY)) : crop.y;
  const bottom = handle.includes('s') ? Math.min(height, Math.max(top + 8, y2 + deltaY)) : y2;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function drawCropGuide(ctx: CanvasRenderingContext2D, crop: Box, width: number, height: number, handles = false) {
  ctx.save();
  ctx.fillStyle = 'rgba(17, 24, 39, .55)';
  ctx.fillRect(0, 0, width, crop.y);
  ctx.fillRect(0, crop.y, crop.x, crop.h);
  ctx.fillRect(crop.x + crop.w, crop.y, width - crop.x - crop.w, crop.h);
  ctx.fillRect(0, crop.y + crop.h, width, height - crop.y - crop.h);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(2, Math.min(width, height) * .003);
  ctx.setLineDash([10, 5]);
  ctx.strokeRect(crop.x + 1, crop.y + 1, crop.w - 2, crop.h - 2);
  if (handles) {
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#2563eb';
    const x2 = crop.x + crop.w; const y2 = crop.y + crop.h;
    for (const [x, y] of [
      [crop.x, crop.y], [x2, crop.y], [crop.x, y2], [x2, y2],
      [crop.x + crop.w / 2, crop.y], [crop.x + crop.w / 2, y2],
      [crop.x, crop.y + crop.h / 2], [x2, crop.y + crop.h / 2],
    ]) {
      ctx.fillRect(x - 5, y - 5, 10, 10);
      ctx.strokeRect(x - 5, y - 5, 10, 10);
    }
  }
  ctx.restore();
}

export function annotationBox(item: Annotation, width: number, height: number): Box {
  const pad = Math.max(6, Math.min(width, height) * 0.008);
  if (item.type === 'arrow') return rectFromPoints(item.from, item.to);
  if (item.type === 'rect' || item.type === 'ellipse' || item.type === 'redact') return { x: item.x, y: item.y, w: item.w, h: item.h };
  if (item.type === 'pen' || item.type === 'highlight') {
    const xs = item.points.map(p => p.x); const ys = item.points.map(p => p.y);
    const minX = Math.min(...xs); const minY = Math.min(...ys);
    return { x: minX - pad, y: minY - pad, w: Math.max(8, Math.max(...xs) - minX + pad * 2), h: Math.max(8, Math.max(...ys) - minY + pad * 2) };
  }
  if (item.type === 'step') {
    const r = stepRadius(item.size, width, height) + pad;
    return { x: item.x - r, y: item.y - r, w: r * 2, h: r * 2 };
  }
  // text
  if (item.type === 'text') {
    const font = textFontSize(item.size, width, height);
    const approxW = Math.max(font, item.text.length * font * 0.62) + pad * 2;
    const approxH = font * 1.3 + pad * 2;
    return { x: item.x - approxW / 2, y: item.y - approxH / 2, w: approxW, h: approxH };
  }
  return { x: 0, y: 0, w: 0, h: 0 };
}

function pointInBox(point: Point, box: Box, margin = 0): boolean {
  return point.x >= box.x - margin && point.x <= box.x + box.w + margin && point.y >= box.y - margin && point.y <= box.y + box.h + margin;
}

function nearLine(point: Point, a: Point, b: Point, threshold: number): boolean {
  const len = distance(a, b);
  if (len < 0.001) return distance(point, a) <= threshold;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / (len * len)));
  const proj = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  return distance(point, proj) <= threshold;
}

export function hitTestAnnotation(item: Annotation, point: Point, width: number, height: number): boolean {
  const margin = Math.max(8, Math.min(width, height) * 0.01);
  if (item.type === 'arrow') return nearLine(point, item.from, item.to, margin);
  if (item.type === 'rect' || item.type === 'ellipse' || item.type === 'redact') return pointInBox(point, { x: item.x, y: item.y, w: item.w, h: item.h }, margin);
  if (item.type === 'pen' || item.type === 'highlight') {
    for (let i = 1; i < item.points.length; i += 1) if (nearLine(point, item.points[i - 1], item.points[i], margin)) return true;
    return item.points.some(p => distance(p, point) <= margin);
  }
  if (item.type === 'step') return distance(point, { x: item.x, y: item.y }) <= stepRadius(item.size, width, height) + margin;
  return pointInBox(point, annotationBox(item, width, height), margin);
}

export function moveAnnotation(item: Annotation, dx: number, dy: number): Annotation {
  const m = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
  if (item.type === 'arrow') return { ...item, from: m(item.from), to: m(item.to) };
  if (item.type === 'rect' || item.type === 'ellipse' || item.type === 'redact') return { ...item, x: item.x + dx, y: item.y + dy };
  if (item.type === 'pen' || item.type === 'highlight') return { ...item, points: item.points.map(m) };
  if (item.type === 'text' || item.type === 'step') return { ...item, x: item.x + dx, y: item.y + dy };
  return item;
}

export type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se' | 'start' | 'end';

export function resizeAnnotation(item: Annotation, handle: ResizeHandle, point: Point): Annotation {
  if (item.type === 'arrow') {
    if (handle === 'start') return { ...item, from: point };
    if (handle === 'end') return { ...item, to: point };
  }
  if (item.type === 'rect' || item.type === 'ellipse' || item.type === 'redact') {
    const x1 = item.x; const y1 = item.y; const x2 = item.x + item.w; const y2 = item.y + item.h;
    let nx1 = x1, ny1 = y1, nx2 = x2, ny2 = y2;
    if (handle === 'nw' || handle === 'sw') nx1 = point.x;
    if (handle === 'ne' || handle === 'se') nx2 = point.x;
    if (handle === 'nw' || handle === 'ne') ny1 = point.y;
    if (handle === 'sw' || handle === 'se') ny2 = point.y;
    const box = rectFromPoints({ x: nx1, y: ny1 }, { x: nx2, y: ny2 });
    return { ...item, ...box };
  }
  return item;
}

export function hitTestHandle(item: Annotation, point: Point, width: number, height: number): ResizeHandle | null {
  const r = Math.max(8, Math.min(width, height) * 0.012);
  const hit = (p: Point) => distance(point, p) <= r;
  if (item.type === 'arrow') {
    if (hit(item.from)) return 'start';
    if (hit(item.to)) return 'end';
    return null;
  }
  if (item.type === 'rect' || item.type === 'ellipse' || item.type === 'redact') {
    const box = { x: item.x, y: item.y, w: item.w, h: item.h };
    const corners: Array<[ResizeHandle, Point]> = [['nw', { x: box.x, y: box.y }], ['ne', { x: box.x + box.w, y: box.y }], ['sw', { x: box.x, y: box.y + box.h }], ['se', { x: box.x + box.w, y: box.y + box.h }]];
    for (const [name, p] of corners) if (hit(p)) return name;
  }
  return null;
}

export function drawSelection(ctx: CanvasRenderingContext2D, item: Annotation, width: number, height: number) {
  const box = item.type === 'arrow' ? null : annotationBox(item, width, height);
  ctx.save();
  ctx.strokeStyle = '#2563eb';
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.5, Math.min(width, height) * 0.002);
  ctx.setLineDash([6, 4]);
  if (item.type === 'arrow') {
    ctx.beginPath(); ctx.moveTo(item.from.x, item.from.y); ctx.lineTo(item.to.x, item.to.y); ctx.stroke();
    ctx.setLineDash([]);
    for (const p of [item.from, item.to]) { ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  } else if (box) {
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.setLineDash([]);
    const handles = [
      { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
      { x: box.x, y: box.y + box.h }, { x: box.x + box.w, y: box.y + box.h },
    ];
    for (const p of handles) { ctx.fillRect(p.x - 4, p.y - 4, 8, 8); ctx.strokeRect(p.x - 4, p.y - 4, 8, 8); }
  }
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
    drawArrow(ctx, item.from, item.to, item.color, item.size, width, height, item.opacity ?? 100);
    return;
  }
  if (item.type === 'rect' || item.type === 'ellipse') {
    const lineWidth = strokeWidth(item.size, width, height);
    ctx.save();
    ctx.globalAlpha = clampOpacity(item.opacity ?? 100) / 100;
    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (item.type === 'rect') {
      const inset = lineWidth / 2;
      ctx.roundRect(item.x + inset, item.y + inset, Math.max(0, item.w - lineWidth), Math.max(0, item.h - lineWidth), Math.min(lineWidth * 2, item.w / 4, item.h / 4));
    } else {
      ctx.ellipse(item.x + item.w / 2, item.y + item.h / 2, Math.max(1, item.w / 2 - lineWidth / 2), Math.max(1, item.h / 2 - lineWidth / 2), 0, 0, Math.PI * 2);
    }
    if (item.fill) {
      const base = ctx.globalAlpha;
      ctx.globalAlpha = base * 0.25;
      ctx.fill();
      ctx.globalAlpha = base;
    }
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (item.type === 'pen' || item.type === 'highlight') {
    drawPen(ctx, item.points, item.color, item.size, width, height, item.type === 'highlight', item.opacity ?? 100);
    return;
  }
  if (item.type === 'text') {
    if (item.text.trim()) drawText(ctx, item, width, height);
    return;
  }
  if (item.type === 'step') {
    const radius = stepRadius(item.size, width, height);
    ctx.save();
    ctx.globalAlpha = clampOpacity(item.opacity ?? 100) / 100;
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

// Paints the source image with pixelated redactions baked in. This is the
// private reusable base when marks are kept as editable layers.
export function renderAnnotatedBase(ctx: CanvasRenderingContext2D, source: CanvasImageSource, items: Annotation[], width: number, height: number) {
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  ctx.restore();
  applyRedactions(ctx, source, items.filter((item): item is Extract<Annotation, { type: 'redact' }> => item.type === 'redact'), width, height);
}

// Paints the source image, pixelated redactions and all annotations into ctx.
export function renderAnnotated(ctx: CanvasRenderingContext2D, source: CanvasImageSource, items: Annotation[], width: number, height: number) {
  renderAnnotatedBase(ctx, source, items, width, height);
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

async function exportCanvasPng(source: HTMLCanvasElement, paint: (context: CanvasRenderingContext2D) => void): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('export-failed');
    paint(context);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(value => value ? resolve(value) : reject(new Error('export-failed')), 'image/png');
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function exportAnnotatedPng(source: HTMLCanvasElement, items: Annotation[]): Promise<Blob> {
  return exportCanvasPng(source, context => renderAnnotated(context, source, items, source.width, source.height));
}

// Renders the displayed/downloadable merged PNG from the stored redacted base
// and editable layer document. The merged image is never persisted.
export async function renderLayeredPng(base: Blob, layers: AnnotationLayerDocument): Promise<Blob> {
  const document = normalizeLayerDocument(layers);
  if (!document) throw new Error('invalid-layers');
  const image = await blobToCanvas(base);
  try {
    if (image.width !== document.width || image.height !== document.height) throw new Error('invalid-layers');
    return await exportAnnotatedPng(image, document.items);
  } finally {
    image.width = 0;
    image.height = 0;
  }
}

export async function exportAnnotatedBasePng(source: HTMLCanvasElement, items: Annotation[]): Promise<Blob> {
  return exportCanvasPng(source, context => renderAnnotatedBase(context, source, items, source.width, source.height));
}

export async function cropCanvasPng(source: HTMLCanvasElement, crop: Box): Promise<Blob> {
  const area = cropBoxFromPoints({ x: crop.x, y: crop.y }, { x: crop.x + crop.w, y: crop.y + crop.h }, source.width, source.height);
  if (!area || area.x !== crop.x || area.y !== crop.y || area.w !== crop.w || area.h !== crop.h) throw new Error('invalid-crop');
  const canvas = document.createElement('canvas');
  canvas.width = area.w;
  canvas.height = area.h;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('crop-failed');
    context.drawImage(source, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(value => value ? resolve(value) : reject(new Error('crop-failed')), 'image/png');
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
