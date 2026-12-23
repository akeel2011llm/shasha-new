import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language } from '@shasha/shared';
import { nextStatuses, statuses, type AccountStatus, type Profile } from '@shasha/shared';
import { supabase } from './auth';
import type { CopyKey, Translator } from './i18n';
import { formatDate } from './library';
import { ConfirmDialog, Icon, LoadingBlock, Notice, StatusPill } from './ui';

const PAGE_SIZE = 25;

function actionKey(status: AccountStatus, previous: AccountStatus): CopyKey {
  if (status === 'approved') return previous === 'suspended' ? 'reactivate' : 'approve';
  if (status === 'rejected') return 'reject';
  if (status === 'suspended') return 'suspend';
  return 'remove';
}

export function AdminScreen({ lang, self, onInvalid, t }: { lang: Language; self: Profile; onInvalid: () => void; t: Translator }) {
  const [list, setList] = useState<Profile[]>([]);
  const [total, setTotal] = useState(0);
  const [allCount, setAllCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<CopyKey | null>(null);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filter, setFilter] = useState<AccountStatus | 'all'>('all');
  const [page, setPage] = useState(0);
  const [decision, setDecision] = useState<{ profile: Profile; status: AccountStatus } | null>(null);
  const requestSequence = useRef(0);
  const appliedQuery = useRef('');

  useEffect(() => {
    const next = query.trim();
    if (next === appliedQuery.current) return;
    const timer = window.setTimeout(() => {
      appliedQuery.current = next;
      setDebouncedQuery(next);
      setPage(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    if (!supabase) return;
    const request = ++requestSequence.current;
    setLoading(true);
    setError(null);
    try {
      const guard = await supabase.rpc('is_active_admin');
      if (request !== requestSequence.current) return;
      if (guard.error || guard.data !== true) {
        onInvalid();
        return;
      }
      const from = page * PAGE_SIZE;
      let listQuery = supabase
        .from('profiles')
        .select('id,email,status,role,created_at,updated_at', { count: 'exact' })
        .neq('id', self.id)
        .order('created_at', { ascending: false })
        .range(from, from + PAGE_SIZE - 1);
      if (filter !== 'all') listQuery = listQuery.eq('status', filter);
      if (debouncedQuery) listQuery = listQuery.ilike('email', `%${debouncedQuery}%`);

      const [items, pending, all] = await Promise.all([
        listQuery,
        supabase.from('profiles').select('id', { count: 'exact', head: true }).neq('id', self.id).eq('status', 'pending'),
        supabase.from('profiles').select('id', { count: 'exact', head: true }).neq('id', self.id),
      ]);
      if (request !== requestSequence.current) return;
      if (items.error || pending.error || all.error) throw items.error ?? pending.error ?? all.error;
      const count = items.count ?? 0;
      if (page > 0 && items.data.length === 0 && count > 0) {
        setPage(Math.max(0, Math.ceil(count / PAGE_SIZE) - 1));
        return;
      }
      setList(items.data as Profile[]);
      setTotal(count);
      setPendingCount(pending.count ?? 0);
      setAllCount(all.count ?? 0);
    } catch {
      if (request === requestSequence.current) setError('listError');
    } finally {
      if (request === requestSequence.current) setLoading(false);
    }
  }, [debouncedQuery, filter, onInvalid, page, self.id]);

  useEffect(() => () => { requestSequence.current += 1; }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function apply() {
    if (!supabase || !decision || updating) return;
    setUpdating(true);
    setError(null);
    try {
      const result = await supabase.rpc('set_account_status', { target_id: decision.profile.id, new_status: decision.status });
      if (result.error) throw result.error;
      setDecision(null);
      await load();
    } catch {
      setError('updateError');
      setDecision(null);
    } finally {
      setUpdating(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const to = Math.min(total, page * PAGE_SIZE + list.length);
  const confirmAction = decision ? t(actionKey(decision.status, decision.profile.status)) : '';

  function chooseFilter(next: AccountStatus | 'all') {
    setFilter(next);
    setPage(0);
  }

  return (
    <section className="admin-view" aria-labelledby="admin-title">
      <header className="view-head">
        <div>
          <h1 id="admin-title">{t('adminTitle')}</h1>
          <p>{t('adminHint')}</p>
        </div>
        <button type="button" className="button secondary" onClick={() => void load()} disabled={loading || updating}>
          <Icon name="refresh" size={16} />{t('refresh')}
        </button>
      </header>

      <div className="metric-grid">
        <div className="metric-card">
          <span>{t('users')}</span>
          <strong>{loading && !list.length ? '…' : allCount}</strong>
        </div>
        <button
          type="button"
          className={`metric-card actionable ${filter === 'pending' ? 'selected' : ''}`}
          onClick={() => chooseFilter(filter === 'pending' ? 'all' : 'pending')}
          aria-pressed={filter === 'pending'}
        >
          <span>{t('pendingRequests')}</span>
          <strong>{loading && !list.length ? '…' : pendingCount}</strong>
          <small>{t('pendingSummary', { count: pendingCount })}</small>
        </button>
      </div>

      <div className="panel admin-panel">
        <div className="filter-row">
          <div className="search-field">
            <Icon name="search" size={18} />
            <label className="sr-only" htmlFor="account-search">{t('searchUsers')}</label>
            <input
              id="account-search"
              type="search"
              placeholder={t('searchUsers')}
              value={query}
              onChange={event => setQuery(event.target.value)}
              maxLength={254}
            />
          </div>
          <label className="sr-only" htmlFor="account-status">{t('status')}</label>
          <select id="account-status" value={filter} onChange={event => chooseFilter(event.target.value as AccountStatus | 'all')}>
            <option value="all">{t('allStatuses')}</option>
            {statuses.map(status => <option key={status} value={status}>{t(status)}</option>)}
          </select>
        </div>

        {error && <Notice kind="error">{t(error)}</Notice>}

        {loading && !list.length ? (
          <LoadingBlock label={t('loading')} />
        ) : !list.length ? (
          <p className="empty-text">{t('noUsers')}</p>
        ) : (
          <div className={`table-scroll ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-users-table">
              <thead>
                <tr>
                  <th scope="col">{t('user')}</th>
                  <th scope="col">{t('status')}</th>
                  <th scope="col">{t('registered')}</th>
                  <th scope="col">{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map(profile => (
                  <tr key={profile.id}>
                    <td className="user-cell">
                      <span className="mobile-cell-label" aria-hidden="true">{t('user')}</span>
                      <bdi className="user-email" dir="ltr">{profile.email || profile.id}</bdi>
                    </td>
                    <td>
                      <span className="mobile-cell-label" aria-hidden="true">{t('status')}</span>
                      <StatusPill status={profile.status} label={t(profile.status)} />
                    </td>
                    <td>
                      <span className="mobile-cell-label" aria-hidden="true">{t('registered')}</span>
                      {formatDate(profile.created_at, lang, false)}
                    </td>
                    <td className="action-cell">
                      <span className="mobile-cell-label" aria-hidden="true">{t('actions')}</span>
                      <div className="row-actions">
                        {nextStatuses(profile).map(status => (
                          <button
                            key={status}
                            type="button"
                            className={`button small ${status === 'removed' ? 'danger' : 'secondary'}`}
                            disabled={updating}
                            onClick={() => setDecision({ profile, status })}
                          >
                            {t(actionKey(status, profile.status))}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > 0 && (
          <div className="pagination">
            <span>{t('pageSummary', { from, to, total })}</span>
            <div>
              <button type="button" className="button secondary small" disabled={page === 0 || loading} onClick={() => setPage(current => Math.max(0, current - 1))}>
                {t('previousPage')}
              </button>
              <span className="page-count">{page + 1} / {pages}</span>
              <button type="button" className="button secondary small" disabled={page + 1 >= pages || loading} onClick={() => setPage(current => current + 1)}>
                {t('nextPage')}
              </button>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!decision}
        title={t('confirmTitle')}
        message={decision ? `${confirmAction} · ${decision.profile.email || decision.profile.id}\n\n${t('confirmHint')}` : t('confirmHint')}
        confirmLabel={updating ? '…' : confirmAction}
        cancelLabel={t('cancel')}
        busy={updating}
        tone={decision?.status === 'removed' ? 'danger' : 'primary'}
        onCancel={() => setDecision(null)}
        onConfirm={() => void apply()}
      />
    </section>
  );
}
