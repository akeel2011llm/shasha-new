import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Language } from '@shasha/shared';
import { supabase } from './auth';
import { captureStill } from './capture';
import { desktop } from './desktop';
import { downloadScreenshot } from './screenshot-download';
import type { CopyKey, Translator } from './i18n';
import {
  filterLibraryItems, formatDate, isLayeredUnsupportedError, isScreenshotQuotaError, LIBRARY_POLL_MS, SCREENSHOT_MAX_BYTES, screenshotUploadRequest, sharedByMe,
  shouldAutoSaveCapture,
  type AnnotationSaveMode, type CaptureImport, type LayeredPayload, type LibraryFilter, type ScreenshotItem, type ScreenshotPreview, type ShareRow,
} from './library';
import { normalizeLayerDocument, renderLayeredPng, type AnnotationLayerDocument } from './annotate';
import { formatShortcut, type CaptureShortcuts, type CaptureShortcutRequest } from './shortcuts';
import { RetentionControl, SharePanel, useRecipientDirectory, type SharesStatus } from './ItemPanels';
import { AnnotationEditor, type AnnotationResult } from './AnnotationEditor';
import { AssistedCapture } from './AssistedCapture';
import { ConfirmDialog, Dialog, EmptyState, FilterChips, Icon, LoadingBlock, Notice } from './ui';

const screenshotsReady = import.meta.env.VITE_SCREENSHOT_READY === 'true';

type PreviewState = { blob: Blob; url: string; layered?: LayeredPayload };
type AnnotatingState = { source: Blob; item?: ScreenshotPreview; layers: AnnotationLayerDocument | null; initialTool?: 'crop' };

