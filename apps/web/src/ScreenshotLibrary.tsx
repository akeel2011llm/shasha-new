import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Language } from '@shasha/shared';
import { supabase } from './auth';
import { captureStill } from './capture';
import type { CopyKey, Translator } from './i18n';
import {
  filterLibraryItems, formatDate, LIBRARY_POLL_MS, SCREENSHOT_MAX_BYTES, sharedByMe,
  type AnnotationSaveMode, type LibraryFilter, type ScreenshotItem, type ScreenshotPreview, type ShareRow,
} from './library';
import { RetentionControl, SharePanel, useRecipientDirectory, type SharesStatus } from './ItemPanels';
import { AnnotationEditor, type AnnotationResult } from './AnnotationEditor';
import { AssistedCapture } from './AssistedCapture';
import { ConfirmDialog, Dialog, EmptyState, FilterChips, Icon, LoadingBlock, Notice } from './ui';

const screenshotsReady = import.meta.env.VITE_SCREENSHOT_READY === 'true';

export function ScreenshotLibrary({ lang, userId, t, saveMode, incomingImport, onImportHandled }: {
  lang: Language;
  userId: string;
  t: Translator;
  saveMode: AnnotationSaveMode;
  incomingImport: Blob | null;
  onImportHandled: () => void;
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
  const [busy, setBusy] = useState<'capture' | 'file' | 'upload' | 'delete' | 'open' | 'replace' | null>(null);
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [annotating, setAnnotating] = useState<{ source: Blob; item?: ScreenshotPreview } | null>(null);
  const [replacePending, setReplacePending] = useState<{ item: ScreenshotPreview; blob: Blob } | null>(null);
  const [assistedOpen, setAssistedOpen] = useState(false);

  const itemsRef = useRef<Map<string, ScreenshotPreview>>(new Map());
  const refreshIds = useRef<Set<string>>(new Set());
  const handledImport = useRef<Blob | null>(null);
  const pendingId = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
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
        .select('id,owner_id,object_path,created_at,expires_at')
        .order('created_at', { ascending: false })
        .limit(100);
      if (rows.error) throw rows.error;
      if (!mounted.current) return;
      const incoming = rows.data as ScreenshotItem[];
      const cached = itemsRef.current;
      // Rows replaced in place keep the same object path, so they are marked
      // for a forced re-download while the new metadata is being loaded.
      const forced = refreshIds.current;
      refreshIds.current = new Set();
      consumedForced = forced;
      const needed = incoming.filter(row => {
        const previous = cached.get(row.id);
        return forced.has(row.id) || !previous || previous.object_path !== row.object_path;
      });
      const created: string[] = [];
      const outcomes = await Promise.allSettled(needed.map(async row => {
        const file = await supabase!.storage.from('shasha-media').download(row.object_path);
        if (file.error || !file.data) throw new Error('Download unavailable');
        const url = URL.createObjectURL(file.data);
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
        if (previous && previous.object_path === row.object_path && !forced.has(row.id)) {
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

  // A scrolling capture handed over by the desktop extension becomes an
  // unsaved preview; nothing is uploaded until the owner presses Save.
  useEffect(() => {
    if (!incomingImport || handledImport.current === incomingImport) return;
    if (screenshotsReady && busy) return;
    handledImport.current = incomingImport;
    if (!screenshotsReady) {
      onImportHandled();
      return;
    }
    if (incomingImport.size > SCREENSHOT_MAX_BYTES) {
      setError('importTooLarge');
      onImportHandled();
      return;
    }
    pendingId.current = crypto.randomUUID();
    setPreview({ blob: incomingImport, url: URL.createObjectURL(incomingImport) });
    setError(null);
    setNotice('importReady');
    onImportHandled();
  }, [incomingImport, busy, onImportHandled]);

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
  const canCapture = typeof navigator.mediaDevices?.getDisplayMedia === 'function';

  function showPreview(blob: Blob) {
    pendingId.current = crypto.randomUUID();
    setPreview({ blob, url: URL.createObjectURL(blob) });
  }

  function openPreviewEditor() {
    if (!preview || busy) return;
    setError(null);
    setNotice(null);
    setAnnotating({ source: preview.blob });
  }

  async function openExistingEditor(item: ScreenshotPreview) {
    if (item.owner_id !== userId || busy) return;
    setBusy('open');
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(item.url);
      if (!response.ok) throw new Error('download');
      const blob = await response.blob();
      setAnnotating({ source: blob, item });
      setSelectedId(null);
    } catch {
      setError('loadError');
    } finally {
      setBusy(null);
    }
  }

  function handleAnnotationApplied(result: AnnotationResult) {
    const target = annotating?.item;
    setAnnotating(null);
    if (target && saveMode === 'replace') {
      setReplacePending({ item: target, blob: result.blob });
      return;
    }
    showPreview(result.blob);
    setSelectedId(null);
    setError(null);
    setNotice('annotatedReady');
  }

  async function replaceScreenshot() {
    if (!screenshotsReady || !supabase || !replacePending || busy) return;
    setBusy('replace');
    setError(null);
    setNotice(null);
    const { item, blob } = replacePending;
    try {
      const result = await supabase.functions.invoke('screenshot-upload', {
        body: blob,
        headers: { 'x-item-id': item.id, 'x-replace': 'true', 'Content-Type': 'application/octet-stream' },
      });
      if (result.error || result.data?.id !== item.id || result.data?.replaced !== true) throw new Error('Replace failed');
      refreshIds.current.add(item.id);
      setReplacePending(null);
      setSelectedId(null);
      setNotice('shotReplaced');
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

  async function saveScreenshot() {
    if (!screenshotsReady || !supabase || !preview || !pendingId.current || busy) return;
    setBusy('upload');
    setError(null);
    setNotice(null);
    try {
      const result = await supabase.functions.invoke('screenshot-upload', {
        body: preview.blob,
        headers: { 'x-item-id': pendingId.current, 'Content-Type': 'application/octet-stream' },
      });
      if (result.error || result.data?.id !== pendingId.current) throw new Error('Upload failed');
      pendingId.current = null;
      setPreview(null);
      setNotice('shotSaved');
      await loadRef.current(true);
    } catch {
      setError('uploadError');
    } finally {
      setBusy(null);
    }
  }

  function discardPreview() {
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
              <button type="button" className="button primary" onClick={() => void capture()} disabled={busy !== null}>
                <Icon name="image" size={18} />{busy === 'capture' ? '…' : t('capture')}
              </button>
            )}
            {canCapture && (
              <button type="button" className="button secondary" onClick={() => setAssistedOpen(true)} disabled={busy !== null}>
                <Icon name="scroll" size={18} />{t('assistedCapture')}
                <span className="tag experimental-tag">{t('experimental')}</span>
              </button>
            )}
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
          <p className="upload-hint">{canCapture ? t('uploadHint') : `${t('captureUnavailable')} ${t('uploadHint')}`}</p>
          <p className="upload-hint extension-hint">{t('extensionHint')}</p>

          {preview && (
            <section className="preview-panel panel" aria-labelledby="preview-title">
              <div className="preview-copy">
                <span className="eyebrow">{t('previewTitle')}</span>
                <h2 id="preview-title">{t('screenshotsTitle')}</h2>
                <p className="field-hint">{Math.ceil(preview.blob.size / 1024)} KB · PNG · {t('previewSaveModeNote')}</p>
              </div>
              <img src={preview.url} alt={t('previewAlt')} />
              <div className="preview-actions">
                <button type="button" className="button secondary" onClick={openPreviewEditor} disabled={busy !== null}>
                  <Icon name="edit" size={16} />{t('annotatePreview')}
                </button>
                <button type="button" className="button ghost" onClick={discardPreview} disabled={busy === 'upload'}>{t('discard')}</button>
                <button type="button" className="button primary" onClick={() => void saveScreenshot()} disabled={busy !== null}>
                  {busy === 'upload' ? '…' : t('saveScreenshot')}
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
                        <a className="button quiet small" href={item.url} download={`shasha-${item.id}.png`}>
                          <Icon name="download" size={16} />{t('download')}
                        </a>
                        <button type="button" className="button secondary small" aria-label={t('openShotDetails')} onClick={() => setSelectedId(item.id)}>
                          {t('details')}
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
                <a className="button secondary small" href={selected.url} download={`shasha-${selected.id}.png`}>
                  <Icon name="download" size={16} />{t('downloadImage')}
                </a>
              </section>

              {selected.owner_id === userId && (
                <section className="detail-section">
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => void openExistingEditor(selected)}
                    disabled={busy !== null}
                  >
                    <Icon name="edit" size={16} />{busy === 'open' ? '…' : t('annotate')}
                  </button>
                  <p className="field-hint">{t(saveMode === 'replace' ? 'replaceOriginalHint' : 'saveAsCopyHint')}</p>
                </section>
              )}

              {selected.owner_id === userId ? (
                <>
                  <SharePanel key={selected.id} kind="screenshot" itemId={selected.id} shares={shares} status={sharesStatus} recipients={recipients} onRefreshRecipients={recipients.refresh} onChanged={refreshShares} t={t} />
                  <RetentionControl key={`retention-${selected.id}`} kind="screenshot" itemId={selected.id} expiresAt={selected.expires_at} lang={lang} onChanged={async () => { await loadRef.current(true); }} t={t} />
                  <section className="detail-section danger-zone">
                    <button type="button" className="button danger" onClick={() => requestDelete(selected)}>
                      {t('deleteScreenshot')}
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
