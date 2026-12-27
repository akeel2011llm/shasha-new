export type ViewPoint = { x: number; y: number };
export type ViewSize = { width: number; height: number };
export type EditorViewport = ViewPoint & { scale: number };
export const MIN_EDITOR_SCALE = 0.001;
export const MAX_EDITOR_SCALE = 8;

export function editorScale(value: number): number {
  return Number.isFinite(value) ? Math.min(MAX_EDITOR_SCALE, Math.max(MIN_EDITOR_SCALE, value)) : 1;
}

export function fitEditorViewport(image: ViewSize, stage: ViewSize): EditorViewport {
  const scale = editorScale(Math.min(1, Math.max(1, stage.width - 24) / image.width, Math.max(1, stage.height - 24) / image.height));
  return { scale, x: (stage.width - image.width * scale) / 2, y: (stage.height - image.height * scale) / 2 };
}

// Keep the image point under the supplied stage-relative anchor stationary.
export function zoomEditorViewport(view: EditorViewport, value: number, anchor: ViewPoint): EditorViewport {
  const scale = editorScale(value), ratio = scale / view.scale;
  return { scale, x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio };
}

export function pinchEditorViewport(view: EditorViewport, start: [ViewPoint, ViewPoint], next: [ViewPoint, ViewPoint]): EditorViewport {
  const midpoint = (pair: [ViewPoint, ViewPoint]) => ({ x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 });
  const span = (pair: [ViewPoint, ViewPoint]) => Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y);
  const before = midpoint(start), after = midpoint(next);
  const zoomed = zoomEditorViewport(view, view.scale * span(next) / Math.max(1, span(start)), before);
  return { ...zoomed, x: zoomed.x + after.x - before.x, y: zoomed.y + after.y - before.y };
}
