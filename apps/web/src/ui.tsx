import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CopyKey, Translator } from './i18n';
import { libraryFilters, type LibraryFilter } from './library';
import { BuildIndicator } from './BuildIndicator';

export type IconName =
  | 'text' | 'image' | 'account' | 'shield' | 'close' | 'plus'
  | 'copy' | 'download' | 'search' | 'lock' | 'check' | 'refresh'
  | 'scroll' | 'edit' | 'crop' | 'info' | 'menu' | 'sun' | 'moon' | 'logout';

const iconPaths: Record<IconName, ReactNode> = {
  text: <><path d="M5 6h14M5 11h14M5 16h9" /></>,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m5 17 4.3-4.2 2.9 2.7 2.4-2.2L19 17" /></>,
  account: <><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.8-3.5 3.4-5.3 7-5.3s6.2 1.8 7 5.3" /></>,
  shield: <><path d="M12 3.5 19 6v5.2c0 4.3-2.7 7.6-7 9.3-4.3-1.7-7-5-7-9.3V6l7-2.5Z" /><path d="m9 12 2 2 4-4.3" /></>,
  close: <><path d="m6 6 12 12M18 6 6 18" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6.7a1.7 1.7 0 0 0-1.7-1.7H6.7A1.7 1.7 0 0 0 5 6.7v7.1a1.7 1.7 0 0 0 1.7 1.7h1.8" /></>,
  download: <><path d="M12 4v11m0 0 4-4m-4 4-4-4M5 19.5h14" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.3" /><path d="m15.5 15.5 4.5 4.5" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2.2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>,
  check: <><path d="m5 12.5 4.5 4.5L19 7.5" /></>,
  refresh: <><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8m0-4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4" /></>,
  scroll: <><rect x="7" y="3.5" width="10" height="17" rx="2" /><path d="M12 7v7m0 0-2.2-2.2M12 14l2.2-2.2M4 8v8M20 8v8" /></>,
  edit: <><path d="M4 20h4.2L19.3 8.9a2.1 2.1 0 0 0-3-3L5.2 17 4 20Z" /><path d="m14.8 7.4 2.8 2.8" /></>,
  crop: <><path d="M7 3v14a2 2 0 0 0 2 2h12M3 7h14a2 2 0 0 1 2 2v12" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></>,
  menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6l1.4 1.4m10 10 1.4 1.4m0-12.8-1.4 1.4m-10 10-1.4 1.4" /></>,
  moon: <><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" /></>,
  logout: <><path d="M10 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H10" /><path d="M14.5 8 19 12l-4.5 4M19 12H9.5" /></>,
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{iconPaths[name]}</svg>;
}

export function Brand({ t, desktopVersion }: { t: Translator; desktopVersion?: string }) {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true"><i /><i /></span>
      <div className="brand-copy">
        <strong dir="ltr">shasha<span>.</span></strong>
        <BuildIndicator t={t} desktopVersion={desktopVersion} />
      </div>
    </div>
  );
}

export function Notice({ children, kind = 'info' }: { children: ReactNode; kind?: 'info' | 'success' | 'error' }) {
  return <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div>;
}

type DialogProps = {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  children: ReactNode;
  variant?: 'center' | 'drawer' | 'fullscreen';
  className?: string;
};

export function Dialog({ open, onClose, labelledBy, children, variant = 'center', className = '' }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = panel.current;
    if (!node) return;
    const focusable = () => Array.from(node.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter(element => element.getClientRects().length > 0);
    const initial = node.querySelector<HTMLElement>('[data-autofocus]') ?? focusable()[0] ?? node;
    initial.focus({ preventScroll: true });
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        node.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !node.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !node.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className={`dialog-backdrop ${variant}`} onMouseDown={event => { if (event.target === event.currentTarget) close.current(); }}>
      <div ref={panel} className={`dialog-panel ${className}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel, cancelLabel, busy, tone = 'primary', onCancel, onConfirm }: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  busy: boolean;
  tone?: 'primary' | 'danger';
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const titleId = `confirm-${title.replace(/\s+/g, '-').slice(0, 24)}`;
  return (
    <Dialog open={open} onClose={() => { if (!busy) onCancel(); }} labelledBy={titleId}>
      <div className="dialog-body">
        <h2 id={titleId}>{title}</h2>
        <p>{message}</p>
      </div>
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={onCancel} disabled={busy} data-autofocus>{cancelLabel}</button>
        <button type="button" className={`button ${tone === 'danger' ? 'danger' : 'primary'}`} onClick={onConfirm} disabled={busy}>{busy ? '…' : confirmLabel}</button>
      </div>
    </Dialog>
  );
}

export function FilterChips({ filter, onChange, counts, t }: {
  filter: LibraryFilter;
  onChange: (filter: LibraryFilter) => void;
  counts: Record<LibraryFilter, number>;
  t: Translator;
}) {
  const labels: Record<LibraryFilter, CopyKey> = {
    all: 'all', mine: 'mine', incoming: 'sharedWithMe', outgoing: 'sharedByMe',
  };
  return (
    <div className="filter-chips" role="group" aria-label={t('filterLabel')}>
      {libraryFilters.map(item => (
        <button key={item} type="button" className={`filter-chip ${filter === item ? 'active' : ''}`} aria-pressed={filter === item} onClick={() => onChange(item)}>
          {t(labels[item])}<span className="filter-count">{counts[item]}</span>
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, hint, action }: { icon: IconName; title: string; hint: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon name={icon} size={26} /></span>
      <h2>{title}</h2>
      <p>{hint}</p>
      {action}
    </div>
  );
}

export function LoadingBlock({ label }: { label: string }) {
  return <div className="loading-block" role="status"><span className="spinner" aria-hidden="true" />{label}</div>;
}

export function StatusPill({ status, label }: { status: string; label: string }) {
  return <span className={`pill ${status}`}>{label}</span>;
}
