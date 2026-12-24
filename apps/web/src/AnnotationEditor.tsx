import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CopyKey, Translator } from './i18n';
import {
  annotateTools, annotationColors, blobToCanvas, clampPoint, commitAnnotation, detectRtl, distance,
  drawAnnotation, emptyAnnotationState, exportAnnotatedPng, nextStepNumber, readableInk, rectFromPoints,
  redoAnnotation, renderAnnotated, undoAnnotation,
  type AnnotateTool, type Annotation, type AnnotationState, type Point, type SizeChoice,
} from './annotate';
import { SCREENSHOT_MAX_BYTES } from './library';
import { Dialog, Notice } from './ui';

const toolLabels: Record<AnnotateTool, CopyKey> = {
  arrow: 'toolArrow', rect: 'toolRect', ellipse: 'toolEllipse', pen: 'toolPen',
  highlight: 'toolHighlight', text: 'toolText', step: 'toolStep', redact: 'toolRedact',
};
const toolGlyphs: Record<AnnotateTool, string> = {
  arrow: '↗', rect: '▭', ellipse: '◯', pen: '✎', highlight: '🖍', text: 'T', step: '1', redact: '▦',
};
const colorLabels: Record<string, CopyKey> = {
  red: 'colorRed', blue: 'colorBlue', green: 'colorGreen', amber: 'colorAmber', ink: 'colorInk', white: 'colorWhite',
};
const sizeLabels: Record<SizeChoice, CopyKey> = { 1: 'sizeSmall', 2: 'sizeMedium', 3: 'sizeLarge' };

type Drag = { pointerId: number; start: Point; tool: AnnotateTool; points: Point[] };
const DRAG_TOOLS: AnnotateTool[] = ['arrow', 'rect', 'ellipse', 'redact', 'pen', 'highlight'];

export type AnnotationResult = { blob: Blob; width: number; height: number };

