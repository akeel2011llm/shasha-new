import { useState } from 'react';
import type { Profile } from '@shasha/shared';
import { googleEnabled } from './auth';
import type { Translator } from './i18n';
import type { AnnotationSaveMode } from './library';
import { Icon, StatusPill } from './ui';

type ScrollCaptureMode = 'auto' | 'manual';
function readScrollCaptureMode(): ScrollCaptureMode {
  try { return localStorage.getItem('shasha-extension-scroll-mode') === 'manual' ? 'manual' : 'auto'; } catch { return 'auto'; }
}

export function AccountScreen({ profile, t, saveMode, onSaveModeChange }: {
  profile: Profile;
  t: Translator;
  saveMode: AnnotationSaveMode;
  onSaveModeChange: (mode: AnnotationSaveMode) => void;
}) {
  const [scrollMode, setScrollMode] = useState<ScrollCaptureMode>(readScrollCaptureMode);
  const [savedMode, setSavedMode] = useState<AnnotationSaveMode | null>(null);

  function choose(mode: AnnotationSaveMode) {
    onSaveModeChange(mode);
    setSavedMode(mode);
  }

  function chooseScrollMode(mode: ScrollCaptureMode) {
    setScrollMode(mode);
    try { localStorage.setItem('shasha-extension-scroll-mode', mode); } catch { /* ignore */ }
    window.postMessage({ source: 'shasha-app', type: 'shasha-set-scroll-mode', mode }, window.location.origin);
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

          <div className="panel-divider" />
          <div className="panel-heading">
            <Icon name="scroll" />
            <div><h2>{t('scrollCaptureMode')}</h2><p>{t('scrollCaptureModeHint')}</p></div>
          </div>
          <fieldset className="save-mode-options" aria-label={t('scrollCaptureMode')}>
            {([
              { value: 'auto' as const, label: 'scrollModeAuto' as const, hint: 'scrollModeAutoHint' as const },
              { value: 'manual' as const, label: 'scrollModeManual' as const, hint: 'scrollModeManualHint' as const },
            ]).map(option => (
              <label key={option.value} className={`save-mode-option ${scrollMode === option.value ? 'active' : ''}`}>
                <input type="radio" name="scroll-capture-mode" value={option.value} checked={scrollMode === option.value} onChange={() => chooseScrollMode(option.value)} />
                <span>
                  <strong>{t(option.label)}</strong>
                  <small>{t(option.hint)}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="field-hint">{t('scrollCaptureModeNote')}</p>

          <div className="panel-divider" />
          <div className="panel-heading">
            <Icon name="download" />
            <div><h2>{t('extensionDownloadTitle')}</h2><p>{t('extensionDownloadHint')}</p></div>
          </div>
          <div className="extension-download">
            <a className="button primary" href="/downloads/shasha-extension.zip" download="shasha-extension.zip">
              <Icon name="download" size={16} />
              <span>{t('downloadExtension')}</span>
            </a>
            <p className="field-hint">{t('extensionInstallSteps')}</p>
          </div>
        </section>
      </div>
    </section>
  );
}
