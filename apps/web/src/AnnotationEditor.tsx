import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CopyKey, Translator } from './i18n';
import {
  adjustCrop, annotateTools, annotationColors, blobToCanvas, buildLayerDocument, clampAnnotationSize, clampOpacity, clampPoint, commitAnnotation, cropAnnotations, cropBoxFromPoints, cropCanvasPng, DEFAULT_ANNOTATION_OPACITY, DEFAULT_ANNOTATION_SIZE,
  detectRtl, distance, drawAnnotation, drawCropGuide, drawSelection, emptyAnnotationState, exportAnnotatedBasePng, exportAnnotatedPng, hitTestAnnotation, hitTestCrop, hitTestHandle,
  layerDocumentBytes, MAX_ANNOTATION_SIZE, MAX_LAYER_BYTES, MIN_ANNOTATION_SIZE, moveAnnotation, nextStepNumber, normalizeLayerDocument, readableInk, rectFromPoints, redoAnnotation,
  renderAnnotated, resizeAnnotation, undoAnnotation,
  type AnnotateTool, type Annotation, type AnnotationLayerDocument, type AnnotationState, type Box, type CropHandle, type Point, type SizeChoice,
} from './annotate';
import { SCREENSHOT_MAX_BYTES } from './library';
import { Dialog, Notice } from './ui';
import { extractTextFromCanvas } from './ocr';
import { useEditorViewport } from './useEditorViewport';

const toolLabels: Record<AnnotateTool, CopyKey> = {
  select: 'toolSelect', crop: 'toolCrop', arrow: 'toolArrow', rect: 'toolRect', ellipse: 'toolEllipse', pen: 'toolPen',
  highlight: 'toolHighlight', text: 'toolText', step: 'toolStep', redact: 'toolRedact',
};
const toolGlyphs: Record<AnnotateTool, string> = {
  select: '▢', crop: '⊞', arrow: '↗', rect: '▭', ellipse: '◯', pen: '✎', highlight: '🖍', text: 'T', step: '1', redact: '▦',
};
const colorLabels: Record<string, CopyKey> = {
  red: 'colorRed', blue: 'colorBlue', green: 'colorGreen', amber: 'colorAmber', ink: 'colorInk', white: 'colorWhite',
};

type Drag = {
  pointerId: number;
  start: Point;
  tool: AnnotateTool;
  points: Point[];
  mode?: 'draw' | 'move' | 'resize' | 'place' | 'crop-adjust';
  itemId?: string;
  handle?: import('./annotate').ResizeHandle;
  origin?: Annotation;
  cropOrigin?: Box;
  cropHandle?: CropHandle;
};
const DRAG_TOOLS: AnnotateTool[] = ['crop', 'arrow', 'rect', 'ellipse', 'redact', 'pen', 'highlight'];

export type AnnotationResult = {
  blob: Blob;
  width: number;
  height: number;
  // Present when editable layers should be stored beside the flattened PNG.
  // `base` already has redactions baked in; `layers` never contains redactions.
  base?: Blob;
  layers?: AnnotationLayerDocument;
};

function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== 'string') return false;
  return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT' || element.isContentEditable;
}