export function AnnotationEditor({ open, source, applyLabel, applyHint, onCancel, onApply, t }: {
  open: boolean;
  source: Blob | null;
  applyLabel: CopyKey;
  applyHint: CopyKey;
  onCancel: () => void;
  onApply: (result: AnnotationResult) => void | Promise<void>;
  t: Translator;
}) {
  const [image, setImage] = useState<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [state, setState] = useState<AnnotationState>(emptyAnnotationState);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [tool, setTool] = useState<AnnotateTool>('arrow');
  const [color, setColor] = useState<string>(annotationColors[0].value);
  const [size, setSize] = useState<SizeChoice>(2);
  const [text, setText] = useState('');
  const [error, setError] = useState<CopyKey | null>(null);
  const [applying, setApplying] = useState(false);
  const textInput = useRef<HTMLInputElement>(null);

  // Load the source image whenever the editor opens with a new image.
  useEffect(() => {
    let cancelled = false;
    setState(emptyAnnotationState());
    setDraft(null);
    setError(null);
    setApplying(false);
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
      if (imageRef.current) { imageRef.current.width = 0; imageRef.current.height = 0; }
      imageRef.current = canvas;
      setImage(canvas);
    }).catch(() => {
      if (!cancelled) setError('imageInvalid');
    });
    return () => {
      cancelled = true;
    };
  }, [open, source]);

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
  }, [open, image, state.items, draft]);

  const undo = useCallback(() => { setState(undoAnnotation); setError(null); }, []);
  const redo = useCallback(() => { setState(redoAnnotation); setError(null); }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
      else if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); redo(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, redo, undo]);

  function pointFromEvent(event: ReactPointerEvent<HTMLCanvasElement>): Point {
    const canvas = canvasRef.current!;
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * (canvas.width / Math.max(1, bounds.width));
    const y = (event.clientY - bounds.top) * (canvas.height / Math.max(1, bounds.height));
    return clampPoint({ x, y }, canvas.width - 1, canvas.height - 1);
  }

  function draftFor(drag: Drag, current: Point): Annotation | null {
    const id = 'draft';
    if (drag.tool === 'arrow') {
      return { id, type: 'arrow', from: drag.start, to: current, color, size };
    }
    if (drag.tool === 'rect' || drag.tool === 'ellipse') {
      const box = rectFromPoints(drag.start, current);
      return { id, type: drag.tool, ...box, color, size };
    }
    if (drag.tool === 'redact') {
      const box = rectFromPoints(drag.start, current);
      return { id, type: 'redact', ...box };
    }
    return { id, type: drag.tool === 'highlight' ? 'highlight' : 'pen', points: [...drag.points], color, size };
  }

  function onPointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!image || applying || event.button !== 0) return;
    event.preventDefault();
    setError(null);
    const point = pointFromEvent(event);
    if (tool === 'text') {
      const label = text.trim();
      if (!label) {
        setError('textRequired');
        textInput.current?.focus();
        return;
      }
      setState(current => commitAnnotation(current, {
        id: crypto.randomUUID(), type: 'text', x: point.x, y: point.y, text: label, color, size, rtl: detectRtl(label),
      }));
      setText('');
      return;
    }
    if (tool === 'step') {
      setState(current => commitAnnotation(current, {
        id: crypto.randomUUID(), type: 'step', x: point.x, y: point.y, number: nextStepNumber(current.items), color, size,
      }));
      return;
    }
    if (!DRAG_TOOLS.includes(tool)) return;
    const drag: Drag = { pointerId: event.pointerId, start: point, tool, points: [point] };
    dragRef.current = drag;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraft(draftFor(drag, point));
  }

  function onPointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !image) return;
    const point = pointFromEvent(event);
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
    const endPoint = pointFromEvent(event);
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
      setState(current => commitAnnotation(current, { ...annotation, id: crypto.randomUUID() } as Annotation));
    }
  }

  const hint = error ? t(error) : null;
  const canApply = !!image && !applying;
  const toolbarBusy = applying;

  async function apply() {
    if (!image || applying) return;
    setApplying(true);
    setError(null);
    try {
      const blob = await exportAnnotatedPng(image, state.items);
      if (blob.size > SCREENSHOT_MAX_BYTES) {
        setError('annotatedTooLarge');
        setApplying(false);
        return;
      }
      await onApply({ blob, width: image.width, height: image.height });
    } catch {
      setError('annotateExportError');
    } finally {
      setApplying(false);
    }
  }

  return (
    <Dialog open={open} onClose={() => { if (!applying) onCancel(); }} labelledBy="annotate-title" className="annotator-dialog">
      <div className="annotator">
        <header className="annotator-head">
          <div>
            <span className="eyebrow">{t('screenshots')}</span>
            <h2 id="annotate-title">{t('annotateTitle')}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onCancel} disabled={applying} aria-label={t('close')} data-autofocus>
            <svg className="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <p className="annotator-hint">{t('annotateHint')}</p>

        <div className="annotator-toolbar">
          <div className="annotator-group" role="group" aria-label={t('toolGroup')}>
            {annotateTools.map(item => (
              <button
                key={item}
                type="button"
                className={`tool-button ${tool === item ? 'active' : ''}`}
                aria-pressed={tool === item}
                onClick={() => { setTool(item); setError(null); }}
                disabled={toolbarBusy}
                title={t(toolLabels[item])}
              >
                <span className="tool-glyph" aria-hidden="true">{toolGlyphs[item]}</span>
                <span>{t(toolLabels[item])}</span>
              </button>
            ))}
          </div>

          <div className="annotator-row">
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

            {tool !== 'redact' && (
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
                      onClick={() => setColor(option.value)}
                      disabled={toolbarBusy}
                    >
                      <span aria-hidden="true" style={{ color: readableInk(option.value) }}>✓</span>
                    </button>
                  ))}
                </div>
                <div className="annotator-group" role="group" aria-label={t('strokeSize')}>
                  {([1, 2, 3] as SizeChoice[]).map(option => (
                    <button
                      key={option}
                      type="button"
                      className={`size-button ${size === option ? 'active' : ''}`}
                      aria-pressed={size === option}
                      onClick={() => setSize(option)}
                      disabled={toolbarBusy}
                    >
                      {t(sizeLabels[option])}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="annotator-history">
            <button type="button" className="button ghost small" onClick={undo} disabled={!state.past.length || toolbarBusy}>{t('undo')}</button>
            <button type="button" className="button ghost small" onClick={redo} disabled={!state.future.length || toolbarBusy}>{t('redo')}</button>
            <button
              type="button"
              className="button ghost small"
              onClick={() => { dragRef.current = null; setDraft(null); setState(emptyAnnotationState()); setError(null); }}
              disabled={!state.items.length || toolbarBusy}
            >
              {t('clearAnnotations')}
            </button>
          </div>
        </div>

        {hint && <Notice kind="error">{hint}</Notice>}

        <div className="annotator-stage">
          {image ? (
            <canvas
              ref={canvasRef}
              className={`annotator-canvas tool-${tool}`}
              role="img"
              aria-label={t('annotateTitle')}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={event => finishDrag(event, false)}
              onPointerCancel={event => finishDrag(event, true)}
            />
          ) : !error ? (
            <div className="annotator-loading" role="status"><span className="spinner" aria-hidden="true" />{t('loading')}</div>
          ) : null}
        </div>

        <footer className="annotator-foot">
          <p className="field-hint">{t(applyHint)}</p>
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
