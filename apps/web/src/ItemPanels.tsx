import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Language } from '@shasha/shared';
import type { CopyKey, Translator } from './i18n';
import { formatDate, recipientOptions, retainedUntil, sharesForItem, type RetentionChoice, type ShareRow } from './library';
import { supabase } from './auth';
import { Icon, LoadingBlock, Notice } from './ui';

export type SharesStatus = 'loading' | 'ready' | 'unavailable' | 'error';
export type RecipientDirectory = {
  emails: string[];
  status: SharesStatus;
  refresh: () => Promise<void>;
};

const MAX_SHARE_RECIPIENTS = 25;

// Loads the server-filtered directory of approved, email-verified accounts
// (excluding the caller). Failures never block viewing existing shares.
export function useRecipientDirectory(): RecipientDirectory {
  const [emails, setEmails] = useState<string[]>([]);
  const [status, setStatus] = useState<SharesStatus>('loading');
  const mounted = useRef(true);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    if (!supabase) return;
    const current = ++request.current;
    try {
      const result = await supabase.rpc('list_share_recipients');
      if (!mounted.current || current !== request.current) return;
      if (result.error) {
        const unavailable = result.error.code === 'PGRST202' || /list_share_recipients/.test(result.error.message);
        setStatus(unavailable ? 'unavailable' : 'error');
        return;
      }
      const rows = (result.data ?? []) as { email?: unknown }[];
      setEmails(rows.map(row => typeof row.email === 'string' ? row.email : '').filter(Boolean));
      setStatus('ready');
    } catch {
      if (mounted.current && current === request.current) setStatus('error');
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; };
  }, [refresh]);

  return { emails, status, refresh };
}

function statusKey(status: ShareRow['recipient_status']): CopyKey {
  return status === 'suspended' ? 'pausedRecipient' : status;
}

