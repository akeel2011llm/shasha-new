import { useState } from 'react';
import type { Language, Profile } from '@shasha/shared';
import type { Translator } from './i18n';
import { ClipboardLibrary } from './ClipboardLibrary';
import { ScreenshotLibrary } from './ScreenshotLibrary';
import { AccountScreen } from './AccountScreen';
import { AdminScreen } from './AdminScreen';
import { Icon, Notice, type IconName } from './ui';

type Tab = 'clipboard' | 'screenshots' | 'account' | 'admin';

const navItems: { tab: Tab; label: 'clipboard' | 'screenshots' | 'accountSettings' | 'admin'; icon: IconName }[] = [
  { tab: 'clipboard', label: 'clipboard', icon: 'text' },
  { tab: 'screenshots', label: 'screenshots', icon: 'image' },
  { tab: 'account', label: 'accountSettings', icon: 'account' },
  { tab: 'admin', label: 'admin', icon: 'shield' },
];

export function Workspace({ profile, lang, online, reload, t }: {
  profile: Profile;
  lang: Language;
  online: boolean;
  reload: () => void;
  t: Translator;
}) {
  const [tab, setTab] = useState<Tab>('clipboard');
  const visibleTabs = navItems.filter(item => item.tab !== 'admin' || profile.role === 'admin');
  const initial = profile.email?.slice(0, 1).toUpperCase() || 'S';

  return (
    <main className="workspace-shell">
      <aside className="sidebar">
        <div className="account-block">
          <span className="avatar" aria-hidden="true">{initial}</span>
          <div>
            <strong>{t('workspace')}</strong>
            <small dir="ltr">{profile.email}</small>
          </div>
        </div>
        <nav className="side-nav" aria-label={t('navLabel')}>
          {visibleTabs.map(item => (
            <button
              key={item.tab}
              type="button"
              className={`nav-tab ${tab === item.tab ? 'active' : ''}`}
              aria-current={tab === item.tab ? 'page' : undefined}
              onClick={() => setTab(item.tab)}
            >
              <Icon name={item.icon} size={19} />
              <span>{t(item.label)}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-note">
          <Icon name="lock" size={16} />
          <span>{t('footer')}</span>
        </div>
      </aside>

      <div className="workspace-content">
        {!online && <Notice kind="error">{t('offline')}</Notice>}
        {tab === 'clipboard' && <ClipboardLibrary lang={lang} userId={profile.id} t={t} />}
        {tab === 'screenshots' && <ScreenshotLibrary lang={lang} userId={profile.id} t={t} />}
        {tab === 'account' && <AccountScreen profile={profile} t={t} />}
        {tab === 'admin' && profile.role === 'admin' && <AdminScreen lang={lang} self={profile} onInvalid={reload} t={t} />}
      </div>
    </main>
  );
}