export function ScreenshotLibrary({ lang, userId, t, saveMode, shortcuts, shortcutRequest, onShortcutHandled, incomingImport, onImportHandled }: {
  lang: Language;
  userId: string;
  t: Translator;
  saveMode: AnnotationSaveMode;
  shortcuts: CaptureShortcuts;
  shortcutRequest: CaptureShortcutRequest | null;
  onShortcutHandled: () => void;
  incomingImport: CaptureImport | null;
  onImportHandled: (id: string) => void;
}) {
  const [items, setItems] = useState<ScreenshotPreview[]>([]);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [sharesStatus, setSharesStatus] = useState<SharesStatus>('loading');
  const recipients = useRecipientDirectory();
  const [loading, setLoading] = useState(screenshotsReady);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<CopyKey | null>(null);
  const [notice, setNotice] = useState<CopyKey | null>(null);
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [busy, setBusy] = useState<'capture' | 'file' | 'upload' | 'delete' | 'open' | 'replace' | 'download' | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [annotating, setAnnotating] = useState<AnnotatingState | null>(null);
  const [replacePending, setReplacePending] = useState<{ item: ScreenshotPreview; blob: Blob; layered?: LayeredPayload } | null>(null);
  const [assistedOpen, setAssistedOpen] = useState(false);
  const [captureOptionsOpen, setCaptureOptionsOpen] = useState(false);

  const itemsRef = useRef<Map<string, ScreenshotPreview>>(new Map());
  const refreshIds = useRef<Set<string>>(new Set());
  const handledImport = useRef<CaptureImport | null>(null);
  const pendingId = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const reloadAgain = useRef(false);
  const sharesRequest = useRef(0);
  const loadRef = useRef<(quiet?: boolean) => Promise<void>>(async () => {});

  const refreshShares = useCallback(async () => {
    if (!screenshotsReady || !supabase) return;
    const request = ++sharesRequest.current;
    try {
      const result = await supabase.rpc('list_screenshot_shares');
      if (!mounted.current || request !== sharesRequest.current) return;
      if (result.error) {
        const unavailable = result.error.code === 'PGRST202' || /list_screenshot_shares/.test(result.error.message);
        setSharesStatus(unavailable ? 'unavailable' : 'error');
        return;
      }
      setShares((result.data ?? []) as ShareRow[]);
      setSharesStatus('ready');
    } catch {
      if (mounted.current && request === sharesRequest.current) setSharesStatus('error');
    }
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!screenshotsReady || !supabase) return;
    if (inFlight.current) {
      reloadAgain.current = true;
      return;
    }
    inFlight.current = true;
    if (quiet) setRefreshing(true);
    else {
      setLoading(true);
      setRefreshing(true);
    }
    let consumedForced: Set<string> | null = null;
    try {
      const rows = await supabase
        .from('screenshot_items')
        .select('id,owner_id,object_path,created_at,expires_at,has_layers')
        .order('created_at', { ascending: false })
        .limit(250);
      if (rows.error) throw rows.error;
      if (!mounted.current) return;
      const incoming = rows.data as ScreenshotItem[];
      const cached = itemsRef.current;
      // Force a fresh download after replacement, including if the server
      // responds before a newly staged object path appears in this query.
      const forced = refreshIds.current;
      refreshIds.current = new Set();
      consumedForced = forced;
      const needed = incoming.filter(row => {
        const previous = cached.get(row.id);
        return forced.has(row.id) || !previous || previous.object_path !== row.object_path || !!previous.has_layers !== !!row.has_layers;
      });
      const created: string[] = [];
      const outcomes = await Promise.allSettled(needed.map(async row => {
        let image: Blob;
        if (row.has_layers) {
          // One-copy layered rows store only the redacted base PNG and JSON;
          // render the merged display/download PNG locally on demand. Every
          // Storage read goes through the authenticated download endpoint.
          const layersResult = await supabase!.rpc('get_screenshot_layers', { target: row.id });
          if (layersResult.error || layersResult.data == null) throw new Error('Download unavailable');
          const layers = normalizeLayerDocument(layersResult.data);
          if (!layers) throw new Error('Download unavailable');
          const base = await downloadScreenshot(supabase!, row.id, 'base');
          image = await renderLayeredPng(base, layers);
        } else {
          image = await downloadScreenshot(supabase!, row.id);
        }
        const url = URL.createObjectURL(image);
        created.push(url);
        return { row, url };
      }));
      if (!mounted.current) {
        created.forEach(url => URL.revokeObjectURL(url));
        return;
      }
      const downloaded = new Map<string, string>();
      for (const outcome of outcomes) {
        if (outcome.status === 'fulfilled') downloaded.set(outcome.value.row.id, outcome.value.url);
      }
      const next: ScreenshotPreview[] = [];
      for (const row of incoming) {
        const previous = cached.get(row.id);
        if (previous && previous.object_path === row.object_path && !!previous.has_layers === !!row.has_layers && !forced.has(row.id)) {
          next.push({ ...row, url: previous.url });
        } else {
          const url = downloaded.get(row.id);
          if (url) next.push({ ...row, url });
        }
      }
      const keep = new Set(next.map(item => item.url));
      for (const url of created) {
        if (!keep.has(url)) URL.revokeObjectURL(url);
      }
      for (const previous of cached.values()) {
        if (!keep.has(previous.url)) URL.revokeObjectURL(previous.url);
      }
      itemsRef.current = new Map(next.map(item => [item.id, item]));
      setItems(next);
      setError(outcomes.some(outcome => outcome.status === 'rejected') ? 'loadError' : null);
      await refreshShares();
    } catch {
      // Retry forced replacements on the next refresh if the load failed.
      if (consumedForced) for (const id of consumedForced) refreshIds.current.add(id);
      if (mounted.current) setError('loadError');
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setLoading(false);
        setRefreshing(false);
      }
      if (reloadAgain.current && mounted.current) {
        reloadAgain.current = false;
        window.setTimeout(() => void loadRef.current(true), 0);
      }
    }
  }, [refreshShares]);
  loadRef.current = load;

  useEffect(() => {
    mounted.current = true;
    if (screenshotsReady) void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) void loadRef.current(true);
    }, LIBRARY_POLL_MS);
    const refresh = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void loadRef.current(true);
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
      for (const item of itemsRef.current.values()) URL.revokeObjectURL(item.url);
      itemsRef.current.clear();
    };
  }, [load, userId]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);

  // Bring the freshly captured screenshot into view and move focus to it, so a
  // capture never leaves the user on the previously visible screen or item.
  const previewUrl = preview?.url;
  useEffect(() => {
    if (!previewUrl) return;
    const frame = window.requestAnimationFrame(() => {
      const panel = previewRef.current;
      if (!panel) return;
      panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
      panel.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [previewUrl]);

  // Capture shortcuts pressed anywhere in the workspace switch to this tab and
  // leave a pending request until the library is idle enough to handle it.
  useEffect(() => {
    if (!shortcutRequest || busy !== null) return;
    onShortcutHandled();
    if (!screenshotsReady) {
      setError('storageUnavailable');
      return;
    }
    if (shortcutRequest.action === 'assisted') setAssistedOpen(true);
    else void capture();
    // `capture` is recreated per render; the request and busy state are the triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcutRequest, busy, screenshotsReady, onShortcutHandled]);

  // A capture from the extension or Windows app is automatically saved only
  // if the same approved identity was present when it arrived and this device
  // is online. Otherwise it stays a visible in-memory preview with explicit
  // Save/Retry and Discard actions, so sign-in never silently assigns it to
  // someone else.
  useEffect(() => {
    if (!incomingImport || handledImport.current === incomingImport) return;
    if (screenshotsReady && busy) return;
    handledImport.current = incomingImport;
    if (!screenshotsReady) {
      setError('storageUnavailable');
      onImportHandled(incomingImport.id);
      return;
    }
    if (incomingImport.blob.size > SCREENSHOT_MAX_BYTES) {
      setError('importTooLarge');
      onImportHandled(incomingImport.id);
      return;
    }
    showPreview(incomingImport.blob, undefined, incomingImport.id);
    setError(null);
    if (shouldAutoSaveCapture(incomingImport, userId, navigator.onLine)) {
      // saveScreenshot uses the immutable incoming payload, not React preview
      // state, which has not committed yet.
      void saveScreenshot({ blob: incomingImport.blob, id: incomingImport.id });
    } else {
      setNotice(incomingImport.autoSaveFor ? 'captureOffline' : 'importReady');
    }
    // saveScreenshot is recreated per render; handledImport guards each import.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingImport, busy, onImportHandled, screenshotsReady, userId]);

  const outgoing = useMemo(() => sharedByMe(shares), [shares]);
  const counts = useMemo<Record<LibraryFilter, number>>(() => {
    const owned = items.filter(item => item.owner_id === userId);
    return {
      all: items.length,
      mine: owned.length,
      incoming: items.length - owned.length,
      outgoing: owned.filter(item => outgoing.has(item.id)).length,
    };
  }, [items, outgoing, userId]);
  const filtered = useMemo(() => filterLibraryItems(items, filter, userId, outgoing), [filter, items, outgoing, userId]);

  const selected = selectedId ? items.find(item => item.id === selectedId) : undefined;
  const deleteTarget = deleteId ? items.find(item => item.id === deleteId) : undefined;
  const canCapture = !!desktop || typeof navigator.mediaDevices?.getDisplayMedia === 'function';

  function showPreview(blob: Blob, layered?: LayeredPayload, id?: string) {
    if (incomingImport && pendingId.current === incomingImport.id && id !== incomingImport.id) {
      onImportHandled(incomingImport.id);
    }
    pendingId.current = id ?? crypto.randomUUID();
    setPreview({ blob, url: URL.createObjectURL(blob), ...(layered ? { layered } : {}) });
    // Best effort: bring the Shasha window back in front of the captured window.
    try { window.focus(); } catch { /* Some browsers ignore programmatic focus. */ }
  }

  function openPreviewEditor() {
    if (!preview || busy) return;
    setError(null);
    setNotice(null);
    // A layered preview is edited from its private redacted base plus editable
    // marks; a flat preview has no base or marks yet.
    setAnnotating({
      source: preview.layered ? preview.layered.base : preview.blob,
      layers: preview.layered?.layers ?? null,
    });
  }

  async function downloadItem(item: ScreenshotPreview, version: 'annotated' | 'original' = 'annotated') {
    if (!supabase || busy) return;
    setBusy('download');
    setError(null);
    try {
      let blob: Blob;
      if (item.has_layers) {
        // Fetch the base through the current-authorized endpoint. Annotations
        // are fetched separately, so each download reflects current access.
        const base = await downloadScreenshot(supabase, item.id, 'base');
        if (version === 'original') {
          blob = base;
        } else {
          const result = await supabase.rpc('get_screenshot_layers', { target: item.id });
          if (result.error || result.data == null) throw new Error('Download unavailable');
          const layers = normalizeLayerDocument(result.data);
          if (!layers) throw new Error('Download unavailable');
          blob = await renderLayeredPng(base, layers);
        }
      } else {
        blob = await downloadScreenshot(supabase, item.id);
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `shasha-${item.id}${item.has_layers && version === 'original' ? '-original' : ''}.png`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      setError('loadError');
    } finally {
      setBusy(null);
    }
  }

  async function openExistingEditor(item: ScreenshotPreview, initialTool?: 'crop') {
    if ((item.owner_id !== userId && !item.has_layers) || busy || !supabase) return;
    setBusy('open');
    setError(null);
    setNotice(null);
    try {
      // Layered rows store a redacted base PNG and layer JSON. The RPC returns
      // layers for the owner or an active share recipient; flat rows return
      // null and are edited from their delivered image. Recipients get no
      // target item, so applying can only create a private copy.
      const layerResult = await supabase.rpc('get_screenshot_layers', { target: item.id });
      if (layerResult.error) {
        const missing = layerResult.error.code === 'PGRST202' || /get_screenshot_layers/.test(layerResult.error.message);
        if (!missing) throw layerResult.error;
      }
      if (item.owner_id !== userId && layerResult.data == null) throw new Error('layer-access-revoked');
      if (layerResult.data != null) {
        const layers = normalizeLayerDocument(layerResult.data);
        if (!layers) throw new Error('invalid-layers');
        const baseFile = await downloadScreenshot(supabase, item.id, 'base');
        setAnnotating({ source: baseFile, item: item.owner_id === userId ? item : undefined, layers, initialTool });
      } else {
        const response = await fetch(item.url);
        if (!response.ok) throw new Error('download');
        const blob = await response.blob();
        setAnnotating({ source: blob, item, layers: null, initialTool });
      }
      setSelectedId(null);
    } catch {
      setError('loadError');
    } finally {
      setBusy(null);
    }
  }

  function handleAnnotationApplied(result: AnnotationResult) {
    const target = annotating?.item;
    const layered: LayeredPayload | undefined = result.base && result.layers
      ? { base: result.base, layers: result.layers }
      : undefined;
    setAnnotating(null);
    // Shared screenshots never carry an edit target, so saving is always a
    // private copy in the recipient's account, even when their local preference
    // is to replace originals.
    if (target && saveMode === 'replace') {
      setReplacePending({ item: target, blob: result.blob, ...(layered ? { layered } : {}) });
      return;
    }
    showPreview(result.blob, layered, preview ? pendingId.current ?? undefined : undefined);
    setSelectedId(null);
    setError(null);
    setNotice('annotatedReady');
  }

  async function replaceScreenshot() {
    if (!screenshotsReady || !supabase || !replacePending || busy) return;
    setBusy('replace');
    setError(null);
    setNotice(null);
    const { item, blob, layered } = replacePending;
    const client = supabase;
    const replacementId = crypto.randomUUID();
    try {
      const send = (payload: LayeredPayload | undefined) => {
        const request = screenshotUploadRequest(item.id, blob, payload, true, replacementId);
        return client.functions.invoke('screenshot-upload', { body: request.body, headers: request.headers });
      };
      let result = await send(layered);
      let noticeKey: CopyKey = 'shotReplaced';
      // A server that predates layered saves rejects multipart before touching
      // the original row; retry once as a flat replacement unless the row is
      // layered, in which case the server refuses safely and the original stays.
      if (layered && result.error && isLayeredUnsupportedError(result.error)) {
        result = await send(undefined);
        noticeKey = 'layeredFallbackReplaced';
      } else if (layered && result.error && isScreenshotQuotaError(result.error)) {
        // The layered save stores one redacted base PNG. If even that exceeds
        // the remaining quota, a flattened replacement may still fit.
        result = await send(undefined);
        noticeKey = 'layeredQuotaFallbackReplaced';
      }
      if (result.error || result.data?.id !== item.id || result.data?.replaced !== true) {
        setError(result.error && isScreenshotQuotaError(result.error) ? 'replaceQuotaError' : 'replaceError');
        setReplacePending(null);
        return;
      }
      refreshIds.current.add(item.id);
      setReplacePending(null);
      setSelectedId(null);
      setNotice(noticeKey);
      await loadRef.current(true);
    } catch {
      setError('replaceError');
      setReplacePending(null);
    } finally {
      setBusy(null);
    }
  }

  function handleStitched(blob: Blob) {
    setAssistedOpen(false);
    setError(null);
    if (blob.size > SCREENSHOT_MAX_BYTES) {
      setError('imageTooLarge');
      return;
    }
    showPreview(blob);
  }

  async function capture() {
    if (busy || !screenshotsReady) return;
    setBusy('capture');
    setError(null);
    setNotice(null);
    try {
      if (desktop) {
        if (!await desktop.chooseCapture()) setError('desktopActionError');
        return;
      }
      const blob = await captureStill();
      if (blob.size > SCREENSHOT_MAX_BYTES) throw new Error('oversize');
      showPreview(blob);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setError(cause instanceof Error && cause.message === 'oversize' ? 'imageTooLarge' : cause instanceof Error && cause.message === 'empty-frame' ? 'captureEmpty' : 'captureError');
    } finally {
      setBusy(null);
    }
  }

  async function chooseImage(file: File | undefined) {
    if (!file || busy) return;
    setError(null);
    setNotice(null);
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setError('imageTypeError');
      return;
    }
    if (file.size > SCREENSHOT_MAX_BYTES) {
      setError('imageTooLarge');
      return;
    }
    setBusy('file');
    try {
      let blob: Blob = file;
      if (file.type === 'image/jpeg') {
        const bitmap = await createImageBitmap(file);
        try {
          if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 32_000_000) throw new Error('invalid-image');
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          try {
            const context = canvas.getContext('2d');
            if (!context) throw new Error('invalid-image');
            context.drawImage(bitmap, 0, 0);
            blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('invalid-image')), 'image/png'));
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        } finally {
          bitmap.close();
        }
      }
      if (blob.size > SCREENSHOT_MAX_BYTES) {
        setError('imageTooLarge');
        return;
      }
      showPreview(blob);
    } catch {
      setError('imageInvalid');
    } finally {
      setBusy(null);
    }
  }

  async function saveScreenshot(incoming?: { blob: Blob; id: string }) {
    if (!screenshotsReady || !supabase || (!incoming && !preview) || !(incoming?.id ?? pendingId.current) || busy) return;
    setBusy('upload');
    setError(null);
    setNotice(incoming ? 'captureSaving' : null);
    const itemId = incoming?.id ?? pendingId.current!;
    const client = supabase;
    const layered = incoming ? undefined : preview!.layered;
    try {
      const send = (payload: LayeredPayload | undefined) => {
        const request = screenshotUploadRequest(itemId, incoming?.blob ?? preview!.blob, payload, false);
        return client.functions.invoke('screenshot-upload', { body: request.body, headers: request.headers });
      };
      let result = await send(layered);
      let noticeKey: CopyKey = 'shotSaved';
      // Until the layered upload function/migration is live, retry once as a
      // flat PNG so the user's annotated screenshot is still saved. The notice
      // tells the truth: editable layers are not stored on this server yet.
      if (layered && result.error && isLayeredUnsupportedError(result.error)) {
        result = await send(undefined);
        noticeKey = 'layeredFallbackSaved';
      } else if (layered && result.error && isScreenshotQuotaError(result.error)) {
        // The layered save stores one redacted base PNG. If even that exceeds
        // the remaining quota, save the annotated image flattened when it fits.
        result = await send(undefined);
        noticeKey = 'layeredQuotaFallbackSaved';
      }
      if (result.error || result.data?.id !== itemId) {
        setNotice(null);
        setError(result.error && isScreenshotQuotaError(result.error) ? 'uploadQuotaError' : 'uploadError');
        return;
      }
      pendingId.current = null;
      setPreview(null);
      setNotice(noticeKey);
      await loadRef.current(true);
      if (incomingImport?.id === itemId) {
        onImportHandled(itemId);
        setSelectedId(itemId);
      }
    } catch {
      setNotice(null);
      setError('uploadError');
    } finally {
      setBusy(null);
    }
  }

  function discardPreview() {
    if (pendingId.current && pendingId.current === incomingImport?.id) onImportHandled(pendingId.current);
    pendingId.current = null;
    setPreview(null);
  }

  function requestDelete(item: ScreenshotPreview) {
    setSelectedId(null);
    window.setTimeout(() => setDeleteId(item.id), 0);
  }

  async function deleteScreenshot() {
    if (!supabase || !deleteId || busy) return;
    setBusy('delete');
    setError(null);
    try {
      const result = await supabase.rpc('mark_screenshot_deleting', { target: deleteId });
      if (result.error || result.data !== true) throw new Error('Delete was not accepted');
      const removed = itemsRef.current.get(deleteId);
      if (removed) {
        URL.revokeObjectURL(removed.url);
        itemsRef.current.delete(deleteId);
      }
      setItems(current => current.filter(item => item.id !== deleteId));
      setDeleteId(null);
      setNotice('shotDeleted');
      void loadRef.current(true);
    } catch {
      setError('deleteError');
      setDeleteId(null);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="library-view" aria-labelledby="screenshot-library-title">
      <header className="view-head">
        <div>
          <h1 id="screenshot-library-title">{t('screenshotsTitle')}</h1>
          <p>{t('screenshotsHint')}</p>
        </div>
        {screenshotsReady && (
          <div className="head-actions">
            {canCapture && (
              <button type="button" className="button secondary capture-options-toggle"
                aria-expanded={captureOptionsOpen} onClick={() => setCaptureOptionsOpen(value => !value)}>
                <Icon name="image" size={18} />{t('captureOptions')}
              </button>
            )}
            <div className={`capture-action-group${captureOptionsOpen ? ' is-open' : ''}`}>
            {canCapture && (
              <button
                type="button"
                className="button primary"
                onClick={() => { setCaptureOptionsOpen(false); void capture(); }}
                disabled={busy !== null}
                title={`${t(desktop ? 'desktopChooseCapture' : 'capture')} (${formatShortcut(shortcuts.capture)})`}
              >
                <Icon name="image" size={18} />{busy === 'capture' ? '…' : t(desktop ? 'desktopChooseCapture' : 'capture')}
                <kbd className="shortcut-badge" dir="ltr">{formatShortcut(shortcuts.capture)}</kbd>
              </button>
            )}
            {canCapture && !desktop && (
              <button
                type="button"
                className="button secondary"
                onClick={() => { setCaptureOptionsOpen(false); setAssistedOpen(true); }}
                disabled={busy !== null}
                title={`${t('assistedCapture')} (${formatShortcut(shortcuts.assisted)})`}
              >
                <Icon name="scroll" size={18} />{t('assistedCapture')}
                <span className="tag experimental-tag">{t('experimental')}</span>
                <kbd className="shortcut-badge" dir="ltr">{formatShortcut(shortcuts.assisted)}</kbd>
              </button>
            )}
            </div>
            <button
              type="button"
              className={!canCapture ? 'button primary' : 'button secondary'}
              onClick={() => fileInput.current?.click()}
              disabled={busy !== null}
            >
              <Icon name="plus" size={18} />{busy === 'file' ? '…' : t('uploadImage')}
            </button>
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              accept="image/png,image/jpeg"
              tabIndex={-1}
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                void chooseImage(file);
              }}
            />
          </div>
        )}
      </header>

      {!screenshotsReady ? (
        <div className="panel unavailable-panel">
          <span className="empty-icon"><Icon name="image" size={26} /></span>
          <h2>{t('storageUnavailable')}</h2>
          <p>{t('storageUnavailableHint')}</p>
        </div>
      ) : (
        <>
           <details className="library-help">
             <summary>{t('libraryHelp')}</summary>
             <p className="upload-hint">{canCapture ? t('uploadHint') : `${t('captureUnavailable')} ${t('uploadHint')}`}</p>
             <p className="upload-hint extension-hint">{t('extensionHint')}</p>
           </details>

          {preview && (
            <section ref={previewRef} className="preview-panel panel" aria-labelledby="preview-title" tabIndex={-1}>
              <div className="preview-copy">
                <span className="eyebrow">{t(busy === 'upload' ? 'captureSaving' : 'previewTitle')}</span>
                <h2 id="preview-title">{t('screenshotsTitle')}</h2>
                <p className="field-hint">{Math.ceil(preview.blob.size / 1024)} KB · PNG · {t('previewSaveModeNote')}</p>
              </div>
              <img src={preview.url} alt={t('previewAlt')} />
              <div className="preview-actions">
                <button type="button" className="button secondary" onClick={openPreviewEditor} disabled={busy !== null}>
                  <Icon name="edit" size={16} />{t('annotate')}
                </button>
                <button type="button" className="button ghost" onClick={discardPreview} disabled={busy === 'upload'}><Icon name="close" size={16} />{t('discard')}</button>
                <button type="button" className="button primary" onClick={() => void saveScreenshot()} disabled={busy !== null}>
                  <Icon name="check" size={16} />{busy === 'upload' ? '…' : t('saveAction')}
                </button>
              </div>
            </section>
          )}

          {(error || notice) && (
            <div className="library-notices">
              {error && <Notice kind="error">{t(error)}</Notice>}
              {notice && !error && <Notice kind="success">{t(notice)}</Notice>}
            </div>
          )}

          {items.length > 0 && (
            <div className="library-tools screenshot-tools">
              <FilterChips filter={filter} onChange={setFilter} counts={counts} t={t} />
              <button type="button" className="button ghost small refresh-button" onClick={() => void load(true)} disabled={refreshing || loading} aria-label={t('refresh')}>
                <Icon name="refresh" size={16} />{refreshing ? '…' : t('refresh')}
              </button>
            </div>
          )}

          {loading && !items.length ? (
            <LoadingBlock label={t('loading')} />
          ) : !items.length && !error ? (
            <EmptyState icon="image" title={t('emptyShotTitle')} hint={t('emptyShotHint')} />
          ) : filtered.length === 0 && items.length > 0 ? (
            <EmptyState icon="search" title={t('noShotResults')} hint={t('filterEmpty')} />
          ) : (
            <div className="shot-grid">
              {filtered.map(item => {
                const itemShares = shares.filter(share => share.item_id === item.id).length;
                return (
                  <article className="shot-card panel" key={item.id}>
                    <button type="button" className="shot-image-button" onClick={() => setSelectedId(item.id)} aria-label={`${t('openShotDetails')}: ${formatDate(item.created_at, lang)}`}>
                      <img src={item.url} alt={`${t('screenshotAlt')} · ${formatDate(item.created_at, lang, false)}`} loading="lazy" />
                    </button>
                    <div className="shot-foot">
                      <div className="item-meta">
                        <span>{formatDate(item.created_at, lang)}</span>
                        {item.expires_at && <span>{t('expiresOn', { date: formatDate(item.expires_at, lang) })}</span>}
                        {item.owner_id !== userId
                          ? <span className="tag shared-tag">{t('sharedWithYou')}</span>
                          : itemShares > 0 && <span className="tag shared-tag">{t('shared')} · {itemShares}</span>}
                      </div>
                      <div className="item-actions">
                        <button type="button" className="icon-button action-icon-button" onClick={() => void downloadItem(item)} disabled={busy !== null} aria-label={t(item.has_layers ? 'downloadAnnotated' : 'download')} title={t(item.has_layers ? 'downloadAnnotated' : 'download')}>
                          <Icon name="download" size={17} />
                        </button>
                        {item.has_layers && <button type="button" className="icon-button action-icon-button" onClick={() => void downloadItem(item, 'original')} disabled={busy !== null} aria-label={t('downloadOriginal')} title={t('downloadOriginal')}>
                          <Icon name="image" size={17} />
                        </button>}
                        {item.owner_id === userId && (
                          <>
                            <button type="button" className="icon-button action-icon-button" disabled={busy !== null} onClick={() => void openExistingEditor(item)} aria-label={t('annotate')} title={t('annotate')}>
                              <Icon name="edit" size={17} />
                            </button>
                            <button type="button" className="icon-button action-icon-button" disabled={busy !== null} onClick={() => void openExistingEditor(item, 'crop')} aria-label={t('toolCrop')} title={t('toolCrop')}>
                              <Icon name="crop" size={17} />
                            </button>
                          </>
                        )}
                        <button type="button" className="icon-button action-icon-button" aria-label={t('openShotDetails')} title={t('openShotDetails')} onClick={() => setSelectedId(item.id)}>
                          <Icon name="info" size={17} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      <Dialog open={!!selected} onClose={() => setSelectedId(null)} labelledBy="shot-details-title" variant="drawer" className="detail-drawer">
        {selected && (
          <>
            <div className="drawer-head">
              <div>
                <span className="eyebrow">{t('itemDetails')}</span>
                <h2 id="shot-details-title">{t('screenshotDetails')}</h2>
              </div>
              <button type="button" className="icon-button" onClick={() => setSelectedId(null)} aria-label={t('closeDetails')} data-autofocus>
                <Icon name="close" />
              </button>
            </div>
            <div className="drawer-body">
              <section className="detail-section">
                <img className="detail-image" src={selected.url} alt={`${t('screenshotAlt')} · ${formatDate(selected.created_at, lang, false)}`} />
                <div className="detail-facts">
                  <span>{formatDate(selected.created_at, lang)}</span>
                  <span>{selected.expires_at ? t('expiresOn', { date: formatDate(selected.expires_at, lang) }) : t('noExpiry')}</span>
                  {selected.owner_id !== userId && <span className="tag shared-tag">{t('sharedWithYou')}</span>}
                </div>
                <div className="screenshot-download-actions">
                  <button type="button" className="button secondary small" onClick={() => void downloadItem(selected)} disabled={busy !== null}>
                    <Icon name="download" size={16} />{t(selected.has_layers ? 'downloadAnnotated' : 'downloadImage')}
                  </button>
                  {selected.has_layers && <button type="button" className="button quiet small" onClick={() => void downloadItem(selected, 'original')} disabled={busy !== null}>
                    <Icon name="image" size={16} />{t('downloadOriginal')}
                  </button>}
                </div>
                {selected.has_layers && <p className="field-hint">{t('downloadOriginalHint')}</p>}
              </section>

              {selected.owner_id === userId && (
                <section className="detail-section">
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => void openExistingEditor(selected)}
                    disabled={busy !== null}
                   >
                     <Icon name="edit" size={16} />{busy === 'open' ? '…' : t('annotate')}
                   </button>
                    <button type="button" className="button secondary small" onClick={() => void openExistingEditor(selected, 'crop')} disabled={busy !== null}>
                      <Icon name="crop" size={16} />{t('toolCrop')}
                   </button>
                  <p className="field-hint">{t(saveMode === 'replace' ? 'replaceOriginalHint' : 'saveAsCopyHint')}</p>
                </section>
              )}

              {selected.owner_id !== userId && selected.has_layers && (
                <section className="detail-section">
                  <button type="button" className="button secondary small" onClick={() => void openExistingEditor(selected)} disabled={busy !== null}>
                    <Icon name="edit" size={16} />{busy === 'open' ? '…' : t('annotate')}
                  </button>
                  <p className="field-hint">{t('sharedLayersCopyHint')}</p>
                </section>
              )}

              {selected.owner_id === userId ? (
                <>
                  <SharePanel key={selected.id} kind="screenshot" itemId={selected.id} shares={shares} status={sharesStatus} recipients={recipients} onRefreshRecipients={recipients.refresh} onChanged={refreshShares} t={t} />
                  {selected.has_layers && <p className="field-hint">{t('layerSharingHint')}</p>}
                  <RetentionControl key={`retention-${selected.id}`} kind="screenshot" itemId={selected.id} expiresAt={selected.expires_at} lang={lang} onChanged={async () => { await loadRef.current(true); }} t={t} />
                  <section className="detail-section danger-zone">
                    <button type="button" className="button danger small" onClick={() => requestDelete(selected)}>
                      <Icon name="close" size={16} />{t('delete')}
                    </button>
                  </section>
                </>
              ) : (
                <p className="detail-hint shared-note">{t('sharedWithYou')}. {t('sharingHint')}</p>
              )}
            </div>
          </>
        )}
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        title={t('deleteShotTitle')}
        message={t('deleteShotHint')}
        confirmLabel={busy === 'delete' ? '…' : t('delete')}
        cancelLabel={t('cancel')}
        busy={busy === 'delete'}
        tone="danger"
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void deleteScreenshot()}
      />

      <ConfirmDialog
        open={!!replacePending}
        title={t('replaceConfirmTitle')}
        message={t('replaceConfirmHint')}
        confirmLabel={busy === 'replace' ? '…' : t('replaceOriginal')}
        cancelLabel={t('cancel')}
        busy={busy === 'replace'}
        tone="danger"
        onCancel={() => { if (busy !== 'replace') setReplacePending(null); }}
        onConfirm={() => void replaceScreenshot()}
      />

      <AnnotationEditor
        open={!!annotating}
        source={annotating?.source ?? null}
        initialLayers={annotating?.layers ?? null}
        initialTool={annotating?.initialTool}
        applyLabel={annotating?.item && saveMode === 'replace' ? 'replaceOriginal' : 'applyAnnotations'}
        applyHint={!annotating?.item ? 'previewSaveModeNote' : saveMode === 'replace' ? 'applyReplaceHint' : 'applyCopyHint'}
        onCancel={() => setAnnotating(null)}
        onApply={handleAnnotationApplied}
        t={t}
      />

      <AssistedCapture
        open={assistedOpen}
        onClose={() => setAssistedOpen(false)}
        onStitched={handleStitched}
        t={t}
      />
    </section>
  );
}