export function SharePanel({ kind, itemId, shares, status, recipients, onRefreshRecipients, onChanged, layered = false, t }: {
  kind: 'clipboard' | 'screenshot';
  itemId: string;
  shares: ShareRow[];
  status: SharesStatus;
  recipients: RecipientDirectory;
  onRefreshRecipients: () => Promise<void>;
  onChanged: () => Promise<void>;
  layered?: boolean;
  t: Translator;
}) {
  const [selected, setSelected] = useState('');
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const itemShares = sharesForItem(shares, itemId);
  const paused = itemShares.some(share => share.recipient_status === 'suspended');
  const sharedEmails = itemShares.map(share => share.recipient_email);
  const available = recipientOptions(recipients.emails, sharedEmails);
  const visible = recipientOptions(recipients.emails, sharedEmails, filter);
  const atLimit = itemShares.length >= MAX_SHARE_RECIPIENTS;

  useEffect(() => {
    if (selected && !available.includes(selected)) setSelected('');
    // Re-run only when the available list or selection changes.
  }, [available, selected]);

  async function updateShare(recipient: string, enable: boolean) {
    if (!supabase || busy) return;
    const actionKey = enable ? 'add' : `remove:${recipient}`;
    setBusy(actionKey);
    setMessage(null);
    try {
      const rpc = kind === 'clipboard' ? 'manage_clipboard_share' : 'manage_screenshot_share';
      const result = await supabase.rpc(rpc, { target: itemId, recipient_email: recipient, enable_share: enable });
      if (result.error || result.data !== true) throw result.error ?? new Error('Share request was not accepted');
      await onChanged();
      if (enable) {
        setSelected('');
        setFilter('');
      }
      setMessage({ kind: 'success', text: t(enable ? 'shareSuccess' : 'revokeSuccess', { email: recipient }) });
    } catch {
      setMessage({ kind: 'error', text: t(enable ? 'shareError' : 'revokeError') });
    } finally {
      setBusy(null);
    }
  }

  async function updateLayerShare(recipient: string, allow: boolean) {
    if (!supabase || busy || kind !== 'screenshot' || !layered) return;
    setBusy(`layers:${recipient}`);
    setMessage(null);
    try {
      const result = await supabase.rpc('set_screenshot_layer_share', {
        target: itemId, recipient_email: recipient, allow_layers: allow,
      });
      if (result.error || result.data !== true) throw result.error ?? new Error('Layer share was not accepted');
      await onChanged();
      setMessage({ kind: 'success', text: t(allow ? 'layerShareEnabled' : 'layerShareDisabled') });
    } catch {
      setMessage({ kind: 'error', text: t('layerShareError') });
    } finally {
      setBusy(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !available.includes(selected) || atLimit) return;
    void updateShare(selected, true);
  }

  const listId = `recipient-options-${kind}-${itemId}`;

  return (
    <section className="detail-section" aria-labelledby={`sharing-${kind}-${itemId}`}>
      <div className="detail-section-head">
        <h3 id={`sharing-${kind}-${itemId}`}>{t('sharing')}</h3>
        <span className="detail-count">{itemShares.length}</span>
      </div>
      <p className="detail-hint">{t('sharingHint')}</p>

      {status === 'loading' && !itemShares.length
        ? <LoadingBlock label={t('sharesLoading')} />
        : status === 'unavailable' && !itemShares.length
          ? <Notice>{t('listUnavailable')}</Notice>
          : status === 'error' && !itemShares.length
            ? <Notice kind="error">{t('sharesLoadError')}</Notice>
            : itemShares.length === 0
              ? <p className="share-empty">{t('noShares')}</p>
              : (
                <ul className="share-list">
                  {itemShares.map(share => (
                    <li key={share.recipient_email}>
                      <div className="share-person">
                        <span className="share-avatar" aria-hidden="true">{share.recipient_email.slice(0, 1).toUpperCase()}</span>
                        <div>
                          <strong dir="ltr">{share.recipient_email}</strong>
                          <span className={share.recipient_status === 'suspended' ? 'share-status paused' : 'share-status'}>
                            {t(statusKey(share.recipient_status))}
                          </span>
                        </div>
                      </div>
                      <div className="share-actions">
                        {kind === 'screenshot' && layered && (
                          <button type="button" className="button ghost small"
                            disabled={busy !== null || (share.recipient_status !== 'approved' && !share.share_layers)}
                            aria-pressed={!!share.share_layers}
                            aria-label={t('toggleLayerShareFor', { email: share.recipient_email })}
                            onClick={() => void updateLayerShare(share.recipient_email, !share.share_layers)}>
                            {busy === `layers:${share.recipient_email}` ? '…' : t(share.share_layers ? 'layerShareOn' : 'layerShareOff')}
                          </button>
                        )}
                        <button
                          type="button"
                          className="button ghost small"
                          disabled={busy !== null}
                          aria-label={t('removeAccess', { email: share.recipient_email })}
                          onClick={() => void updateShare(share.recipient_email, false)}
                        >
                          {busy === `remove:${share.recipient_email}` ? '…' : t('revoke')}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
      {paused && <p className="field-hint">{t('pausedRecipientHint')}</p>}
      {status === 'error' && itemShares.length > 0 && <p className="field-hint">{t('sharesLoadError')}</p>}
      {kind === 'screenshot' && layered && <p className="field-hint">{t('layerSharingHint')}</p>}

      <div className="share-picker">
        {recipients.status === 'loading'
          ? <LoadingBlock label={t('recipientsLoading')} />
          : recipients.status !== 'ready'
            ? (
              <div className="share-directory-state">
                <Notice kind={recipients.status === 'error' ? 'error' : 'info'}>
                  {t(recipients.status === 'error' ? 'recipientsError' : 'recipientsUnavailable')}
                </Notice>
                {recipients.status === 'error' && (
                  <button type="button" className="button secondary small" onClick={() => void onRefreshRecipients()}>
                    {t('retry')}
                  </button>
                )}
              </div>
            )
            : atLimit
              ? <Notice>{t('shareLimitReached')}</Notice>
              : recipients.emails.length === 0
                ? <Notice>{t('noRecipientsAvailable')}</Notice>
                : available.length === 0
                  ? <Notice>{t('allRecipientsAdded')}</Notice>
                  : (
                    <form className="share-form" onSubmit={submit} noValidate>
                      <label htmlFor={`recipient-filter-${kind}-${itemId}`}>{t('sharePickerFilter')}</label>
                      <input
                        id={`recipient-filter-${kind}-${itemId}`}
                        type="search"
                        autoComplete="off"
                        maxLength={100}
                        placeholder={t('search')}
                        value={filter}
                        onChange={event => setFilter(event.target.value)}
                        disabled={busy !== null}
                      />
                      <label htmlFor={`recipient-${kind}-${itemId}`}>{t('sharePickerLabel')}</label>
                      <div className="inline-field">
                        <select
                          id={`recipient-${kind}-${itemId}`}
                          value={selected}
                          onChange={event => setSelected(event.target.value)}
                          disabled={busy !== null || !visible.length}
                          aria-describedby={listId}
                        >
                          <option value="">{t('sharePickerPlaceholder')}</option>
                          {visible.map(email => <option key={email} value={email}>{email}</option>)}
                        </select>
                        <button type="submit" className="button primary" disabled={busy !== null || !selected}>
                          {busy === 'add' ? '…' : t('share')}
                        </button>
                      </div>
                      {filter.trim() && !visible.length && <p className="field-hint">{t('noMatchingRecipients')}</p>}
                      <p id={listId} className="field-hint">{t('sharePickerHint')}</p>
                      <p className="field-hint">{t('shareLimitHint')}</p>
                    </form>
                  )}
      </div>

      {message && <Notice kind={message.kind}>{message.text}</Notice>}
    </section>
  );
}

const retentionChoices: RetentionChoice[] = ['forever', '1d', '7d'];
const retentionLabels: Record<RetentionChoice, CopyKey> = {
  forever: 'forever', '1d': 'oneDay', '7d': 'sevenDays',
};

export function RetentionControl({ kind, itemId, expiresAt, lang, onChanged, t }: {
  kind: 'clipboard' | 'screenshot';
  itemId: string;
  expiresAt: string | null;
  lang: Language;
  onChanged: () => Promise<void>;
  t: Translator;
}) {
  const [busy, setBusy] = useState<RetentionChoice | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  async function choose(choice: RetentionChoice) {
    if (!supabase || busy) return;
    setBusy(choice);
    setMessage(null);
    try {
      const rpc = kind === 'clipboard' ? 'set_clipboard_expiry' : 'set_screenshot_expiry';
      const result = await supabase.rpc(rpc, { target: itemId, expiry: retainedUntil(choice) });
      if (result.error || result.data !== true) throw result.error ?? new Error('Retention update was not accepted');
      await onChanged();
      setMessage({ kind: 'success', text: t('retentionUpdated') });
    } catch {
      setMessage({ kind: 'error', text: t('retentionError') });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="detail-section" aria-labelledby={`retention-${kind}-${itemId}`}>
      <h3 id={`retention-${kind}-${itemId}`}>{t('retention')}</h3>
      <p className="detail-hint">{t('retentionHint')}</p>
      <div className="current-retention">
        <span>{t('retentionNow')}</span>
        <strong>{expiresAt ? t('expiresOn', { date: formatDate(expiresAt, lang) }) : t('noExpiry')}</strong>
        {!expiresAt && <small>{t('noExpiryHint')}</small>}
      </div>
      <span className="field-label">{t('setRetention')}</span>
      <div className="choice-buttons" role="group" aria-label={t('setRetention')}>
        {retentionChoices.map(choice => (
          <button
            key={choice}
            type="button"
            className={`choice-button ${choice === 'forever' && expiresAt === null ? 'active' : ''}`}
            disabled={busy !== null || (choice === 'forever' && expiresAt === null)}
            aria-pressed={choice === 'forever' && expiresAt === null}
            onClick={() => void choose(choice)}
          >
            {busy === choice ? '…' : t(retentionLabels[choice])}
          </button>
        ))}
      </div>
      <p className="field-hint">{t('cleanupNote')}</p>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
    </section>
  );
}
