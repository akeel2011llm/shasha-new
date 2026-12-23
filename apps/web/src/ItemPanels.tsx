import { useState, type FormEvent } from 'react';
import { normalizeEmail, validEmail, type Language } from '@shasha/shared';
import type { CopyKey, Translator } from './i18n';
import { formatDate, retainedUntil, sharesForItem, type RetentionChoice, type ShareRow } from './library';
import { supabase } from './auth';
import { Icon, LoadingBlock, Notice } from './ui';

export type SharesStatus = 'loading' | 'ready' | 'unavailable' | 'error';

function statusKey(status: ShareRow['recipient_status']): CopyKey {
  return status === 'suspended' ? 'pausedRecipient' : status;
}

export function SharePanel({ kind, itemId, shares, status, onChanged, t }: {
  kind: 'clipboard' | 'screenshot';
  itemId: string;
  shares: ShareRow[];
  status: SharesStatus;
  onChanged: () => Promise<void>;
  t: Translator;
}) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const itemShares = sharesForItem(shares, itemId);
  const paused = itemShares.some(share => share.recipient_status === 'suspended');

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
      setMessage({ kind: 'success', text: t(enable ? 'shareSuccess' : 'revokeSuccess', { email: recipient }) });
      if (enable) setEmail('');
    } catch {
      setMessage({ kind: 'error', text: t(enable ? 'shareError' : 'revokeError') });
    } finally {
      setBusy(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const recipient = normalizeEmail(email);
    if (!validEmail(recipient)) {
      setMessage({ kind: 'error', text: t('invalidRecipient') });
      return;
    }
    void updateShare(recipient, true);
  }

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
                      <button
                        type="button"
                        className="button ghost small"
                        disabled={busy !== null}
                        aria-label={t('removeAccess', { email: share.recipient_email })}
                        onClick={() => void updateShare(share.recipient_email, false)}
                      >
                        {busy === `remove:${share.recipient_email}` ? '…' : t('revoke')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
      {paused && <p className="field-hint">{t('pausedRecipientHint')}</p>}
      {status === 'error' && itemShares.length > 0 && <p className="field-hint">{t('sharesLoadError')}</p>}

      <form className="share-form" onSubmit={submit} noValidate>
        <label htmlFor={`recipient-${kind}-${itemId}`}>{t('shareWith')}</label>
        <div className="inline-field">
          <input
            id={`recipient-${kind}-${itemId}`}
            type="email"
            dir="ltr"
            inputMode="email"
            autoComplete="off"
            maxLength={254}
            placeholder="name@example.com"
            value={email}
            onChange={event => setEmail(event.target.value)}
            disabled={busy !== null}
          />
          <button type="submit" className="button primary" disabled={busy !== null || !email.trim()}>
            {busy === 'add' ? '…' : t('share')}
          </button>
        </div>
        <p className="field-hint">{t('shareLimitHint')}</p>
      </form>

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
