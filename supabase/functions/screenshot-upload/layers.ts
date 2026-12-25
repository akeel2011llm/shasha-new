// Server-side validation for editable annotation layer documents. Layer data
// is treated as untrusted input and reduced to the exact fields the editor
// renders; unknown fields, non-finite numbers and oversized payloads are dropped.
export const MAX_LAYER_BYTES = 262_144;
export const MAX_LAYER_ITEMS = 2000;
export const MAX_LAYER_POINTS = 2000;

export type StoredAnnotation = Record<string, unknown> & { id: string; type: string };
export type LayerDocument = { version: 1; width: number; height: number; items: StoredAnnotation[] };

const TYPES = new Set(['arrow', 'rect', 'ellipse', 'pen', 'highlight', 'text', 'step']);
const COLOR = /^#[0-9a-f]{6}$/i;
const COORD_MIN = -1_000_000;
const COORD_MAX = 1_000_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function finite(value: unknown, min = COORD_MIN, max = COORD_MAX): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}
function id(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 80 ? value : null;
}
function point(value: unknown): { x: number; y: number } | null {
  if (!isRecord(value) || !finite(value.x) || !finite(value.y)) return null;
  return { x: value.x, y: value.y };
}
function opacity(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  return finite(value, 10, 100) ? value : null;
}

export function normalizeLayerDocument(value: unknown, expectedWidth?: number, expectedHeight?: number): LayerDocument | null {
  if (!isRecord(value) || value.version !== 1) return null;
  if (!integer(value.width, 1, 32_000) || !integer(value.height, 1, 32_000)) return null;
  if (expectedWidth !== undefined && value.width !== expectedWidth) return null;
  if (expectedHeight !== undefined && value.height !== expectedHeight) return null;
  if (!Array.isArray(value.items) || value.items.length > MAX_LAYER_ITEMS) return null;
  const seen = new Set<string>();
  const items: StoredAnnotation[] = [];
  for (const raw of value.items) {
    if (!isRecord(raw) || typeof raw.type !== 'string' || !TYPES.has(raw.type)) return null;
    const itemId = id(raw.id);
    if (!itemId || seen.has(itemId)) return null;
    seen.add(itemId);
    const base = { id: itemId, type: raw.type };
    if (raw.type === 'arrow') {
      const from = point(raw.from); const to = point(raw.to);
      const alpha = opacity(raw.opacity);
      if (!from || !to || typeof raw.color !== 'string' || !COLOR.test(raw.color)
        || !integer(raw.size, 1, 24) || alpha === null) return null;
      items.push({ ...base, from, to, color: raw.color, size: raw.size, ...(alpha === undefined ? {} : { opacity: alpha }) });
    } else if (raw.type === 'rect' || raw.type === 'ellipse') {
      const alpha = opacity(raw.opacity);
      if (!finite(raw.x) || !finite(raw.y) || !finite(raw.w, 0) || !finite(raw.h, 0)
        || typeof raw.color !== 'string' || !COLOR.test(raw.color) || !integer(raw.size, 1, 24) || alpha === null) return null;
      if (raw.fill !== undefined && typeof raw.fill !== 'boolean') return null;
      items.push({
        ...base, x: raw.x, y: raw.y, w: raw.w, h: raw.h, color: raw.color, size: raw.size,
        ...(raw.fill === undefined ? {} : { fill: raw.fill }), ...(alpha === undefined ? {} : { opacity: alpha }),
      });
    } else if (raw.type === 'pen' || raw.type === 'highlight') {
      const alpha = opacity(raw.opacity);
      if (!Array.isArray(raw.points) || raw.points.length < 1 || raw.points.length > MAX_LAYER_POINTS
        || typeof raw.color !== 'string' || !COLOR.test(raw.color) || !integer(raw.size, 1, 24) || alpha === null) return null;
      const points: Array<{ x: number; y: number }> = [];
      for (const candidate of raw.points) {
        const p = point(candidate);
        if (!p) return null;
        points.push(p);
      }
      items.push({ ...base, points, color: raw.color, size: raw.size, ...(alpha === undefined ? {} : { opacity: alpha }) });
    } else if (raw.type === 'text') {
      const alpha = opacity(raw.opacity);
      if (!finite(raw.x) || !finite(raw.y) || typeof raw.text !== 'string' || !raw.text.trim() || raw.text.length > 120
        || typeof raw.color !== 'string' || !COLOR.test(raw.color) || !integer(raw.size, 1, 24)
        || typeof raw.rtl !== 'boolean' || alpha === null) return null;
      items.push({ ...base, x: raw.x, y: raw.y, text: raw.text, color: raw.color, size: raw.size, rtl: raw.rtl, ...(alpha === undefined ? {} : { opacity: alpha }) });
    } else if (raw.type === 'step') {
      const alpha = opacity(raw.opacity);
      if (!finite(raw.x) || !finite(raw.y) || !integer(raw.number, 1, 100_000)
        || typeof raw.color !== 'string' || !COLOR.test(raw.color) || !integer(raw.size, 1, 24) || alpha === null) return null;
      items.push({ ...base, x: raw.x, y: raw.y, number: raw.number, color: raw.color, size: raw.size, ...(alpha === undefined ? {} : { opacity: alpha }) });
    } else {
      return null;
    }
  }
  return { version: 1, width: value.width, height: value.height, items };
}

export function validateLayerDocument(value: unknown, expectedWidth?: number, expectedHeight?: number): value is LayerDocument {
  return normalizeLayerDocument(value, expectedWidth, expectedHeight) !== null;
}

export function parseLayerDocumentText(text: unknown): LayerDocument | null {
  if (typeof text !== 'string') return null;
  if (new TextEncoder().encode(text).byteLength > MAX_LAYER_BYTES) return null;
  try {
    return normalizeLayerDocument(JSON.parse(text));
  } catch {
    return null;
  }
}
