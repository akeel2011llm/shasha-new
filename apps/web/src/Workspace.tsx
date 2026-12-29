import { useEffect } from 'react';
import type { Language, Profile } from '@shasha/shared';
import type { CopyKey, Translator } from './i18n';
import { ClipboardLibrary } from './ClipboardLibrary';
import { ScreenshotLibrary } from './ScreenshotLibrary';
import { AccountScreen } from './AccountScreen';
import { AdminScreen } from './AdminScreen';
import type { AnnotationSaveMode, CaptureImport } from './library';
import type { CaptureShortcutRequest, CaptureShortcuts, ExtensionCaptureMode } from './shortcuts';
import type { DesktopStatus } from './desktop';
import { Icon, Notice, StatusPill, type IconName } from './ui';

export type WorkspaceTab = 'clipboard' | 'screenshots' | 'account' | 'admin';

export const workspaceNav: { tab: WorkspaceTab; label: CopyKey; icon: IconName }[] = [
  { tab: 'clipboard', label: 'clipboard', icon: 'text' },
  { tab: 'screenshots', label: 'screenshots', icon: 'image' },
  { tab: 'account', label: 'accountSettings', icon: 'account' },
  { tab: 'admin', label: 'admin', icon: 'shield' },
];

export function visibleWorkspaceTabs(role: Profile['role']) {
  return workspaceNav.filter(item => item.tab !== 'admin' || role === 'admin');
}

// (guide rail removed by request)

export function Workspace({ profile, lang, online, reload, t, tab, onTabChange, menuOpen, onMenuClose, saveMode, onSaveModeChange, shortcuts, onShortcutsChange, extensionShortcuts, desktopStatus, clipboardResult, onDesktopCapture, onDesktopClipboard, shortcutRequest, onShortcutHandled, incomingImport, onImportHandled, importError }: {
  profile: Profile;
  lang: Language;
  online: boolean;
  reload: () => void;
  t: Translator;
  tab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  menuOpen: boolean;
  onMenuClose: () => void;
  saveMode: AnnotationSaveMode;
  onSaveModeChange: (mode: AnnotationSaveMode) => void;
  shortcuts: CaptureShortcuts;
  onShortcutsChange: (shortcuts: CaptureShortcuts) => void;
  extensionShortcuts: Partial<Record<ExtensionCaptureMode, string>> | null;
  desktopStatus: DesktopStatus | null;
  clipboardResult: 'saved' | 'error' | null;
  onDesktopCapture: (enabled: boolean) => Promise<void>;
  onDesktopClipboard: (enabled: boolean) => Promise<void>;
  shortcutRequest: CaptureShortcutRequest | null;
  onShortcutHandled: () => void;
  incomingImport: CaptureImport | null;
  onImportHandled: (id: string) => void;
  importError: CopyKey | null;
}) {
  const visibleTabs = visibleWorkspaceTabs(profile.role);
  const initial = profile.email?.slice(0, 1).toUpperCase() || 'S';
  const currentTab: WorkspaceTab = tab === 'admin' && profile.role !== 'admin' ? 'clipboard' : tab;

  // A capture sent from the desktop extension switches straight to the
  // screenshots view, where it becomes an unsaved preview.
  useEffect(() => {
    if (!incomingImport) return;
    onTabChange('screenshots');
    onMenuClose();
    // Only react when a new capture arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingImport]);

  function pick(next: WorkspaceTab) {
    onTabChange(next);
    onMenuClose();
  }

  return (
    <>
      {menuOpen && <button type="button" className="sidebar-backdrop" aria-label={t('closeMenu')} tabIndex={-1} onClick={onMenuClose} />}
      <div className="app__body">
        <aside className={`sidebar ${menuOpen ? 'is-open' : ''}`} aria-label={t('workspaceSection')}>
          <div className="sidebar__head">
            <span className="eyebrow">{t('workspaceSection')}</span>
            <span className="sidebar-close-wrap">
              <button type="button" className="icon-btn sidebar-close" onClick={onMenuClose} aria-label={t('closeMenu')}>
                <Icon name="close" size={16} />
              </button>
            </span>
          </div>

          <section className="card sidebar-account">
            <div className="account-block">
              <span className="avatar" aria-hidden="true">{initial}</span>
              <div className="account-copy">
                <strong>{t('workspace')}</strong>
                <small dir="ltr">{profile.email}</small>
              </div>
            </div>
            <div className="sidebar-status">
              <StatusPill status={profile.status} label={t(profile.status)} />
              <span className="muted">{t(profile.role === 'admin' ? 'adminRole' : 'userRole')}</span>
            </div>
          </section>

          <nav className="tree side-nav" aria-label={t('navLabel')}>
            <details className="tree__group" open>
              <summary>
                <span className="tree__chev" aria-hidden="true">›</span>
                <span className="tree__dot tree__dot--accent" aria-hidden="true" />
                <span>{t('navLabel')}</span>
                <span className="tree__count">{visibleTabs.length}</span>
              </summary>
              <div className="tree__items">
                {visibleTabs.map(item => (
                  <button
                    key={item.tab}
                    type="button"
                    className={`tree__link ${currentTab === item.tab ? 'btn-pop is-active' : ''}`}
                    aria-current={currentTab === item.tab ? 'page' : undefined}
                    onClick={() => pick(item.tab)}
                  >
                    <Icon name={item.icon} size={16} />
                    <span>{t(item.label)}</span>
                  </button>
                ))}
              </div>
            </details>
          </nav>

          <div className="sidebar-note">
            <Icon name="lock" size={16} />
            <span>{t('footer')}</span>
          </div>
        </aside>

        <main className="sheet" id="main-content" tabIndex={-1}>
          {!online && <div className="sheet-offline"><Notice kind="error">{t('offline')}</Notice></div>}
          {importError && <div className="sheet-offline" role="alert"><Notice kind="error">{t(importError)}</Notice></div>}
          <div className="sheet-scroll" key={currentTab}>
            {currentTab === 'clipboard' && <ClipboardLibrary lang={lang} userId={profile.id} t={t} />}
            {currentTab === 'screenshots' && (
              <ScreenshotLibrary
                lang={lang}
                userId={profile.id}
                t={t}
                saveMode={saveMode}
                shortcuts={shortcuts}
                shortcutRequest={currentTab === 'screenshots' ? shortcutRequest : null}
                onShortcutHandled={onShortcutHandled}
                incomingImport={incomingImport}
                onImportHandled={onImportHandled}
              />
            )}
            {currentTab === 'account' && (
              <AccountScreen
                profile={profile}
                t={t}
                saveMode={saveMode}
                onSaveModeChange={onSaveModeChange}
                shortcuts={shortcuts}
                onShortcutsChange={onShortcutsChange}
                  extensionShortcuts={extensionShortcuts}
                  desktopStatus={desktopStatus}
                  clipboardResult={clipboardResult}
                  onDesktopCapture={onDesktopCapture}
                  onDesktopClipboard={onDesktopClipboard}
              />
            )}
            {currentTab === 'admin' && profile.role === 'admin' && <AdminScreen lang={lang} self={profile} onInvalid={reload} t={t} />}
          </div>
        </main>
      </div>
    </>
  );
}
