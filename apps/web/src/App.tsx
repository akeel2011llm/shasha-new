import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Language, Profile } from '@shasha/shared';
import { copy, type CopyKey, type Translator } from './i18n';
import { configured, supabase } from './auth';
import { Brand, Icon, LoadingBlock, Notice } from './ui';
import { SignIn } from './SignIn';
import { Workspace, workspaceNav, type WorkspaceTab } from './Workspace';
import { encodedLength, readAnnotationSaveMode, TEXT_MAX_BYTES, writeAnnotationSaveMode, type AnnotationSaveMode, type CaptureImport } from './library';
import { desktop, desktopCaptureBlob, saveDesktopClipboard, type DesktopStatus } from './desktop';
import {
  CAPTURE_SHORTCUT_ACTIONS, formatShortcut, isModifierCode, matchesShortcut, readCaptureShortcuts, readExtensionShortcuts, writeCaptureShortcuts,
  type CaptureShortcutRequest, type CaptureShortcuts, type ExtensionCaptureMode,
} from './shortcuts';

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem('shasha-theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch { /* Storage can be blocked. */ }
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function isEditableElement(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== 'string') return false;
  return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT' || element.isContentEditable;
}

function Header({ t, onLang, session, logout, install, onInstall, showMenu, menuOpen, onMenu, theme, onTheme, workspaceTab, onWorkspaceTab }: {
  t: Translator;
  onLang: () => void;
  session: Session | null;
  logout: () => void;
  install: InstallPrompt | null;
  onInstall: () => void;
  showMenu: boolean;
  menuOpen: boolean;
  onMenu: () => void;
  theme: Theme;
  onTheme: () => void;
  workspaceTab: WorkspaceTab;
  onWorkspaceTab: (tab: WorkspaceTab) => void;
}) {
  return (
    <header className="topbar">
      {showMenu && (
        <button
          type="button"
          className="icon-btn menu-btn"
          onClick={onMenu}
          aria-label={menuOpen ? t('closeMenu') : t('openMenu')}
          aria-expanded={menuOpen}
        >
          <Icon name="menu" size={18} />
        </button>
      )}
      <Brand t={t} desktopVersion={desktop?.version} />
      {showMenu && (
        <nav className="workspace-top-nav" aria-label={t('quickNavigation')}>
          {workspaceNav.filter(item => item.tab !== 'admin').map(item => (
            <button type="button" key={item.tab}
              className={item.tab === 'account' ? 'workspace-account' : undefined}
              aria-current={workspaceTab === item.tab ? 'page' : undefined}
              title={t(item.label)}
              onClick={() => onWorkspaceTab(item.tab)}>
              <Icon name={item.icon} size={18} /><span>{t(item.label)}</span>
            </button>
          ))}
        </nav>
      )}
      <div className="top-actions">
        <button type="button" className="btn-ghost btn-sm top-lang" onClick={onLang} lang={t('lang') === 'English' ? 'en' : 'ar'} aria-label={t('langLabel')} title={t('langLabel')}>
          <span aria-hidden="true">◎</span><span>{t('lang')}</span>
        </button>
        <details className="header-more">
          <summary className="icon-btn" aria-label={t('moreOptions')} title={t('moreOptions')}><span aria-hidden="true">⋯</span></summary>
          <div className="header-more-panel">
            {install && (
              <button type="button" className="btn-ghost btn-sm install-action" onClick={onInstall} title={t('install')}>
                <Icon name="download" size={15} /><span>{t('install')}</span>
              </button>
            )}
            <button type="button" className="btn-ghost btn-sm" onClick={onTheme}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} /><span>{t('toggleTheme')}</span>
            </button>
        {session && (
          <button type="button" className="btn-ghost btn-sm signout-action" onClick={logout} aria-label={t('signOut')} title={t('signOut')}>
            <Icon name="logout" size={15} /><span>{t('signOut')}</span>
          </button>
        )}
          </div>
        </details>
        {desktop && (
          <button type="button" className="btn-ghost btn-sm" onClick={() => void desktop?.requestClose()} title={t('desktopExitHint')}>{t('desktopExit')}</button>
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
      <section className="status-card panel card">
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
  const [tab, setTab] = useState<WorkspaceTab>('clipboard');
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [saveMode, setSaveMode] = useState<AnnotationSaveMode>(() => readAnnotationSaveMode());
  const [shortcuts, setShortcuts] = useState<CaptureShortcuts>(() => readCaptureShortcuts());
  const [extensionShortcuts, setExtensionShortcuts] = useState<Partial<Record<ExtensionCaptureMode, string>> | null>(null);
  const [shortcutRequest, setShortcutRequest] = useState<CaptureShortcutRequest | null>(null);
  const [pendingImport, setPendingImport] = useState<CaptureImport | null>(null);
  const [importError, setImportError] = useState<CopyKey | null>(null);
  const [desktopStatus, setDesktopStatus] = useState<DesktopStatus | null>(null);
  const [localDesktopCapture, setLocalDesktopCapture] = useState<Blob | null>(null);
  const [localDesktopUrl, setLocalDesktopUrl] = useState<string | null>(null);
  const [localSaveStatus, setLocalSaveStatus] = useState<'saving' | 'saved' | 'unavailable' | null>(null);
  const [clipboardResult, setClipboardResult] = useState<'saved' | 'error' | null>(null);
  const approvedOwner = useRef<string | null>(null);
  const clipboardSaving = useRef(false);
  const lastImportAt = useRef(0);
  const previousUser = useRef<string | undefined>(undefined);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  const changeShortcuts = useCallback((next: CaptureShortcuts) => {
    if (desktop) {
      void desktop.setCapture(desktopStatus?.capture === true, next);
      return;
    }
    setShortcuts(next);
    writeCaptureShortcuts(next);
  }, [desktopStatus?.capture]);
  const clearShortcutRequest = useCallback(() => setShortcutRequest(null), []);
  const canUseWorkspace = !!session && approved && !!profile && profile.status === 'approved' && profile.id === session.user.id;
  const desktopOwner = canUseWorkspace ? profile.id : null;
  approvedOwner.current = desktopOwner;

  useEffect(() => {
    const client = desktop;
    if (!client) return;
    let active = true;
    const offStatus = client.onStatus(value => { if (active) setDesktopStatus(value); });
    const offCapture = client.onCapture(bytes => {
      const blob = desktopCaptureBlob(bytes);
      const owner = approvedOwner.current;
      if (blob && !owner) {
        setLocalSaveStatus(null);
        setLocalDesktopCapture(blob);
      } else if (blob && owner) {
        setMenuOpen(false);
        setTab('screenshots');
        // The id is immutable for this capture so an automatic upload and any
        // retry target the same server item. Captures taken without an
        // approved session are never assigned to a later sign-in.
        setPendingImport({ blob, id: crypto.randomUUID(), at: Date.now(), autoSaveFor: owner });
        setImportError(null);
      } else setImportError('importTooLarge');
    });
    const offClipboard = client.onClipboard(text => {
      if (!approvedOwner.current || clipboardSaving.current) return;
      clipboardSaving.current = true;
      void saveDesktopClipboard(text).then(saved => {
        if (active) setClipboardResult(saved ? 'saved' : 'error');
        if (!saved) void client.setClipboard(false);
      }).finally(() => { clipboardSaving.current = false; });
    });
    void client.getStatus().then(value => { if (active) setDesktopStatus(value); });
    return () => { active = false; offStatus(); offCapture(); offClipboard(); };
  }, []);

  useEffect(() => {
    if (!localDesktopCapture) { setLocalDesktopUrl(null); return; }
    const url = URL.createObjectURL(localDesktopCapture);
    setLocalDesktopUrl(url);
    return () => window.URL.revokeObjectURL(url);
  }, [localDesktopCapture]);

  useEffect(() => {
    void desktop?.setWorkspace(desktopOwner, lang);
  }, [desktopOwner, lang]);

  useEffect(() => {
    if (desktop && !canUseWorkspace) {
      void desktop.setClipboard(false);
      setClipboardResult(null);
    }
    if (canUseWorkspace) setLocalDesktopCapture(null);
    // Losing approval or signing out drops an unsaved capture instead of
    // letting it upload later under a different account state.
    else setPendingImport(null);
  }, [canUseWorkspace]);

  async function setDesktopCapture(enabled: boolean) {
    if (desktop && desktopStatus) await desktop.setCapture(enabled, desktopStatus.bindings);
  }
  async function saveWindowsCapture() {
    if (!desktop || localSaveStatus === 'saving') return;
    setLocalSaveStatus('saving');
    try {
      const result = await desktop.saveLocalCapture();
      setLocalSaveStatus(result === 'cancelled' ? null : result);
    } catch { setLocalSaveStatus('unavailable'); }
  }

  function discardWindowsCapture() {
    void desktop?.discardLocalCapture();
    setLocalDesktopCapture(null);
    setLocalSaveStatus(null);
  }

  async function setDesktopClipboard(enabled: boolean) {
    if (!desktop || !canUseWorkspace) return;
    const ok = await desktop.setClipboard(enabled);
    if (!ok) setDesktopStatus(current => current && { ...current, error: 'clipboard-unavailable' });
    if (!enabled) setClipboardResult(null);
  }

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('shasha-lang', lang);
  }, [lang]);

  useEffect(() => {
    if (theme === 'dark') document.documentElement.dataset.theme = 'dark';
    else delete document.documentElement.dataset.theme;
    try { localStorage.setItem('shasha-theme', theme); } catch { /* Storage can be blocked. */ }
  }, [theme]);

  // Paper UI layout mode: desktop (>1180), stack (701-1180), mobile (<=700).
  useEffect(() => {
    const update = () => {
      const width = window.innerWidth;
      document.documentElement.dataset.layout = width <= 700 ? 'mobile' : width <= 1180 ? 'stack' : 'desktop';
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // Per-site clipboard capture is opt-in inside the extension, and the page
  // never lets the extension supply an account or use a cached approval as
  // authorization. Every save is checked by the existing backend RPC.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (data?.source !== 'shasha-extension' || typeof data.nonce !== 'string'
        || !/^[0-9a-f-]{36}$/i.test(data.nonce)) return;
      if (data.type === 'shasha-clipboard-account-request') {
        window.postMessage({
          source: 'shasha-app', type: 'shasha-clipboard-account-response', nonce: data.nonce,
          ownerId: canUseWorkspace ? profile?.id : null,
        }, window.location.origin);
      }
      if (data.type !== 'shasha-clipboard-text') return;
      const reply = (ok: boolean) => window.postMessage({
        source: 'shasha-app', type: 'shasha-clipboard-result', nonce: data.nonce, ok,
      }, window.location.origin);
      if (!canUseWorkspace || data.ownerId !== profile?.id || !supabase || !navigator.onLine
        || typeof data.itemId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.itemId)
        || typeof data.text !== 'string' || !data.text || encodedLength(data.text) > TEXT_MAX_BYTES) {
        reply(false);
        return;
      }
      void (async () => {
        try {
          const result = await supabase!.rpc('save_clipboard', { item_id: data.itemId as string, item_content: data.text as string });
          const saved = !result.error && result.data === data.itemId;
          if (saved) window.dispatchEvent(new Event('shasha-clipboard-saved'));
          reply(saved);
        } catch { reply(false); }
      })();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [canUseWorkspace, profile?.id]);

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

  // Bridge for the optional Chrome/Edge scrolling-capture extension. The
  // extension has no Shasha credentials: it posts a PNG data URL here, the app
  // turns it into a blob for the unsaved preview and acknowledges receipt so the
  // extension forgets the pending capture. Only same-origin messages are read.
  useEffect(() => {
    const post = (type: 'shasha-ready' | 'shasha-import-ack', id?: string) => {
      window.postMessage({ source: 'shasha-app', type, ...(id ? { id } : {}) }, window.location.origin);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.source !== 'shasha-extension') return;
      if (data.type === 'shasha-extension-shortcuts') {
        setExtensionShortcuts(readExtensionShortcuts(data.shortcuts));
        return;
      }
      if (data.type !== 'shasha-capture-import') return;
      if (typeof data.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.id)) return;
      if (typeof data.dataUrl !== 'string' || !data.dataUrl.startsWith('data:image/png;base64,') || data.dataUrl.length > 8_500_000) return;
      const at = Number(data.at) || 0;
      if (at && at === lastImportAt.current) return;
      void (async () => {
        try {
          const response = await fetch(data.dataUrl as string);
          const blob = await response.blob();
          if (blob.size <= 0) throw new Error('empty');
          const sessionResult = await supabase?.auth.getSession();
          const currentUser = sessionResult?.data.session?.user.id;
          const approval = currentUser ? await supabase?.rpc('is_approved') : null;
          lastImportAt.current = at;
          setImportError(null);
          setPendingImport({ blob, id: data.id as string, at, autoSaveFor: approval?.data === true ? currentUser! : null });
        } catch {
          setImportError('importInvalid');
        }
      })();
    };
    window.addEventListener('message', onMessage);
    post('shasha-ready');
    const retry = window.setTimeout(() => post('shasha-ready'), 1400);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(retry);
    };
  }, []);

  useEffect(() => {
    if (!importError) return;
    const timer = window.setTimeout(() => setImportError(null), 6000);
    return () => window.clearTimeout(timer);
  }, [importError]);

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
    // Drop any unsaved capture when the signed-in identity changes or signs out.
    if (previousUser.current !== userId) {
      if (previousUser.current) {
        if (pendingImport) window.postMessage({
          source: 'shasha-app', type: 'shasha-import-ack', id: pendingImport.id,
        }, window.location.origin);
        setPendingImport(null);
        lastImportAt.current = 0;
      }
      setLocalDesktopCapture(null);
    }
    previousUser.current = userId;
    if (!userId) {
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
          client!.from('profiles').select('id,email,status,role,created_at,updated_at').eq('id', userId).single(),
          client!.rpc('is_approved'),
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

  useEffect(() => {
    setTab('clipboard');
    setMenuOpen(false);
    setShortcutRequest(null);
  }, [profile?.id]);

  // Per-device capture shortcuts. They only run while the approved workspace is
  // open, never while typing in a field and never behind an open dialog.
  useEffect(() => {
    if (!canUseWorkspace || desktop) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || isModifierCode(event.code)) return;
      if (isEditableElement(event.target)) return;
      if (document.querySelector('.dialog-backdrop')) return;
      for (const action of CAPTURE_SHORTCUT_ACTIONS) {
        if (!matchesShortcut(event, shortcuts[action])) continue;
        event.preventDefault();
        setMenuOpen(false);
        setTab('screenshots');
        setShortcutRequest({ id: Date.now(), action });
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canUseWorkspace, shortcuts]);

  async function logout() {
    if (!supabase) return;
    try {
      const result = await supabase.auth.signOut({ scope: 'local' });
      if (result.error) throw result.error;
      setSession(null);
      setApproved(false);
      setProfile(null);
      setShortcutRequest(null);
      setError(null);
    } catch {
      setError('signOutError');
      setApproved(false);
      setProfile(null);
      setShortcutRequest(null);
    }
  }

  function installApp() {
    if (!install) return;
    const prompt = install;
    setInstall(null);
    void prompt.prompt().catch(() => { /* The browser may no longer allow this prompt. */ });
  }

  function changeSaveMode(mode: AnnotationSaveMode) {
    setSaveMode(mode);
    writeAnnotationSaveMode(mode);
  }

  const safeTab: WorkspaceTab = tab === 'admin' && profile?.role !== 'admin' ? 'clipboard' : tab;

  return (
    <div className={`app${canUseWorkspace ? ' has-workspace' : ''}`}>
      <a className="skip-link" href="#main-content">{t('skipToContent')}</a>
      <Header
        t={t}
        onLang={() => setLang(value => value === 'en' ? 'ar' : 'en')}
        session={session}
        logout={() => void logout()}
        install={install}
        onInstall={installApp}
        showMenu={canUseWorkspace}
        workspaceTab={safeTab}
        onWorkspaceTab={next => { setTab(next); setMenuOpen(false); }}
        menuOpen={menuOpen}
        onMenu={() => setMenuOpen(open => !open)}
        theme={theme}
        onTheme={() => setTheme(value => value === 'dark' ? 'light' : 'dark')}
      />
      {canUseWorkspace && profile ? (
        <Workspace
          key={profile.id}
          profile={profile}
          lang={lang}
          online={online}
          reload={reload}
          t={t}
          tab={safeTab}
          onTabChange={setTab}
          menuOpen={menuOpen}
          onMenuClose={() => setMenuOpen(false)}
          saveMode={saveMode}
          onSaveModeChange={changeSaveMode}
          shortcuts={desktopStatus?.bindings ?? shortcuts}
          onShortcutsChange={changeShortcuts}
          extensionShortcuts={extensionShortcuts}
          desktopStatus={desktopStatus}
          clipboardResult={clipboardResult}
          onDesktopCapture={setDesktopCapture}
          onDesktopClipboard={setDesktopClipboard}
          shortcutRequest={shortcutRequest}
          onShortcutHandled={clearShortcutRequest}
          incomingImport={pendingImport}
          onImportHandled={(id: string) => {
            if (pendingImport?.id !== id) return;
            window.postMessage({ source: 'shasha-app', type: 'shasha-import-ack', id }, window.location.origin);
            setPendingImport(null);
          }}
          importError={importError}
        />
      ) : (
        <div id="main-content" className="app-main" tabIndex={-1}>
          {desktop && (
            <section className="desktop-local-panel panel">
              <h2>{t('desktopActiveKeys')}</h2>
              {desktop.captureOnly && <p>{t('desktopCaptureOnlyHint')}</p>}
              <p>
                <kbd dir="ltr">{formatShortcut((desktopStatus?.bindings ?? shortcuts).capture)}</kbd> {t('desktopActiveWindow')} ·{' '}
                <kbd dir="ltr">{formatShortcut((desktopStatus?.bindings ?? shortcuts).assisted)}</kbd> {t('desktopChooseCapture')}
              </p>
              <label className="layer-save-choice">
                <input type="checkbox" disabled={!desktopStatus} checked={desktopStatus?.capture === true}
                  onChange={event => void setDesktopCapture(event.target.checked)} />
                <span>{t('desktopCaptureToggle')}</span>
              </label>
              <p role="status">
                {desktopStatus?.shortcutError === 'shortcut-unavailable' ? t('desktopShortcutUnavailable')
                  : desktopStatus?.shortcutError === 'shortcut-settings-unavailable' ? t('desktopShortcutSettingsUnavailable')
                  : desktopStatus?.capture ? t('desktopShortcutsOn') : t('desktopShortcutsOff')}
              </p>
              {desktopStatus?.shortcutError === 'shortcut-unavailable' && !desktopStatus.capture && (
                <button className="button secondary" type="button" onClick={() => void desktop?.setCapture(true, {
                  capture: { ...desktopStatus.bindings.capture, ctrl: !desktopStatus.bindings.capture.ctrl },
                  assisted: { ...desktopStatus.bindings.assisted, ctrl: !desktopStatus.bindings.assisted.ctrl },
                })}>{t('desktopAlternateShortcuts')}</button>
              )}
              {desktop.captureOnly && (
                <button className="button secondary" type="button" onClick={() => void desktop?.chooseCapture()}>
                  {t('desktopChooseCapture')}
                </button>
              )}
              {localDesktopUrl && (
                <div className="desktop-local-preview">
                  <img src={localDesktopUrl} alt={t('desktopLocalPreview')} />
                  <p>{t(desktop.captureOnly ? 'desktopCaptureOnlyPreview' : 'desktopLocalPreviewHint')}</p>
                  {desktop.captureOnly && (
                    <button className="button primary" type="button" onClick={() => void saveWindowsCapture()}
                      disabled={localSaveStatus === 'saving'}>{t('desktopSavePng')}</button>
                  )}
                  <button className="button secondary" type="button" onClick={discardWindowsCapture}
                    disabled={localSaveStatus === 'saving'}>{t('discard')}</button>
                  {localSaveStatus === 'saved' && <p role="status">{t('desktopLocalSaved')}</p>}
                  {localSaveStatus === 'unavailable' && <p role="alert">{t('desktopLocalSaveError')}</p>}
                </div>
              )}
            </section>
          )}
          {desktop?.captureOnly ? null : boot ? (
            <main className="center-shell"><LoadingBlock label={t('checking')} /></main>
          ) : !session ? (
            <SignIn lang={lang} t={t} online={online} />
          ) : checking || !profile ? (
            <main className="center-shell">
              <section className="status-card card">
                {error ? (
                  <>
                    <span className="status-illustration" aria-hidden="true"><Icon name="shield" size={30} /></span>
                    <Notice kind="error">{t(error)}</Notice>
                    <button type="button" className="button primary wide" onClick={reload}>{t('retry')}</button>
                  </>
                ) : <LoadingBlock label={t('checking')} />}
              </section>
            </main>
          ) : (
            <Pending profile={profile} verified={approved} reload={reload} t={t} />
          )}
        </div>
      )}
    </div>
  );
}