export function AnnotationEditor({ open, source, initialLayers, initialTool = 'arrow', applyLabel, applyHint, onCancel, onApply, t }: {
  open: boolean;
  source: Blob | null;
  initialLayers?: AnnotationLayerDocument | null;
  initialTool?: AnnotateTool;
  applyLabel: CopyKey;
  applyHint: CopyKey;
  onCancel: () => void;
  onApply: (result: AnnotationResult) => void | Promise<void>;
  t: Translator;
}) {
  const [image, setImage] = useState<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const layeredRef = useRef(false);
  const spaceHeldRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panMode, setPanMode] = useState(false);
  const [state, setState] = useState<AnnotationState>(emptyAnnotationState);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [crop, setCrop] = useState<Box | null>(null);
  const [cropDraft, setCropDraft] = useState<Box | null>(null);
  const [tool, setTool] = useState<AnnotateTool>('arrow');
  const [color, setColor] = useState<string>(annotationColors[0].value);
  const [size, setSize] = useState<SizeChoice>(DEFAULT_ANNOTATION_SIZE);
  const [fillShape, setFillShape] = useState(false);
  const [keepLayers, setKeepLayers] = useState(true);
  const [opacity, setOpacity] = useState<number>(DEFAULT_ANNOTATION_OPACITY);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<CopyKey | null>(null);
  const [applying, setApplying] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrText, setOcrText] = useState('');
  const [ocrStatus, setOcrStatus] = useState('');
  const textInput = useRef<HTMLInputElement>(null);
  const optionsRef = useRef<HTMLDetailsElement>(null);
  const view = useEditorViewport({
    open, image, stageRef, canvasRef, disabled: applying || ocrBusy,
    canPan: () => panMode || spaceHeldRef.current,
    cancelDrawing,
  });
  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const update = () => {
      const height = viewport?.height ?? window.innerHeight;
      document.documentElement.style.setProperty('--editor-height', `${height}px`);
      document.documentElement.style.setProperty('--editor-top', `${viewport?.offsetTop ?? 0}px`);
      document.documentElement.toggleAttribute('data-editor-compact', height < 500);
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.documentElement.style.removeProperty('--editor-height');
      document.documentElement.style.removeProperty('--editor-top');
      document.documentElement.removeAttribute('data-editor-compact');
    };
  }, [open]);

  // Load the source image whenever the editor opens with a new image. When
  // editable layers are supplied, `source` is the private redacted base PNG
  // and the layer marks are restored over it.
  useEffect(() => {
    let cancelled = false;
    const restored = initialLayers ? normalizeLayerDocument(initialLayers) : null;
    layeredRef.current = !!restored;
    setState(restored ? { items: restored.items, past: [], future: [] } : emptyAnnotationState());
    setDraft(null);
    setCrop(null);
    setCropDraft(null);
    setTool(initialTool);
    setError(null);
    setApplying(false);
    setOcrBusy(false);
    setOcrText('');
    setOcrStatus('');
    setFillShape(false);
    setKeepLayers(true);
    setOpacity(DEFAULT_ANNOTATION_OPACITY);
    setSelectedId(null);
    setPanMode(false);
    spaceHeldRef.current = false;
    setSpaceHeld(false);
    dragRef.current = null;
    if (!open || !source) {
      if (imageRef.current) { imageRef.current.width = 0; imageRef.current.height = 0; }
      imageRef.current = null;
      setImage(null);
      return;
    }
    setImage(null);
    void blobToCanvas(source).then(canvas => {
      if (cancelled) { canvas.width = 0; canvas.height = 0; return; }
      if (restored && (restored.width !== canvas.width || restored.height !== canvas.height)) {
        // A mismatched layer document can never be applied to this saved image.
        // Refuse to edit instead of silently treating the private base as flat,
        // which could drop the saved editable marks.
        layeredRef.current = false;
        setState(emptyAnnotationState());
        canvas.width = 0;
        canvas.height = 0;
        setError('imageInvalid');
        return;
      }
      if (imageRef.current) { imageRef.current.width = 0; imageRef.current.height = 0; }
      imageRef.current = canvas;
      setImage(canvas);
    }).catch(() => {
      if (!cancelled) setError('imageInvalid');
    });
    return () => {
      cancelled = true;
    };
  }, [open, source, initialLayers, initialTool]);

  useEffect(() => () => {
    if (imageRef.current) { imageRef.current.width = 0; imageRef.current.height = 0; }
  }, []);

  // Repaint the visible canvas from the source, committed marks and draft.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !image || !canvas) return;
    if (canvas.width !== image.width) canvas.width = image.width;
    if (canvas.height !== image.height) canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    renderAnnotated(context, image, state.items, image.width, image.height);
    if (draft) drawAnnotation(context, draft, image.width, image.height, draft.type === 'redact');
    // Selection bounds and handles belong to the Select tool only. Drawing
    // tools never paint selection chrome over the screenshot.
    const selected = tool === 'select' && selectedId ? state.items.find(item => item.id === selectedId) : null;
    if (selected) drawSelection(context, selected, image.width, image.height);
    if (cropDraft || crop) drawCropGuide(context, cropDraft ?? crop!, image.width, image.height, tool === 'crop' && !cropDraft, view.getScale());
  }, [open, image, state.items, draft, selectedId, tool, crop, cropDraft]);

  const undo = useCallback(() => { setState(undoAnnotation); setSelectedId(null); setError(null); }, []);
  const redo = useCallback(() => { setState(redoAnnotation); setSelectedId(null); setError(null); }, []);

  function patchSelected(patch: { color?: string; size?: number; fill?: boolean; opacity?: number }) {
    if (!selectedId) return;
    setState(current => {
      const idx = current.items.findIndex(item => item.id === selectedId);
      if (idx === -1) return current;
      const item = current.items[idx];
      if (item.type === 'redact') return current;
      const nextItem = { ...(item as Record<string, unknown>), ...(patch as Record<string, unknown>) } as unknown as Annotation;
      // don't create history for no-op
      if (JSON.stringify(item) === JSON.stringify(nextItem)) return current;
      const past = [...current.past, current.items];
      if (past.length > 50) past.shift();
      const items = current.items.slice();
      items[idx] = nextItem;
      return { items, past, future: [] };
    });
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); return; }
      if ((event.ctrlKey || event.metaKey) && (key === 'y' || (key === 'z' && event.shiftKey))) { event.preventDefault(); redo(); return; }
      if ((key === 'delete' || key === 'backspace') && selectedId) {
        event.preventDefault();
        setState(current => {
          if (!current.items.some(item => item.id === selectedId)) return current;
          const past = [...current.past, current.items];
          if (past.length > 50) past.shift();
          return { items: current.items.filter(item => item.id !== selectedId), past, future: [] };
        });
        setSelectedId(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, redo, undo, selectedId]);

  // Hold Space and drag anywhere on the screenshot to pan the zoomed view.
  // Space is only intercepted while the editor is open and never inside form
  // fields or editable content.
  useEffect(() => {
    if (!open) return;
    const isSpace = (event: KeyboardEvent) => event.code === 'Space' || event.key === ' ';
    const down = (event: KeyboardEvent) => {
      if (!isSpace(event) || event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) return;
      event.preventDefault();
      if (spaceHeldRef.current) return;
      spaceHeldRef.current = true;
      setSpaceHeld(true);
    };
    const up = (event: KeyboardEvent) => {
      if (!isSpace(event) || isEditableTarget(event.target)) return;
      event.preventDefault();
      if (!spaceHeldRef.current) return;
      spaceHeldRef.current = false;
      setSpaceHeld(false);
    };
    const blur = () => {
      if (spaceHeldRef.current) {
        spaceHeldRef.current = false;
        setSpaceHeld(false);
      }
    };
    document.addEventListener('keydown', down);
    document.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('keydown', down);
      document.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [open]);

  function pointFromEvent(event: ReactPointerEvent<HTMLCanvasElement>): Point {
    const canvas = canvasRef.current!;
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * (canvas.width / Math.max(1, bounds.width));
    const y = (event.clientY - bounds.top) * (canvas.height / Math.max(1, bounds.height));
    return clampPoint({ x, y }, canvas.width - (tool === 'crop' ? 0 : 1), canvas.height - (tool === 'crop' ? 0 : 1));
  }

  function draftFor(drag: Drag, current: Point): Annotation | null {
    const id = 'draft';
    if (drag.tool === 'arrow') {
      return { id, type: 'arrow', from: drag.start, to: current, color, size, opacity };
    }
    if (drag.tool === 'rect' || drag.tool === 'ellipse') {
      const box = rectFromPoints(drag.start, current);
      return { id, type: drag.tool, ...box, color, size, fill: fillShape, opacity };
    }
    if (drag.tool === 'redact') {
      const box = rectFromPoints(drag.start, current);
      return { id, type: 'redact', ...box };
    }
    return { id, type: drag.tool === 'highlight' ? 'highlight' : 'pen', points: [...drag.points], color, size, opacity };
  }

  function onPointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!image || applying || ocrBusy || event.button !== 0 || spaceHeldRef.current) return;
    event.preventDefault();
    setError(null);
    const point = pointFromEvent(event);
    if (tool === 'select') {
      const selected = selectedId ? state.items.find(item => item.id === selectedId) : null;
      if (selected) {
        const handle = hitTestHandle(selected, point, image.width, image.height);
        if (handle) {
          const drag: Drag = { pointerId: event.pointerId, start: point, tool, points: [point], mode: 'resize', itemId: selected.id, origin: selected, handle };
          dragRef.current = drag;
          event.currentTarget.setPointerCapture(event.pointerId);
          return;
        }
      }
      const hit = [...state.items].reverse().find(item => hitTestAnnotation(item, point, image.width, image.height));
      if (!hit) { setSelectedId(null); return; }
      setSelectedId(hit.id);
      if ('color' in hit) setColor(hit.color);
      if ('size' in hit) setSize(hit.size);
      setOpacity('opacity' in hit ? hit.opacity ?? DEFAULT_ANNOTATION_OPACITY : DEFAULT_ANNOTATION_OPACITY);
      if (hit.type === 'rect' || hit.type === 'ellipse') setFillShape(!!hit.fill);
      const handle = hitTestHandle(hit, point, image.width, image.height);
      const drag: Drag = { pointerId: event.pointerId, start: point, tool, points: [point], mode: handle ? 'resize' : 'move', itemId: hit.id, origin: hit, handle: handle ?? undefined };
      dragRef.current = drag;
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (tool === 'crop') {
      const handle = crop ? hitTestCrop(point, crop, Math.max(8, 12 / view.getScale())) : null;
      dragRef.current = {
        pointerId: event.pointerId, start: point, tool, points: [point],
        mode: handle ? 'crop-adjust' : 'draw', cropOrigin: crop ?? undefined, cropHandle: handle ?? undefined,
      };
      setCropDraft(null);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (tool === 'text' || tool === 'step') {
      // A second finger may be starting a gesture. Do not place text/markers
      // on touch-down; place only on an uninterrupted one-finger release.
      if (event.pointerType === 'touch') {
        dragRef.current = { pointerId: event.pointerId, start: point, tool, points: [], mode: 'place' };
        event.currentTarget.setPointerCapture(event.pointerId);
      } else placeAt(point, tool);
      return;
    }
    if (!DRAG_TOOLS.includes(tool)) return;
    const drag: Drag = { pointerId: event.pointerId, start: point, tool, points: [point], mode: 'draw' };
    dragRef.current = drag;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraft(draftFor(drag, point));
  }

  function placeAt(point: Point, placement: 'text' | 'step') {
    if (placement === 'text') {
      const label = text.trim();
      if (!label) {
        setError('textRequired');
        textInput.current?.focus();
        return;
      }
      const id = crypto.randomUUID();
      setState(current => commitAnnotation(current, { id, type: 'text', x: point.x, y: point.y, text: label, color, size, rtl: detectRtl(label), opacity }));
      setSelectedId(null);
      setText('');
      return;
    }
    if (placement === 'step') {
      const id = crypto.randomUUID();
      setState(current => commitAnnotation(current, { id, type: 'step', x: point.x, y: point.y, number: nextStepNumber(current.items), color, size, opacity }));
      setSelectedId(null);
      return;
    }
  }

  function onPointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !image) return;
    if (drag.mode === 'place') return;
    const point = pointFromEvent(event);
    if (drag.mode === 'move' && drag.itemId && drag.origin) {
      const dx = point.x - drag.start.x;
      const dy = point.y - drag.start.y;
      setState(current => ({ ...current, items: current.items.map(item => item.id === drag.itemId ? moveAnnotation(drag.origin as Annotation, dx, dy) : item) }));
      return;
    }
    if (drag.mode === 'resize' && drag.itemId && drag.origin && drag.handle) {
      setState(current => ({ ...current, items: current.items.map(item => item.id === drag.itemId ? resizeAnnotation(drag.origin as Annotation, drag.handle!, point) : item) }));
      return;
    }
    if (drag.mode === 'crop-adjust' && drag.cropOrigin && drag.cropHandle) {
      setCrop(adjustCrop(drag.cropOrigin, drag.cropHandle, point.x - drag.start.x, point.y - drag.start.y, image.width, image.height));
      return;
    }
    if (drag.tool === 'crop') {
      setCropDraft(cropBoxFromPoints(drag.start, point, image.width, image.height));
      return;
    }
    if (drag.tool === 'pen' || drag.tool === 'highlight') {
      const last = drag.points[drag.points.length - 1];
      if (distance(last, point) < Math.max(2, Math.min(image.width, image.height) * 0.0015)) return;
      if (drag.points.length > 2000) return;
      drag.points.push(point);
    }
    setDraft(draftFor(drag, point));
  }

  function finishDrag(event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.mode === 'place') {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      if (!cancelled && (drag.tool === 'text' || drag.tool === 'step')) placeAt(pointFromEvent(event), drag.tool);
      return;
    }
    if (drag.mode === 'move' || drag.mode === 'resize') {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      if (cancelled && drag.origin && drag.itemId) {
        const origin = drag.origin;
        setState(current => ({ ...current, items: current.items.map(item => item.id === drag.itemId ? origin : item) }));
      } else if (drag.origin && drag.itemId) {
        // commit the move/resize as one history step
        setState(current => {
          const moved = current.items.find(item => item.id === drag.itemId);
          if (!moved) return current;
          const before = current.items.map(item => item.id === drag.itemId ? (drag.origin as Annotation) : item);
          const past = [...current.past, before];
          if (past.length > 50) past.shift();
          return { items: current.items, past, future: [] };
        });
      }
      return;
    }
    const endPoint = pointFromEvent(event);
    if (drag.mode === 'crop-adjust') {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      if (cancelled) setCrop(drag.cropOrigin ?? null);
      else if (image && drag.cropOrigin && drag.cropHandle) {
        setCrop(adjustCrop(drag.cropOrigin, drag.cropHandle, endPoint.x - drag.start.x, endPoint.y - drag.start.y, image.width, image.height));
      }
      return;
    }
    if (drag.tool === 'crop') {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      setCropDraft(null);
      if (!cancelled && image) {
        const area = cropBoxFromPoints(drag.start, endPoint, image.width, image.height);
        if (area) setCrop(area);
        else setError('cropTooSmall');
      }
      return;
    }
    if ((drag.tool === 'pen' || drag.tool === 'highlight') && distance(drag.points[drag.points.length - 1], endPoint) >= 0.5) {
      drag.points.push(endPoint);
    }
    const annotation = draftFor(drag, endPoint);
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDraft(null);
    if (cancelled || !annotation || !image) return;
    const minSpan = Math.max(3, Math.min(image.width, image.height) * 0.005);
    let valid = true;
    if (annotation.type === 'arrow') valid = distance(annotation.from, annotation.to) >= minSpan;
    else if (annotation.type === 'rect' || annotation.type === 'ellipse' || annotation.type === 'redact') {
      valid = annotation.w >= minSpan && annotation.h >= minSpan;
    } else if (annotation.type === 'pen' || annotation.type === 'highlight') valid = annotation.points.length >= 1;
    if (valid) {
      const id = crypto.randomUUID();
      setState(current => commitAnnotation(current, { ...annotation, id } as Annotation));
      // Only the Select tool shows selection bounds and handles.
      setSelectedId(null);
    }
  }

  function cancelDrawing() {
    const drag = dragRef.current;
    if (drag?.origin && drag.itemId) {
      const origin = drag.origin;
      setState(current => ({ ...current, items: current.items.map(item => item.id === drag.itemId ? origin : item) }));
    }
    if (drag?.mode === 'crop-adjust') setCrop(drag.cropOrigin ?? null);
    dragRef.current = null;
    setDraft(null);
    setCropDraft(null);
  }

  const hint = error ? t(error) : null;
  const canApply = !!image && !applying && !ocrBusy && (tool !== 'crop' || !!crop);
  const toolbarBusy = applying || ocrBusy;

  function changeCropField(field: keyof Box, value: number) {
    if (!image || !Number.isFinite(value)) return;
    setCrop(previous => {
      const current = previous ?? { x: 0, y: 0, w: image.width, h: image.height };
      const n = Math.round(value);
      if (field === 'x') {
        const x = Math.max(0, Math.min(image.width - 8, n));
        return { ...current, x, w: Math.min(current.w, image.width - x) };
      }
      if (field === 'y') {
        const y = Math.max(0, Math.min(image.height - 8, n));
        return { ...current, y, h: Math.min(current.h, image.height - y) };
      }
      return { ...current, [field]: Math.max(8, Math.min((field === 'w' ? image.width - current.x : image.height - current.y), n)) };
    });
  }

  async function apply() {
    if (!image || applying) return;
    setApplying(true);
    setError(null);
    try {
      if (crop) {
        // First bake redactions into the source at its original resolution.
        // The crop is then taken from those safe pixels, never the unredacted
        // image. Render kept layers at the new dimensions so the flattened
        // image matches what reopening the editable layers will display.
        const fullBase = await exportAnnotatedBasePng(image, state.items);
        const baseCanvas = await blobToCanvas(fullBase);
        let croppedBase: Blob;
        try { croppedBase = await cropCanvasPng(baseCanvas, crop); }
        finally { baseCanvas.width = 0; baseCanvas.height = 0; }
        const kept = cropAnnotations(state.items, crop, image.width, image.height);
        if (keepLayers && (layeredRef.current || kept.length)) {
          const layers = buildLayerDocument(kept, crop.w, crop.h);
          if (!layers || layerDocumentBytes(layers) > MAX_LAYER_BYTES) { setError('layersTooLarge'); return; }
          const croppedCanvas = await blobToCanvas(croppedBase);
          let blob: Blob;
          try { blob = await exportAnnotatedPng(croppedCanvas, kept); }
          finally { croppedCanvas.width = 0; croppedCanvas.height = 0; }
          if (blob.size > SCREENSHOT_MAX_BYTES || croppedBase.size > SCREENSHOT_MAX_BYTES) {
            setError('annotatedTooLarge'); return;
          }
          await onApply({ blob, width: crop.w, height: crop.h, base: croppedBase, layers });
        } else {
          const croppedCanvas = await blobToCanvas(croppedBase);
          let blob: Blob;
          try { blob = kept.length ? await exportAnnotatedPng(croppedCanvas, kept) : croppedBase; }
          finally { croppedCanvas.width = 0; croppedCanvas.height = 0; }
          if (blob.size > SCREENSHOT_MAX_BYTES) { setError('annotatedTooLarge'); return; }
          await onApply({ blob, width: crop.w, height: crop.h });
        }
        return;
      }
      const blob = await exportAnnotatedPng(image, state.items);
      if (blob.size > SCREENSHOT_MAX_BYTES) {
        setError('annotatedTooLarge');
        return;
      }
      // Keep editable layers beside the flattened PNG whenever the image is
      // already layered or has drawable marks. Redactions are baked into the
      // private base PNG and never stored as editable layer marks.
      const hasDrawableMarks = state.items.some(item => item.type !== 'redact');
      if (keepLayers && (layeredRef.current || hasDrawableMarks)) {
        const layers = buildLayerDocument(state.items, image.width, image.height);
        if (!layers) {
          setError('annotateExportError');
          return;
        }
        if (layerDocumentBytes(layers) > MAX_LAYER_BYTES) {
          setError('layersTooLarge');
          return;
        }
        const base = await exportAnnotatedBasePng(image, state.items);
        if (base.size > SCREENSHOT_MAX_BYTES) {
          setError('annotatedTooLarge');
          return;
        }
        await onApply({ blob, width: image.width, height: image.height, base, layers });
        return;
      }
      await onApply({ blob, width: image.width, height: image.height });
    } catch {
      setError('annotateExportError');
    } finally {
      setApplying(false);
    }
  }

  async function runOcr() {
    if (!image || ocrBusy) return;
    setOcrBusy(true);
    setError(null);
    setOcrStatus(t('ocrStarting'));
    try {
      const selected = selectedId ? state.items.find(item => item.id === selectedId) : null;
      let area = null as null | { x: number; y: number; w: number; h: number };
      if (selected) {
        if (selected.type === 'rect' || selected.type === 'ellipse' || selected.type === 'redact') {
          area = { x: selected.x, y: selected.y, w: selected.w, h: selected.h };
        } else if (selected.type === 'arrow') {
          const x = Math.min(selected.from.x, selected.to.x); const y = Math.min(selected.from.y, selected.to.y);
          area = { x, y, w: Math.max(1, Math.abs(selected.to.x - selected.from.x)), h: Math.max(1, Math.abs(selected.to.y - selected.from.y)) };
        } else if (selected.type === 'step') {
          const r = Math.max(20, selected.size * 4);
          area = { x: selected.x - r, y: selected.y - r, w: r * 2, h: r * 2 };
        }
      }
      const result = await extractTextFromCanvas(image, area, progress => {
        setOcrStatus(`${progress.status} ${Math.round(progress.progress * 100)}%`);
      });
      setOcrText(result.text);
      setOcrStatus(result.text ? t('ocrDone') : t('ocrEmpty'));
    } catch {
      setError('ocrError');
      setOcrStatus('');
    } finally {
      setOcrBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={() => { if (!applying) onCancel(); }} labelledBy="annotate-title" className="annotator-dialog" variant="fullscreen">
      <div className="annotator">
        <header className="annotator-head">
          <div>
            <span className="eyebrow">{t('screenshots')}</span>
            <h2 id="annotate-title">{t('annotateTitle')}</h2>
          </div>
          <div className="annotator-head-actions">
          <details className="annotator-help">
            <summary>{t('editorHelp')}</summary>
            <div><p>{t('annotateHint')}</p><p>{t('gestureHint')}</p><p>{t('panHint')}</p></div>
          </details>
          <button type="button" className="icon-button" onClick={onCancel} disabled={applying} aria-label={t('close')} data-autofocus>
            <svg className="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
          </div>
        </header>

        <div className="annotator-toolbar">
          <div className="annotator-group annotator-toolstrip" role="group" aria-label={t('toolGroup')}>
            {annotateTools.map(item => (
              <button
                key={item}
                type="button"
                className={`tool-button ${tool === item ? 'active' : ''}`}
                aria-pressed={tool === item}
                onClick={() => {
                  setTool(item); setPanMode(false); setSelectedId(null); setError(null);
                  if (item === 'text' && optionsRef.current) optionsRef.current.open = true;
                }}
                disabled={toolbarBusy}
                title={t(toolLabels[item])}
              >
                <span className="tool-glyph" aria-hidden="true">{toolGlyphs[item]}</span>
                <span>{t(toolLabels[item])}</span>
              </button>
            ))}
          </div>

          <details className="annotator-options" ref={optionsRef}>
          <summary>{t('toolOptions')}</summary>
          <div className="annotator-options-body">
          <div className="annotator-row">
            {tool === 'crop' && image && image.width >= 8 && image.height >= 8 && (
              <div className="crop-controls" role="group" aria-label={t('cropArea')}>
                <span className="field-hint">{t('cropHint')}</span>
                {(['x', 'y', 'w', 'h'] as const).map(field => (
                  <label key={field} className="crop-field">
                    <span>{t(field === 'x' ? 'cropX' : field === 'y' ? 'cropY' : field === 'w' ? 'cropWidth' : 'cropHeight')}</span>
                    <input type="number" min={field === 'x' || field === 'y' ? 0 : 8}
                      max={field === 'x' ? image.width - 8 : field === 'y' ? image.height - 8 : field === 'w' ? image.width - (crop?.x ?? 0) : image.height - (crop?.y ?? 0)}
                      value={(crop ?? { x: 0, y: 0, w: image.width, h: image.height })[field]}
                      onChange={event => changeCropField(field, Number(event.target.value))}
                      disabled={toolbarBusy} />
                  </label>
                ))}
                <button type="button" className="button ghost small" onClick={() => setCrop(null)} disabled={!crop || toolbarBusy}>{t('resetCrop')}</button>
              </div>
            )}
            {tool === 'text' && (
              <div className="annotator-field">
                <label htmlFor="annotate-text">{t('textLabel')}</label>
                <input
                  ref={textInput}
                  id="annotate-text"
                  type="text"
                  dir="auto"
                  maxLength={120}
                  placeholder={t('textLabelPlaceholder')}
                  value={text}
                  onChange={event => { setText(event.target.value); if (error === 'textRequired') setError(null); }}
                  disabled={toolbarBusy}
                />
              </div>
            )}

            {tool !== 'redact' && tool !== 'crop' && (
              <>
                <div className="annotator-group" role="group" aria-label={t('colorGroup')}>
                  {annotationColors.map(option => (
                    <button
                      key={option.key}
                      type="button"
                      className={`swatch-button ${color === option.value ? 'active' : ''}`}
                      style={{ background: option.value }}
                      aria-label={t(colorLabels[option.key])}
                      aria-pressed={color === option.value}
                      title={t(colorLabels[option.key])}
                      onClick={() => { setColor(option.value); patchSelected({ color: option.value }); }}
                      disabled={toolbarBusy}
                    >
                      <span aria-hidden="true" style={{ color: readableInk(option.value) }}>✓</span>
                    </button>
                  ))}
                </div>
                <div className="annotator-group size-points" role="group" aria-label={t('strokeSize')}>
                  <span className="size-label">{t('strokeSize')}</span>
                  <button type="button" className="size-step" onClick={() => { const next = clampAnnotationSize(Number(size) - 1); setSize(next); patchSelected({ size: next }); }} disabled={toolbarBusy || Number(size) <= MIN_ANNOTATION_SIZE} aria-label={t('sizeDecrease')}>−</button>
                  <input
                    className="size-number"
                    type="number"
                    min={MIN_ANNOTATION_SIZE}
                    max={MAX_ANNOTATION_SIZE}
                    value={size}
                    onChange={event => { const next = clampAnnotationSize(Number(event.target.value)); setSize(next); patchSelected({ size: next }); }}
                    disabled={toolbarBusy}
                    aria-label={t('strokeSizePoints')}
                  />
                  <span className="size-unit" aria-hidden="true">pt</span>
                  <button type="button" className="size-step" onClick={() => { const next = clampAnnotationSize(Number(size) + 1); setSize(next); patchSelected({ size: next }); }} disabled={toolbarBusy || Number(size) >= MAX_ANNOTATION_SIZE} aria-label={t('sizeIncrease')}>+</button>
                </div>
                {(tool === 'rect' || tool === 'ellipse' || ((selectedId && (() => { const it = state.items.find(i=>i.id===selectedId); return it?.type === 'rect' || it?.type === 'ellipse'; })()))) && (
                  <div className="annotator-group" role="group" aria-label={t('shapeFill')}>
                    <button type="button" className={`size-button ${!fillShape ? 'active' : ''}`} aria-pressed={!fillShape} onClick={() => { setFillShape(false); patchSelected({ fill: false }); }} disabled={toolbarBusy}>{t('shapeOutline')}</button>
                    <button type="button" className={`size-button ${fillShape ? 'active' : ''}`} aria-pressed={fillShape} onClick={() => { setFillShape(true); patchSelected({ fill: true }); }} disabled={toolbarBusy}>{t('shapeFilled')}</button>
                  </div>
                )}
                <div className="annotator-group size-points" role="group" aria-label={t('opacity')}>
                  <span className="size-label">{t('opacity')}</span>
                  <input
                    className="opacity-range"
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={opacity}
                    onChange={event => { const next = clampOpacity(Number(event.target.value)); setOpacity(next); patchSelected({ opacity: next }); }}
                    disabled={toolbarBusy}
                    aria-label={t('opacity')}
                  />
                  <span className="size-unit">{opacity}%</span>
                </div>
              </>
            )}
          </div>

          <div className="annotator-history">
            <button
              type="button"
              className="button ghost small"
              onClick={() => { if (!selectedId) return; setState(current => { const past = [...current.past, current.items]; if (past.length > 50) past.shift(); return { items: current.items.filter(item => item.id !== selectedId), past, future: [] }; }); setSelectedId(null); }}
              disabled={!selectedId || toolbarBusy}
            >
              {t('deleteSelected')}
            </button>
            <button
              type="button"
              className="button ghost small"
              onClick={() => { dragRef.current = null; setDraft(null); setSelectedId(null); setState(emptyAnnotationState()); setError(null); }}
              disabled={!state.items.length || toolbarBusy}
            >
              {t('clearAnnotations')}
            </button>
            <button type="button" className="button ghost small" onClick={() => void runOcr()} disabled={!image || toolbarBusy}>{ocrBusy ? t('ocrWorking') : t('extractText')}</button>
          </div>
          </div>
          </details>
        </div>

        {hint && <Notice kind="error">{hint}</Notice>}
        {crop && <p className="field-hint" role="status">{t('cropSelected', { width: crop.w, height: crop.h })}</p>}
        {ocrStatus && <p className="field-hint" role="status">{ocrStatus}</p>}
        {ocrText ? (
          <div className="ocr-result">
            <div className="ocr-result-head">
              <strong>{t('ocrResult')}</strong>
              <button type="button" className="button ghost small" onClick={() => { void navigator.clipboard?.writeText(ocrText); }}>{t('copyText')}</button>
            </div>
            <textarea className="ocr-text" value={ocrText} readOnly rows={4} dir="auto" />
          </div>
        ) : null}

        <div className="annotator-zoom" role="group" aria-label={t('zoom')}>
          <button type="button" className="button ghost small" onClick={undo} disabled={!state.past.length || toolbarBusy}>{t('undo')}</button>
          <button type="button" className="button ghost small" onClick={redo} disabled={!state.future.length || toolbarBusy}>{t('redo')}</button>
          <span className="annotator-zoom-divider" aria-hidden="true" />
          <button type="button" className="button ghost small" onClick={() => view.zoomBy(1 / 1.25)} disabled={!image} aria-label={t('zoomOut')}>−</button>
          <button type="button" className="button ghost small zoom-readout" ref={view.zoomLabelRef} onClick={() => view.zoomTo(1)} disabled={!image} title={t('zoomReset')}>100%</button>
          <button type="button" className="button ghost small" onClick={() => view.zoomBy(1.25)} disabled={!image} aria-label={t('zoomIn')}>+</button>
          <button type="button" className="button ghost small" onClick={view.fitImage} disabled={!image}>{t('zoomFit')}</button>
          <button type="button" className="button ghost small" onClick={() => setPanMode(value => !value)} aria-pressed={panMode} disabled={!image}>{t('panImage')}</button>
        </div>

        <div
          ref={stageRef}
          className={`annotator-stage${spaceHeld || panMode ? ' is-space-held' : ''}${view.panning ? ' is-panning' : ''}`}
          tabIndex={0}
          aria-label={t('imageViewport')}
          onKeyDown={event => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const moves: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
            if (moves[event.key]) { event.preventDefault(); view.panBy(...moves[event.key]); }
            else if (event.key === '+' || event.key === '=') { event.preventDefault(); view.zoomBy(1.25); }
            else if (event.key === '-') { event.preventDefault(); view.zoomBy(1 / 1.25); }
            else if (event.key === '0') { event.preventDefault(); view.fitImage(); }
          }}
          {...view.handlers}
        >
          {image ? (
            <div className="annotator-canvas-wrap">
              <canvas
                ref={canvasRef}
                className={`annotator-canvas tool-${tool}`}
                role="img"
                aria-label={t('annotateTitle')}
                style={{ width: image.width, height: image.height }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={event => finishDrag(event, false)}
                onPointerCancel={event => finishDrag(event, true)}
              />
            </div>
          ) : !error ? (
            <div className="annotator-loading" role="status"><span className="spinner" aria-hidden="true" />{t('loading')}</div>
          ) : null}
        </div>

        <footer className="annotator-foot">
          <details className="annotator-save-settings">
          <summary>{t('saveOptions')}</summary>
          <div className="annotator-save-options">
            <label className="layer-save-choice">
              <input type="checkbox" checked={keepLayers} onChange={event => setKeepLayers(event.target.checked)} disabled={applying} />
              <span>{t('keepEditableLayers')}</span>
            </label>
            <p className="field-hint">{t(keepLayers ? 'editableLayerSaveHint' : 'flatOnlySaveHint')}</p>
            <p className="field-hint">{t(applyHint)}</p>
          </div>
          </details>
          <div className="annotator-actions">
            <button type="button" className="button ghost" onClick={onCancel} disabled={applying}>{t('cancel')}</button>
            <button type="button" className="button primary" onClick={() => void apply()} disabled={!canApply}>
              {applying ? '…' : t(applyLabel)}
            </button>
          </div>
        </footer>
      </div>
    </Dialog>
  );
}
