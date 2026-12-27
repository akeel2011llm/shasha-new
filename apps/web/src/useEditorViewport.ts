import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { fitEditorViewport, pinchEditorViewport, zoomEditorViewport, type EditorViewport, type ViewPoint, type ViewSize } from './editor-viewport';

type Gesture = { ids: [number, number]; start: [ViewPoint, ViewPoint]; view: EditorViewport };
type Pan = { id: number; start: ViewPoint; view: EditorViewport };

export function useEditorViewport({
  open, image, stageRef, canvasRef, disabled, canPan, cancelDrawing,
}: {
  open: boolean; image: ViewSize | null;
  stageRef: RefObject<HTMLDivElement>; canvasRef: RefObject<HTMLCanvasElement>;
  disabled: boolean; canPan: () => boolean; cancelDrawing: () => void;
}) {
  const viewport = useRef<EditorViewport>({ x: 0, y: 0, scale: 1 });
  const fit = useRef(true);
  const size = useRef<ViewSize>({ width: 0, height: 0 });
  const points = useRef(new Map<number, ViewPoint>());
  const gesture = useRef<Gesture | null>(null);
  const pan = useRef<Pan | null>(null);
  const suppressed = useRef(false);
  const zoomLabelRef = useRef<HTMLButtonElement>(null);
  const [panning, setPanning] = useState(false);

  // Continuous gestures update only the canvas transform/readout, not the
  // annotation React tree or canvas bitmap. Export remains full resolution.
  function paint(view: EditorViewport) {
    viewport.current = view;
    if (canvasRef.current) canvasRef.current.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`;
    if (zoomLabelRef.current) zoomLabelRef.current.textContent = `${Math.round(view.scale * 1000) / 10}%`;
    if (stageRef.current) stageRef.current.dataset.scale = String(view.scale);
  }
  function resetPointers() {
    points.current.clear(); gesture.current = null; pan.current = null;
    suppressed.current = false; setPanning(false);
  }
  function fitImage() {
    if (!image) return;
    fit.current = true;
    paint(fitEditorViewport(image, size.current));
  }
  function zoomTo(scale: number, anchor = { x: size.current.width / 2, y: size.current.height / 2 }) {
    if (!image) return;
    fit.current = false;
    paint(zoomEditorViewport(viewport.current, scale, anchor));
  }
  function zoomBy(factor: number) { zoomTo(viewport.current.scale * factor); }
  function panBy(x: number, y: number) {
    fit.current = false;
    paint({ ...viewport.current, x: viewport.current.x + x, y: viewport.current.y + y });
  }

  useLayoutEffect(() => {
    if (!open || !image || !stageRef.current || !canvasRef.current) return;
    fit.current = true;
    resetPointers();
    const stage = stageRef.current;
    const resize = () => {
      const previous = size.current;
      size.current = { width: stage.clientWidth, height: stage.clientHeight };
      if (fit.current) paint(fitEditorViewport(image, size.current));
      else paint({ ...viewport.current, x: viewport.current.x + (size.current.width - previous.width) / 2, y: viewport.current.y + (size.current.height - previous.height) / 2 });
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    return () => { observer.disconnect(); points.current.clear(); gesture.current = null; pan.current = null; suppressed.current = false; };
    // Only a new source/open resets the viewport; tool changes preserve zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, image, stageRef, canvasRef]);

  useEffect(() => {
    if (!open || !image || !stageRef.current) return;
    const stage = stageRef.current;
    const wheel = (event: WheelEvent) => {
      if (disabled) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const bounds = stage.getBoundingClientRect();
        zoomTo(viewport.current.scale * Math.exp(-event.deltaY * 0.002), { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
      } else {
        fit.current = false;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
        paint({ ...viewport.current, x: viewport.current.x - event.deltaX * unit, y: viewport.current.y - event.deltaY * unit });
      }
    };
    stage.addEventListener('wheel', wheel, { passive: false });
    const blur = () => { cancelDrawing(); resetPointers(); };
    window.addEventListener('blur', blur);
    return () => { stage.removeEventListener('wheel', wheel); window.removeEventListener('blur', blur); };
    // Handlers use live refs; replacing tools does not reset the transform.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, image, disabled]);

  const point = (event: PointerEvent<HTMLDivElement>): ViewPoint => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };
  function onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
    if (!image || disabled || event.button !== 0) return;
    const position = point(event);
    if (event.pointerType === 'touch') {
      points.current.set(event.pointerId, position);
      // Canvas drawing takes capture back for a normal one-finger stroke.
      event.currentTarget.setPointerCapture(event.pointerId);
      if (points.current.size === 2) {
        cancelDrawing(); pan.current = null; suppressed.current = true;
        const pair = [...points.current.entries()];
        gesture.current = { ids: [pair[0][0], pair[1][0]], start: [pair[0][1], pair[1][1]], view: { ...viewport.current } };
        setPanning(true);
      }
      if (suppressed.current) { event.preventDefault(); event.stopPropagation(); return; }
    }
    if (canPan()) {
      cancelDrawing();
      pan.current = { id: event.pointerId, start: position, view: { ...viewport.current } };
      event.currentTarget.setPointerCapture(event.pointerId);
      setPanning(true); event.preventDefault(); event.stopPropagation();
    }
  }
  function onPointerMoveCapture(event: PointerEvent<HTMLDivElement>) {
    const position = point(event);
    if (points.current.has(event.pointerId)) points.current.set(event.pointerId, position);
    const active = gesture.current;
    if (suppressed.current) {
      if (active) {
        const a = points.current.get(active.ids[0]), b = points.current.get(active.ids[1]);
        if (a && b) { fit.current = false; paint(pinchEditorViewport(active.view, active.start, [a, b])); }
      }
      event.preventDefault(); event.stopPropagation(); return;
    }
    if (pan.current?.id === event.pointerId) {
      const start = pan.current;
      fit.current = false;
      paint({ ...start.view, x: start.view.x + position.x - start.start.x, y: start.view.y + position.y - start.start.y });
      event.preventDefault(); event.stopPropagation();
    }
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const wasSuppressed = suppressed.current, wasPan = pan.current?.id === event.pointerId;
    points.current.delete(event.pointerId);
    if (cancelled) cancelDrawing();
    if (wasSuppressed || wasPan) {
      event.preventDefault(); event.stopPropagation();
      if (wasPan) pan.current = null;
      if (!points.current.size) resetPointers();
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }
  return {
    panning, zoomLabelRef, fitImage, zoomBy, zoomTo, panBy, getScale: () => viewport.current.scale,
    handlers: {
      onPointerDownCapture, onPointerMoveCapture,
      onPointerUpCapture: (event: PointerEvent<HTMLDivElement>) => finish(event),
      onPointerCancelCapture: (event: PointerEvent<HTMLDivElement>) => finish(event, true),
    },
  };
}
