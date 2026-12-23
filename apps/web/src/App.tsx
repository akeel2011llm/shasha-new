import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Language, Profile } from '@shasha/shared';
import { copy, type CopyKey, type Translator } from './i18n';
import { configured, supabase } from './auth';
import { Brand, Icon, LoadingBlock, Notice } from './ui';
import { SignIn } from './SignIn';
import { Workspace } from './Workspace';

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

function Header({ t, onLang, session, logout, install, onInstall }: {
  t: Translator;
  onLang: () => void;
  session: Session | null;
  logout: () => void;
  install: InstallPrompt | null;
  onInstall: () => void;
}) {
  return (
    <header className="topbar">
      <Brand t={t} />
      <div className="top-actions">
        {install && (
          <button type="button" className="button quiet small install-action" onClick={onInstall} aria-label={t('install')}>
            <Icon name="download" size={15} /><span className="install-label">{t('install')}</span>
          </button>
        )}
        <button type="button" className="button quiet small" onClick={onLang} lang={t('lang') === 'English' ? 'en' : 'ar'}>
          {t('lang')}
        </button>
        {session && (
          <button type="button" className="button quiet small signout-action" onClick={logout}>
            {t('signOut')}
          </button>
        )}
      </div>
    </header>
  );
}

function Pending({ profile, verified, reload, t }: { profile: Profile; verified: boolean; reload: () => void; t: Translator }) {
  const status = profile.status;
  const key: CopyKey = status === 'approved' && !verified ? 'unverified' : status;
  const hint: CopyKey = status === 'approved' && !verified
    ? 'unverifiedHint'
    : status === 'pending'
      ? 'pendingHint'
      : status === 'rejected'
        ? 'rejectedHint'
        : status === 'suspended'
          ? 'suspendedHint'
          : 'removedHint';
  return (
    <main className="center-shell">
      <section className="status-card panel">
        <span className="status-illustration" aria-hidden="true"><Icon name={status === 'pending' ? 'lock' : 'shield'} size={30} /></span>
        <span className="eyebrow">{t('accountSettings')}</span>
        <h1>{t(key)}</h1>
        <p>{t(hint)}</p>
        <p className="identity" dir="ltr">{profile.email}</p>
        <button type="button" className="button primary wide" onClick={reload}>{t('refreshStatus')}</button>
        <p className="muted">{t('noPermissions')}</p>
      </section>
    </main>
  );
}

export function App() {
  const [lang, setLang] = useState<Language>(() => localStorage.getItem('shasha-lang') === 'ar' ? 'ar' : 'en');
  const t = copy(lang);
  const [online, setOnline] = useState(navigator.onLine);
  const [session, setSession] = useState<Session | null>(null);
  const [boot, setBoot] = useState(configured);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [approved, setApproved] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<CopyKey | null>(null);
  const [revision, setRevision] = useState(0);
  const [install, setInstall] = useState<InstallPrompt | null>(null);
  const reload = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('shasha-lang', lang);
  }, [lang]);

  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    const captureInstall = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    };
    const installed = () => setInstall(null);
    window.addEventListener('online', change);
    window.addEventListener('offline', change);
    window.addEventListener('beforeinstallprompt', captureInstall);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('online', change);
      window.removeEventListener('offline', change);
      window.removeEventListener('beforeinstallprompt', captureInstall);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  useEffect(() => {
    if (!supabase) {
      setBoot(false);
      return;
    }
    let alive = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!alive) return;
      setSession(next);
      setBoot(false);
      if (!next) {
        setProfile(null);
        setApproved(false);
      }
    });
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!alive) return;
      if (sessionError) setError('accountError');
      setSession(data.session);
      setBoot(false);
    }).catch(() => {
      if (!alive) return;
      setError('accountError');
      setBoot(false);
    });
    return () => {
      alive = false;
      subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId || !supabase) {
      setProfile(null);
      setApproved(false);
      setChecking(false);
      return;
    }
    let alive = true;
    let inFlight = false;
    const client = supabase;
    setProfile(null);
    setApproved(false);
    setChecking(true);
    setError(null);

    async function check() {
      if (inFlight) return;
      inFlight = true;
      try {
        const [profileResult, accessResult] = await Promise.all([
          client.from('profiles').select('id,email,status,role,created_at,updated_at').eq('id', userId).single(),
          client.rpc('is_approved'),
        ]);
        if (profileResult.error || accessResult.error) throw new Error('Account check failed');
        if (alive) {
          setProfile(profileResult.data as Profile);
          setApproved(accessResult.data === true);
          setError(null);
        }
      } catch {
        if (alive) {
          setApproved(false);
          setProfile(null);
          setError('refreshError');
        }
      } finally {
        inFlight = false;
        if (alive) setChecking(false);
      }
    }

    void check();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) void check();
    }, 30_000);
    const focus = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void check();
    };
    const reconnect = () => { if (navigator.onLine) void check(); };
    window.addEventListener('focus', focus);
    window.addEventListener('online', reconnect);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', focus);
      window.removeEventListener('online', reconnect);
    };
  }, [revision, userId]);

  async function logout() {
    if (!supabase) return;
    try {
      const result = await supabase.auth.signOut({ scope: 'local' });
      if (result.error) throw result.error;
      setSession(null);
      setApproved(false);
      setProfile(null);
      setError(null);
    } catch {
      setError('signOutError');
      setApproved(false);
      setProfile(null);
    }
  }

  function installApp() {
    if (!install) return;
    const prompt = install;
    setInstall(null);
    void prompt.prompt().catch(() => { /* The browser may no longer allow this prompt. */ });
  }

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">{t('skipToContent')}</a>
      <Header
        t={t}
        onLang={() => setLang(value => value === 'en' ? 'ar' : 'en')}
        session={session}
        logout={() => void logout()}
        install={install}
        onInstall={installApp}
      />
      <div id="main-content" className="app-main" tabIndex={-1}>
        {boot ? (
          <main className="center-shell"><LoadingBlock label={t('checking')} /></main>
        ) : !session ? (
          <SignIn lang={lang} t={t} online={online} />
        ) : checking || !profile ? (
          <main className="center-shell">
            <section className="status-card panel">
              {error ? (
                <>
                  <span className="status-illustration" aria-hidden="true"><Icon name="shield" size={30} /></span>
                  <Notice kind="error">{t(error)}</Notice>
                  <button type="button" className="button primary wide" onClick={reload}>{t('retry')}</button>
                </>
              ) : <LoadingBlock label={t('checking')} />}
            </section>
          </main>
        ) : !approved || profile.status !== 'approved' ? (
          <Pending profile={profile} verified={approved} reload={reload} t={t} />
        ) : (
          <Workspace key={profile.id} profile={profile} lang={lang} online={online} reload={reload} t={t} />
        )}
      </div>
      <footer className="footer">
        <span>Shasha · {new Date().getFullYear()}</span>
        <span>{t('footer')} · {t('appStatus')}</span>
      </footer>
    </div>
  );
}
