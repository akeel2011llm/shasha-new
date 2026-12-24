import { useCallback, useEffect, useRef, useState } from 'react';
import type { CopyKey, Translator } from './i18n';
import {
  MAX_STITCH_PIXELS, STITCH_MAX_BYTES, findOverlap, layoutFrames, nextDownscale, pixelScaleLimit,
  type GrayFrame, type StitchDirection,
} from './scrollStitch';
import { Dialog, Notice } from './ui';

const MAX_FRAMES = 40;
const MAX_OUTPUT_DIMENSION = 32_000;

type Mode = 'portrait' | 'landscape';
type Frame = {
  canvas: HTMLCanvasElement;
  gray: GrayFrame;
  overlap: number;
};

function disposeFrames(list: Frame[]) {
  for (const frame of list) {
    frame.canvas.width = 0;
    frame.canvas.height = 0;
  }
}

function encodePng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('encode-failed')), 'image/png');
  });
}

function scaledCopy(source: HTMLCanvasElement, scale: number): HTMLCanvasElement {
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

function sampleGray(source: HTMLCanvasElement): GrayFrame {
  const scale = Math.min(1, 420 / Math.max(source.width, source.height));
  const width = Math.max(2, Math.round(source.width * scale));
  const height = Math.max(2, Math.round(source.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('canvas-unavailable');
    context.imageSmoothingEnabled = true;
    context.drawImage(source, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    const data = new Uint8Array(width * height);
    for (let index = 0, pixel = 0; index < data.length; index += 1, pixel += 4) {
      data[index] = Math.round(rgba[pixel] * 0.299 + rgba[pixel + 1] * 0.587 + rgba[pixel + 2] * 0.114);
    }
    return { width, height, data };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function AssistedCapture({ open, onClose, onStitched, t }: {
  open: boolean;
  onClose: () => void;
  onStitched: (blob: Blob) => void;
  t: Translator;
}) {
  const [mode, setMode] = useState<Mode>('portrait');
  const [sharing, setSharing] = useState(false);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [busy, setBusy] = useState<'start' | 'capture' | 'stitch' | null>(null);
  const [error, setError] = useState<CopyKey | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const framesRef = useRef<Frame[]>([]);
  framesRef.current = frames;
  const supported = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  const direction: StitchDirection = mode === 'portrait' ? 'vertical' : 'horizontal';

  const stopStream = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) stream.getTracks().forEach(track => { track.onended = null; track.stop(); });
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
    setSharing(false);
  }, []);

  // Attach the shared stream to the preview video once it is rendered.
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!open || !sharing || !video || !stream) return;
    video.srcObject = stream;
    void video.play().catch(() => { /* The user can press capture; a paused preview is harmless. */ });
    return () => {
      video.pause();
      if (video.srcObject === stream) video.srcObject = null;
    };
  }, [open, sharing]);

  // Closing the dialog always releases the screen share and processed frames.
  useEffect(() => {
    if (open) return;
    stopStream();
    disposeFrames(framesRef.current);
    framesRef.current = [];
    setFrames([]);
    setSharing(false);
    setBusy(null);
    setError(null);
    setFeedback(null);
    setMode('portrait');
  }, [open, stopStream]);

  useEffect(() => () => {
    stopStream();
    disposeFrames(framesRef.current);
  }, [stopStream]);

  async function startShare() {
    if (busy || !supported) return;
    setError(null);
    setFeedback(null);
    setBusy('start');
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = stream.getVideoTracks()[0];
      if (!track) {
        stream.getTracks().forEach(item => item.stop());
        throw new Error('no-video');
      }
      streamRef.current = stream;
      setSharing(true);
      track.onended = () => { stopStream(); };
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError' || cause instanceof DOMException && cause.name === 'NotAllowedError')) {
        setError('scrollingShareError');
      }
    } finally {
      setBusy(null);
    }
  }

  function stopSharing() {
    stopStream();
    setFeedback(null);
  }

  function chooseMode(next: Mode) {
    if (frames.length || busy) return;
    setMode(next);
    setError(null);
    setFeedback(null);
  }

  async function captureFrame() {
    if (busy) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!sharing || !video || !stream || !video.videoWidth || !video.videoHeight) {
      setError('scrollingWaiting');
      return;
    }
    setBusy('capture');
    setError(null);
    setFeedback(null);
    let frameCanvas: HTMLCanvasElement | null = null;
    try {
      const vertical = mode === 'portrait';
      const width = video.videoWidth;
      const height = video.videoHeight;
      // Keep single frames within the 32 MP canvas ceiling even on huge displays.
      const scale = width * height > MAX_STITCH_PIXELS ? Math.sqrt(MAX_STITCH_PIXELS / (width * height)) : 1;
      frameCanvas = document.createElement('canvas');
      frameCanvas.width = Math.max(1, Math.floor(width * scale));
      frameCanvas.height = Math.max(1, Math.floor(height * scale));
      const context = frameCanvas.getContext('2d');
      if (!context) throw new Error('canvas-unavailable');
      context.drawImage(video, 0, 0, frameCanvas.width, frameCanvas.height);

      const previous = framesRef.current[framesRef.current.length - 1];
      const gray = sampleGray(frameCanvas);
      let overlap = 0;
      if (previous) {
        const grayAxis = vertical ? gray.height : gray.width;
        const match = findOverlap(previous.gray, gray, direction);
        if (!match.ok) {
          frameCanvas.width = 0;
          frameCanvas.height = 0;
          frameCanvas = null;
          setError('scrollingNoOverlap');
          return;
        }
        const axisLength = vertical ? frameCanvas.height : frameCanvas.width;
        overlap = Math.round(match.overlap * (axisLength / grayAxis));
      }
      const frame: Frame = { canvas: frameCanvas, gray, overlap };
      frameCanvas = null;
      const all = [...framesRef.current, frame];
      if (all.length > MAX_FRAMES) {
        frame.canvas.width = 0;
        frame.canvas.height = 0;
        setError('scrollingTooMany');
        return;
      }
      if (all.length >= 2) {
        try {
          const axisIndex = vertical ? 'h' : 'w';
          const lengths = all.map(item => axisIndex === 'h' ? item.canvas.height : item.canvas.width);
          const overlaps = all.slice(1).map(item => item.overlap);
          const layout = layoutFrames(lengths, overlaps);
          const across = vertical ? all[0].canvas.width : all[0].canvas.height;
          const longest = Math.max(layout.total, across);
          if (longest > MAX_OUTPUT_DIMENSION * 3 || layout.total <= 0) {
            frame.canvas.width = 0;
            frame.canvas.height = 0;
            setError('scrollingTooMany');
            return;
          }
        } catch {
          frame.canvas.width = 0;
          frame.canvas.height = 0;
          setError('scrollingNoOverlap');
          return;
        }
      }
      setFrames(all);
      framesRef.current = all;
      setFeedback(all.length >= 2
        ? t('scrollingFrameAdded', { overlap })
        : t('scrollingFrameCount', { count: all.length }));
    } catch {
      if (frameCanvas) { frameCanvas.width = 0; frameCanvas.height = 0; }
      setError('scrollingShareError');
    } finally {
      setBusy(null);
    }
  }

  function removeLast() {
    if (busy) return;
    const all = framesRef.current;
    if (!all.length) return;
    const last = all[all.length - 1];
    last.canvas.width = 0;
    last.canvas.height = 0;
    const next = all.slice(0, -1);
    framesRef.current = next;
    setFrames(next);
    setError(null);
    setFeedback(next.length ? t('scrollingFrameCount', { count: next.length }) : null);
  }

  async function stitch() {
    if (busy) return;
    const all = framesRef.current;
    if (all.length < 2) {
      setError('scrollingNeedTwo');
      return;
    }
    setBusy('stitch');
    setError(null);
    setFeedback(null);
    const vertical = mode === 'portrait';
    let base: HTMLCanvasElement | null = null;
    let reduced: HTMLCanvasElement | null = null;
    try {
      const lengths = all.map(frame => vertical ? frame.canvas.height : frame.canvas.width);
      const overlaps = all.slice(1).map(frame => frame.overlap);
      const layout = layoutFrames(lengths, overlaps);
      const across = vertical ? all[0].canvas.width : all[0].canvas.height;
      const totalWidth = vertical ? across : layout.total;
      const totalHeight = vertical ? layout.total : across;
      const pixelLimit = pixelScaleLimit(totalWidth, totalHeight, MAX_STITCH_PIXELS);
      const dimensionLimit = Math.min(1, MAX_OUTPUT_DIMENSION / Math.max(totalWidth, totalHeight));
      const baseScale = Math.min(pixelLimit, dimensionLimit);
      if (!(baseScale > 0.04)) {
        setError('scrollingTooMany');
        return;
      }
      const outWidth = Math.max(1, Math.floor(totalWidth * baseScale));
      const outHeight = Math.max(1, Math.floor(totalHeight * baseScale));
      base = document.createElement('canvas');
      base.width = outWidth;
      base.height = outHeight;
      const context = base.getContext('2d');
      if (!context) throw new Error('canvas-unavailable');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, outWidth, outHeight);
      for (let index = 0; index < all.length; index += 1) {
        const frame = all[index];
        const start = index === 0 ? 0 : Math.round(layout.offsets[index] * baseScale);
        const end = index === all.length - 1 ? layout.total : layout.offsets[index] + lengths[index];
        const stop = index === all.length - 1 ? (vertical ? outHeight : outWidth) : Math.round(end * baseScale);
        const span = Math.max(1, stop - start);
        if (vertical) {
          context.drawImage(frame.canvas, 0, 0, frame.canvas.width, frame.canvas.height, 0, start, outWidth, span);
        } else {
          context.drawImage(frame.canvas, 0, 0, frame.canvas.width, frame.canvas.height, start, 0, span, outHeight);
        }
      }

      let scale = 1;
      let blob = await encodePng(base);
      while (blob.size > STITCH_MAX_BYTES) {
        const next = nextDownscale(scale);
        if (next === null) {
          setError('scrollingTooLarge');
          return;
        }
        scale = next;
        reduced = scaledCopy(base, scale);
        blob = await encodePng(reduced);
        reduced.width = 0;
        reduced.height = 0;
        reduced = null;
      }
      stopStream();
      disposeFrames(all);
      framesRef.current = [];
      setFrames([]);
      setFeedback(null);
      onStitched(blob);
    } catch {
      setError('scrollingStitchError');
    } finally {
      if (base) { base.width = 0; base.height = 0; }
      if (reduced) { reduced.width = 0; reduced.height = 0; }
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} onClose={() => { if (busy !== 'stitch') onClose(); }} labelledBy="assisted-title" className="assisted-dialog">
      <div className="assisted">
        <header className="assisted-head">
          <div>
            <span className="eyebrow">{t('experimental')}</span>
            <h2 id="assisted-title">{t('scrollingCapture')}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} disabled={busy === 'stitch'} aria-label={t('close')} data-autofocus>
            <svg className="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <p className="assisted-hint">{t('scrollingHint')}</p>
        <p className="assisted-tip">{t('scrollingTip')}</p>

        {!supported ? (
          <Notice kind="error">{t('scrollingUnsupported')}</Notice>
        ) : (
          <>
            <div className="assisted-controls">
              <div className="assisted-modes" role="group" aria-label={t('scrollingDirection')}>
                {(['portrait', 'landscape'] as Mode[]).map(option => (
                  <button
                    key={option}
                    type="button"
                    className={`choice-button ${mode === option ? 'active' : ''}`}
                    aria-pressed={mode === option}
                    disabled={!!frames.length || busy !== null}
                    onClick={() => chooseMode(option)}
                  >
                    {t(option === 'portrait' ? 'scrollingPortrait' : 'scrollingLandscape')}
                  </button>
                ))}
              </div>
              <div className="assisted-buttons">
                {!sharing ? (
                  <button type="button" className="button primary" onClick={() => void startShare()} disabled={busy !== null}>
                    {busy === 'start' ? '…' : t('scrollingStart')}
                  </button>
                ) : (
                  <>
                    <button type="button" className="button primary" onClick={() => void captureFrame()} disabled={busy !== null}>
                      {busy === 'capture' ? '…' : t('scrollingCaptureFrame')}
                    </button>
                    <button type="button" className="button ghost" onClick={stopSharing} disabled={busy !== null}>
                      {t('scrollingStop')}
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="assisted-stage">
              <video ref={videoRef} className="assisted-video" muted playsInline aria-label={t('scrollingLivePreview')} hidden={!sharing} />
              {!sharing && (
                <p className="assisted-placeholder">{feedback ?? (frames.length ? t('scrollingFrameCount', { count: frames.length }) : t('scrollingWaiting'))}</p>
              )}
            </div>

            <div className="assisted-status" role="status" aria-live="polite">
              <strong>{t('scrollingFrameCount', { count: frames.length })}</strong>
              {feedback && sharing && <span>{feedback}</span>}
            </div>

            {error && <Notice kind="error">{t(error)}</Notice>}

            <div className="assisted-footer">
              <button type="button" className="button ghost" onClick={removeLast} disabled={!frames.length || busy !== null}>
                {t('scrollingRemoveLast')}
              </button>
              <div className="assisted-finish">
                <button type="button" className="button secondary" onClick={onClose} disabled={busy === 'stitch'}>{t('cancel')}</button>
                <button type="button" className="button primary" onClick={() => void stitch()} disabled={frames.length < 2 || busy !== null}>
                  {busy === 'stitch' ? t('scrollingStitching') : t('scrollingFinish')}
                </button>
              </div>
            </div>
            <p className="field-hint">{t('scrollingPreviewNote')}</p>
          </>
        )}
        {!supported && (
          <div className="assisted-footer">
            <span />
            <button type="button" className="button secondary" onClick={onClose}>{t('close')}</button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
