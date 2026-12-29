import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Language } from '@shasha/shared';
import { supabase } from './auth';
import type { CopyKey, Translator } from './i18n';
import {
  encodedLength, filterLibraryItems, formatDate, LIBRARY_POLL_MS, sharedByMe, summarizeDiff,
  TEXT_MAX_BYTES, type LibraryFilter, type ShareRow, type TextItem, type TextMeta,
} from './library';
import { SharePanel, RetentionControl, useRecipientDirectory, type SharesStatus } from './ItemPanels';
import { ConfirmDialog, Dialog, EmptyState, FilterChips, Icon, LoadingBlock, Notice } from './ui';

export function ClipboardLibrary({ lang, userId, t }: { lang: Language; userId: string; t: Translator }) {
  const [items, setItems] = useState<TextItem[]>([]);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [sharesStatus, setSharesStatus] = useState<SharesStatus>('loading');
  const recipients = useRecipientDirectory();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<CopyKey | null>(null);
  const [notice, setNotice] = useState<CopyKey | null>(null);
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [search, setSearch] = useState('');
  const [composerOpen, setComposerOpen] = useState(true);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const itemsRef = useRef<Map<string, TextItem>>(new Map());
  const pending = useRef<{ id: string; value: string } | null>(null);
  const mounted = useRef(true);
  const initialized = useRef(false);
  const inFlight = useRef(false);
  const reloadAgain = useRef(false);
  const sharesRequest = useRef(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const newTextRef = useRef<HTMLButtonElement>(null);
  const wasComposerOpen = useRef(composerOpen);
  const loadRef = useRef<(quiet?: boolean) => Promise<void>>(async () => {});

  const refreshShares = useCallback(async () => {
    if (!supabase) return;
    const request = ++sharesRequest.current;
    try {
      const result = await supabase.rpc('list_clipboard_shares');
      if (!mounted.current || request !== sharesRequest.current) return;
      if (result.error) {
        const unavailable = result.error.code === 'PGRST202' || /list_clipboard_shares/.test(result.error.message);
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
    if (!supabase) return;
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
    try {
      const metadata = await supabase
        .from('clipboard_items')
        .select('id,owner_id,created_at,expires_at')
        .order('created_at', { ascending: false })
        .limit(500);
      if (metadata.error) throw metadata.error;
      if (!mounted.current) return;
      const incoming = metadata.data as TextMeta[];
      const diff = summarizeDiff<TextMeta>(itemsRef.current, incoming);
      const fetched = new Map<string, string>();
      // Keep request URLs small by loading bodies in batches; unchanged items
      // are never re-fetched.
      for (let offset = 0; offset < diff.needsContent.length; offset += CONTENT_BATCH) {
        const ids = diff.needsContent.slice(offset, offset + CONTENT_BATCH);
        const content = await supabase.from('clipboard_items').select('id,content').in('id', ids);
        if (content.error) throw content.error;
        if (!mounted.current) return;
        for (const row of content.data as { id: string; content: string }[]) fetched.set(row.id, row.content);
      }
      const next: TextItem[] = [];
      const map = new Map<string, TextItem>();
      for (const meta of incoming) {
        const previous = itemsRef.current.get(meta.id);
        const text = previous && !diff.needsContent.includes(meta.id) ? previous.content : fetched.get(meta.id);
        if (text === undefined) continue;
        const item = { ...meta, content: text };
        next.push(item);
        map.set(item.id, item);
      }
      itemsRef.current = map;
      setItems(next);
      setError(null);
      if (!initialized.current) {
        initialized.current = true;
        if (next.length) setComposerOpen(false);
      }
      await refreshShares();
    } catch {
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
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) void load(true);
    }, LIBRARY_POLL_MS);
    const refresh = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void load(true);
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('shasha-clipboard-saved', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('shasha-clipboard-saved', refresh);
      document.removeEventListener('visibilitychange', refresh);
      itemsRef.current.clear();
    };
  }, [load, userId]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (composerOpen) composerRef.current?.focus({ preventScroll: true });
    else if (wasComposerOpen.current) newTextRef.current?.focus({ preventScroll: true });
    wasComposerOpen.current = composerOpen;
  }, [composerOpen]);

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
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return filterLibraryItems(items, filter, userId, outgoing)
      .filter(item => !term || item.content.toLocaleLowerCase().includes(term));
  }, [filter, items, outgoing, search, userId]);

  const selected = selectedId ? items.find(item => item.id === selectedId) : undefined;
  const deleteTarget = deleteId ? items.find(item => item.id === deleteId) : undefined;
  const bytes = encodedLength(value);
  const tooLarge = bytes > TEXT_MAX_BYTES;

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!supabase || !value || tooLarge || busy) return;
    setBusy('save');
    setError(null);
    setNotice(null);
    if (!pending.current || pending.current.value !== value) {
      pending.current = { id: crypto.randomUUID(), value };
    }
    try {
      const result = await supabase.rpc('save_clipboard', { item_id: pending.current.id, item_content: value });
      if (result.error) throw result.error;
      pending.current = null;
      setValue('');
      if (itemsRef.current.size > 0) setComposerOpen(false);
      setNotice('textSaved');
      await loadRef.current(true);
    } catch {
      setError('saveError');
    } finally {
      setBusy(null);
    }
  }

  async function copyText(content: string) {
    setError(null);
    try {
      await navigator.clipboard.writeText(content);
      setNotice('copied');
    } catch {
      setError('copyError');
    }
  }

  function requestDelete(id: string) {
    setSelectedId(null);
    window.setTimeout(() => setDeleteId(id), 0);
  }

  async function deleteItem() {
    if (!supabase || !deleteId || busy) return;
    setBusy('delete');
    setError(null);
    try {
      const result = await supabase.from('clipboard_items').delete().eq('id', deleteId).select('id');
      if (result.error || result.data.length !== 1) throw new Error('Delete was not accepted');
      itemsRef.current.delete(deleteId);
      setItems(current => current.filter(item => item.id !== deleteId));
      setDeleteId(null);
      setNotice('textDeleted');
      void loadRef.current(true);
    } catch {
      setError('deleteError');
      setDeleteId(null);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="library-view" aria-labelledby="text-library-title">
      <header className="view-head">
        <div>
          <h1 id="text-library-title">{t('clipboardTitle')}</h1>
          <p>{t('clipboardHint')}</p>
        </div>
        {!composerOpen && (
          <button ref={newTextRef} type="button" className="button primary" onClick={() => setComposerOpen(true)}>
            <Icon name="plus" size={18} />{t('newText')}
          </button>
        )}
      </header>

      {composerOpen && (
        <form className="composer panel" onSubmit={save}>
          <label className="sr-only" htmlFor="new-text">{t('placeholder')}</label>
          <textarea
            ref={composerRef}
            id="new-text"
            rows={valuesRows(value)}
            placeholder={t('placeholder')}
            value={value}
            onChange={event => setValue(event.target.value)}
            disabled={busy === 'save'}
          />
          <div className="composer-foot">
            <p className={tooLarge ? 'field-hint error-text' : 'field-hint'}>
              {tooLarge ? t('textTooLarge') : t('textLimit')}
            </p>
            <div className="composer-actions">
              {items.length > 0 && (
                <button type="button" className="button ghost" onClick={() => { setComposerOpen(false); setValue(''); }} disabled={busy === 'save'}>
                  {t('cancel')}
                </button>
              )}
              <button type="submit" className="button primary" disabled={busy === 'save' || !value || tooLarge}>
                {busy === 'save' ? '…' : t('saveText')}
              </button>
            </div>
          </div>
        </form>
      )}

      {(error || notice) && (
        <div className="library-notices">
          {error && <Notice kind="error">{t(error)}</Notice>}
          {notice && !error && <Notice kind="success">{t(notice)}</Notice>}
        </div>
      )}

      {items.length > 0 && (
        <div className="library-tools">
          <div className="search-field">
            <Icon name="search" size={18} />
            <label className="sr-only" htmlFor="text-search">{t('searchText')}</label>
            <input
              id="text-search"
              type="search"
              placeholder={t('searchText')}
              value={search}
              onChange={event => setSearch(event.target.value)}
              maxLength={200}
            />
          </div>
          <FilterChips filter={filter} onChange={setFilter} counts={counts} t={t} />
          <button type="button" className="button ghost small refresh-button" onClick={() => void load(true)} disabled={refreshing || loading} aria-label={t('refresh')}>
            <Icon name="refresh" size={16} />{refreshing ? '…' : t('refresh')}
          </button>
        </div>
      )}

      {loading && !items.length ? (
        <LoadingBlock label={t('loading')} />
      ) : !items.length && !error ? (
        <EmptyState icon="text" title={t('emptyTextTitle')} hint={t('emptyTextHint')} />
      ) : filtered.length === 0 && items.length > 0 ? (
        <EmptyState
          icon="search"
          title={search.trim() ? t('noTextResults') : t('filterEmpty')}
          hint={search.trim() ? t('searchText') : t('clipboardHint')}
          action={search.trim() ? <button type="button" className="button secondary" onClick={() => setSearch('')}>{t('all')}</button> : undefined}
        />
      ) : (
        <div className="text-list">
          {filtered.map(item => {
            const itemShares = shares.filter(share => share.item_id === item.id).length;
            return (
              <article className="text-item panel" key={item.id}>
                <p className="text-preview">{item.content}</p>
                <div className="item-foot">
                  <div className="item-meta">
                    <span>{formatDate(item.created_at, lang)}</span>
                    {item.expires_at && <span>{t('expiresOn', { date: formatDate(item.expires_at, lang) })}</span>}
                    {item.owner_id !== userId
                      ? <span className="tag shared-tag">{t('sharedWithYou')}</span>
                      : itemShares > 0 && <span className="tag shared-tag">{t('shared')} · {itemShares}</span>}
                  </div>
                  <div className="item-actions">
                    <button type="button" className="button quiet small" onClick={() => void copyText(item.content)}>
                      <Icon name="copy" size={16} />{t('copy')}
                    </button>
                    <button
                      type="button"
                      className="button secondary small"
                      aria-label={t('openTextDetails')}
                      onClick={() => setSelectedId(item.id)}
                    >
                      {t('details')}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog open={!!selected} onClose={() => setSelectedId(null)} labelledBy="text-details-title" variant="drawer" className="detail-drawer">
        {selected && (
          <>
            <div className="drawer-head">
              <div>
                <span className="eyebrow">{t('itemDetails')}</span>
                <h2 id="text-details-title">{t('textDetails')}</h2>
              </div>
              <button type="button" className="icon-button" onClick={() => setSelectedId(null)} aria-label={t('closeDetails')} data-autofocus>
                <Icon name="close" />
              </button>
            </div>
            <div className="drawer-body">
              <section className="detail-section">
                <div className="detail-section-head">
                  <h3>{t('clipboardTitle')}</h3>
                  <button type="button" className="button quiet small" onClick={() => void copyText(selected.content)}>
                    <Icon name="copy" size={16} />{t('copy')}
                  </button>
                </div>
                <pre className="full-text" dir="auto">{selected.content}</pre>
                <div className="detail-facts">
                  <span>{formatDate(selected.created_at, lang)}</span>
                  <span>{selected.expires_at ? t('expiresOn', { date: formatDate(selected.expires_at, lang) }) : t('noExpiry')}</span>
                  {selected.owner_id !== userId && <span className="tag shared-tag">{t('sharedWithYou')}</span>}
                </div>
              </section>

              {selected.owner_id === userId ? (
                <>
                  <SharePanel key={selected.id} kind="clipboard" itemId={selected.id} shares={shares} status={sharesStatus} recipients={recipients} onRefreshRecipients={recipients.refresh} onChanged={refreshShares} t={t} />
                  <RetentionControl key={`retention-${selected.id}`} kind="clipboard" itemId={selected.id} expiresAt={selected.expires_at} lang={lang} onChanged={async () => { await loadRef.current(true); }} t={t} />
                  <section className="detail-section danger-zone">
                    <button type="button" className="button danger" onClick={() => requestDelete(selected.id)}>
                      {t('deleteText')}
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
        title={t('deleteTextTitle')}
        message={deleteTarget ? `${t('deleteTextHint')}\n\n${deleteTarget.content.slice(0, 180)}${deleteTarget.content.length > 180 ? '…' : ''}` : t('deleteTextHint')}
        confirmLabel={busy === 'delete' ? '…' : t('delete')}
        cancelLabel={t('cancel')}
        busy={busy === 'delete'}
        tone="danger"
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void deleteItem()}
      />
    </section>
  );
}

const CONTENT_BATCH = 100;

function valuesRows(value: string): number {
  const lines = value.split('\n').length;
  return Math.min(10, Math.max(4, lines));
}
