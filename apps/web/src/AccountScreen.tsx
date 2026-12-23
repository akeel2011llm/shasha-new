import type { Profile } from '@shasha/shared';
import { googleEnabled } from './auth';
import type { Translator } from './i18n';
import { Icon, StatusPill } from './ui';

export function AccountScreen({ profile, t }: { profile: Profile; t: Translator }) {
  return (
    <section className="settings-view" aria-labelledby="account-title">
      <header className="view-head">
        <div>
          <h1 id="account-title">{t('accountSettings')}</h1>
          <p dir="ltr">{profile.email}</p>
        </div>
      </header>

      <div className="account-grid">
        <section className="panel">
          <div className="panel-heading">
            <span className="panel-icon"><Icon name="account" size={20} /></span>
            <h2>{t('accountDetails')}</h2>
          </div>
          <dl className="fact-list">
            <div><dt>{t('email')}</dt><dd dir="ltr">{profile.email}</dd></div>
            <div><dt>{t('status')}</dt><dd><StatusPill status={profile.status} label={t(profile.status)} /></dd></div>
            <div><dt>{t('role')}</dt><dd>{t(profile.role === 'admin' ? 'adminRole' : 'userRole')}</dd></div>
            <div><dt>{t('authMethod')}</dt><dd>{t('emailMethod')}</dd></div>
            <div><dt>{t('googleMethod')}</dt><dd>{t(googleEnabled ? 'enabled' : 'disabled')}</dd></div>
            <div><dt>{t('sms')}</dt><dd>{t('disabled')}</dd></div>
          </dl>
        </section>

        <section className="panel privacy-panel">
          <div className="panel-heading">
            <span className="panel-icon"><Icon name="shield" size={20} /></span>
            <div>
              <span className="eyebrow">{t('security')}</span>
              <h2>{t('privacyTitle')}</h2>
            </div>
          </div>
          <p>{t('privacyText')}</p>
          <ul className="privacy-list">
            <li><Icon name="check" size={17} /><span>{t('privacyStorage')}</span></li>
            <li><Icon name="check" size={17} /><span>{t('privacyRemoving')}</span></li>
            <li><Icon name="check" size={17} /><span>{t('privacyCleanup')}</span></li>
          </ul>
        </section>
      </div>
    </section>
  );
}
