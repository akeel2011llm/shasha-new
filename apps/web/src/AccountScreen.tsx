import { useState } from 'react';
import type { Profile } from '@shasha/shared';
import { googleEnabled } from './auth';
import type { Translator } from './i18n';
import type { AnnotationSaveMode } from './library';
import { Icon, StatusPill } from './ui';

export function AccountScreen({ profile, t, saveMode, onSaveModeChange }: {
  profile: Profile;
  t: Translator;
  saveMode: AnnotationSaveMode;
  onSaveModeChange: (mode: AnnotationSaveMode) => void;
}) {
  const [savedMode, setSavedMode] = useState<AnnotationSaveMode | null>(null);

  function choose(mode: AnnotationSaveMode) {
    onSaveModeChange(mode);
    setSavedMode(mode);
  }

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

        <section className="panel save-prefs-panel">
          <div className="panel-heading">
            <span className="panel-icon"><Icon name="image" size={20} /></span>
            <div>
              <span className="eyebrow">{t('screenshots')}</span>
              <h2>{t('savePreferences')}</h2>
            </div>
          </div>
          <fieldset className="save-mode-group">
            <legend>{t('annotationSaveMode')}</legend>
            <label className={`save-mode-option ${saveMode === 'copy' ? 'active' : ''}`}>
              <input
                type="radio"
                name="annotation-save-mode"
                value="copy"
                checked={saveMode === 'copy'}
                onChange={() => choose('copy')}
              />
              <span>
                <strong>{t('saveAsCopy')}</strong>
                <small>{t('saveAsCopyHint')}</small>
              </span>
            </label>
            <label className={`save-mode-option ${saveMode === 'replace' ? 'active' : ''}`}>
              <input
                type="radio"
                name="annotation-save-mode"
                value="replace"
                checked={saveMode === 'replace'}
                onChange={() => choose('replace')}
              />
              <span>
                <strong>{t('replaceOriginal')}</strong>
                <small>{t('replaceOriginalHint')}</small>
              </span>
            </label>
          </fieldset>
          <p className="field-hint" role="status" aria-live="polite">
            {savedMode ? t('saveModeSaved') : t('accountHint')}
          </p>
        </section>
      </div>
    </section>
  );
}
