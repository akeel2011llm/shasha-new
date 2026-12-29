import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Profile } from '@shasha/shared';
import { googleEnabled } from './auth';
import type { CopyKey, Translator } from './i18n';
import type { AnnotationSaveMode } from './library';
import {
  DEFAULT_CAPTURE_SHORTCUTS, EXTENSION_CAPTURE_SHORTCUT_DEFAULTS, bindingFromKeyboardEvent, formatShortcut,
  sameShortcut, shortcutConflict, type CaptureShortcuts, type CaptureShortcutAction, type ExtensionCaptureMode,
} from './shortcuts';
import { Icon, StatusPill } from './ui';
import { desktop, type DesktopStatus } from './desktop';

type ScrollCaptureMode = 'auto' | 'manual';
function readScrollCaptureMode(): ScrollCaptureMode {
  try { return localStorage.getItem('shasha-extension-scroll-mode') === 'manual' ? 'manual' : 'auto'; } catch { return 'auto'; }
}

function windowsPilotDownload(): string | null {
  const configuredUrl = String(import.meta.env.VITE_WINDOWS_PILOT_DOWNLOAD_URL ?? '').trim();
  if (!configuredUrl) return null;
  try {
    const url = new URL(configuredUrl);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

const windowsPilotUrl = windowsPilotDownload();
// Keep this in step with the tested portable EXE named by the download env var.
const WINDOWS_PILOT_SHA256 = '880B062357A06F0D576586D874F60B885821829F1C8815DDD9C66DAA726E553E';

const shortcutRows: { action: CaptureShortcutAction; label: CopyKey; hint: CopyKey }[] = [
  { action: 'capture', label: 'shortcutCaptureLabel', hint: 'shortcutCaptureHint' },
  { action: 'assisted', label: 'shortcutAssistedLabel', hint: 'shortcutAssistedHint' },
];
const extensionRows: { mode: ExtensionCaptureMode; label: CopyKey }[] = [
  { mode: 'visible', label: 'shortcutExtVisible' },
  { mode: 'area', label: 'shortcutExtArea' },
  { mode: 'portrait', label: 'shortcutExtPortrait' },
  { mode: 'landscape', label: 'shortcutExtLandscape' },
];

export function AccountScreen({ profile, t, saveMode, onSaveModeChange, shortcuts, onShortcutsChange, extensionShortcuts, desktopStatus, clipboardResult, onDesktopCapture, onDesktopClipboard }: {
  profile: Profile;
  t: Translator;
  saveMode: AnnotationSaveMode;
  onSaveModeChange: (mode: AnnotationSaveMode) => void;
  shortcuts: CaptureShortcuts;
  onShortcutsChange: (shortcuts: CaptureShortcuts) => void;
  extensionShortcuts: Partial<Record<ExtensionCaptureMode, string>> | null;
  desktopStatus: DesktopStatus | null;
  clipboardResult: 'saved' | 'error' | null;
  onDesktopCapture: (enabled: boolean) => Promise<void>;
  onDesktopClipboard: (enabled: boolean) => Promise<void>;
}) {
  const [scrollMode, setScrollMode] = useState<ScrollCaptureMode>(readScrollCaptureMode);
  const [savedMode, setSavedMode] = useState<AnnotationSaveMode | null>(null);
  const [listening, setListening] = useState<CaptureShortcutAction | null>(null);
  const [shortcutMessage, setShortcutMessage] = useState<{ kind: 'saved' } | { kind: 'error'; key: CopyKey } | null>(null);

  function choose(mode: AnnotationSaveMode) {
    onSaveModeChange(mode);
    setSavedMode(mode);
  }

  function beginShortcut(action: CaptureShortcutAction) {
    setListening(action);
    setShortcutMessage(null);
  }

  function handleShortcutKey(action: CaptureShortcutAction, event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (listening !== action) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      setListening(null);
      return;
    }
    const result = bindingFromKeyboardEvent(event.nativeEvent);
    if (!result) return; // Modifier-only press: wait for the main key.
    if ('error' in result) {
      setShortcutMessage({ kind: 'error', key: result.error });
      return;
    }
    if (shortcutConflict(shortcuts, action, result.binding)) {
      setShortcutMessage({ kind: 'error', key: 'shortcutConflict' });
      return;
    }
    onShortcutsChange({ ...shortcuts, [action]: result.binding });
    setListening(null);
    setShortcutMessage({ kind: 'saved' });
  }

  function resetShortcut(action: CaptureShortcutAction) {
    const binding = DEFAULT_CAPTURE_SHORTCUTS[action];
    if (shortcutConflict(shortcuts, action, binding)) {
      setShortcutMessage({ kind: 'error', key: 'shortcutConflict' });
      return;
    }
    onShortcutsChange({ ...shortcuts, [action]: binding });
    setListening(null);
    setShortcutMessage({ kind: 'saved' });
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
            <Icon name="image" size={18} />
            <div>
              <h2>{t('captureShortcutsTitle')}</h2>
              <p>{t('captureShortcutsHint')}</p>
            </div>
          </div>
          <div className="shortcut-rows">
            {shortcutRows.map(row => {
              const binding = shortcuts[row.action];
              const active = listening === row.action;
              const label = active ? t('shortcutListening') : formatShortcut(binding);
              return (
                <div className={`shortcut-row${active ? ' is-listening' : ''}`} key={row.action}>
                  <div className="shortcut-copy">
                    <strong>{t(desktop ? (row.action === 'capture' ? 'desktopActiveWindow' : 'desktopChooseCapture') : row.label)}</strong>
                    <small>{t(desktop ? (row.action === 'capture' ? 'desktopActiveWindowHint' : 'desktopPickerHint') : row.hint)}</small>
                  </div>
                  <div className="shortcut-controls">
                    <button
                      type="button"
                      className={`shortcut-recorder${active ? ' is-listening' : ''}`}
                      onClick={() => beginShortcut(row.action)}
                      onBlur={() => { if (listening === row.action) setListening(null); }}
                      onKeyDown={event => handleShortcutKey(row.action, event)}
                      aria-label={`${t(row.label)}: ${label}`}
                      aria-pressed={active}
                    >
                      <span dir="ltr">{label}</span>
                    </button>
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => resetShortcut(row.action)}
                      disabled={sameShortcut(binding, DEFAULT_CAPTURE_SHORTCUTS[row.action])}
                    >
                      {t('shortcutReset')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {!desktop && <p className="field-hint">{t('shortcutHint')}</p>}
          {desktop && (
            <section className="desktop-controls" aria-labelledby="desktop-controls-heading">
              <div className="panel-divider" />
              <h2 id="desktop-controls-heading">{t('desktopControlsTitle')}</h2>
              <p className="field-hint">{t('desktopControlsHint')}</p>
              <label className="layer-save-choice">
                <input type="checkbox" disabled={!desktopStatus} checked={desktopStatus?.capture ?? false}
                  onChange={event => void onDesktopCapture(event.target.checked)} />
                <span>{t('desktopCaptureToggle')}</span>
              </label>
              <label className="layer-save-choice">
                <input type="checkbox" checked={desktopStatus?.clipboard ?? false}
                  onChange={event => void onDesktopClipboard(event.target.checked)} />
                <span>{t('desktopClipboardToggle')}</span>
              </label>
              <p className="field-hint">{t('desktopClipboardWarning')}</p>
              <p className="field-hint" role="status" aria-live="polite">
                {desktopStatus?.shortcutError === 'shortcut-unavailable' ? t('desktopShortcutUnavailable')
                  : desktopStatus?.shortcutError === 'shortcut-settings-unavailable' ? t('desktopShortcutSettingsUnavailable')
                  : desktopStatus?.error ? t('desktopActionError')
                  : clipboardResult === 'saved' ? t('desktopClipboardSaved')
                    : clipboardResult === 'error' ? t('desktopClipboardError')
                      : t('desktopOffByDefault')}
              </p>
            </section>
          )}
          {shortcutMessage && (
            <p className={`field-hint${shortcutMessage.kind === 'error' ? ' field-error' : ''}`} role="status" aria-live="polite">
              {shortcutMessage.kind === 'saved' ? t('shortcutSaved') : t(shortcutMessage.key)}
            </p>
          )}

          <div className="panel-divider" />
          <div className="panel-heading">
            <Icon name="scroll" size={18} />
            <div>
              <h2>{t('extensionShortcutsTitle')}</h2>
              <p>{t('extensionShortcutsHint')}</p>
            </div>
          </div>
          <ul className="extension-shortcut-list">
            {extensionRows.map(row => (
              <li key={row.mode}>
                <span>{t(row.label)}</span>
                {extensionShortcuts === null
                  ? <span className="extension-shortcut-suggestion">{t('shortcutSuggested', { shortcut: EXTENSION_CAPTURE_SHORTCUT_DEFAULTS[row.mode] })}</span>
                  : extensionShortcuts[row.mode]
                    ? <kbd dir="ltr">{extensionShortcuts[row.mode]}</kbd>
                    : <span className="muted">{t('shortcutUnassigned')}</span>}
              </li>
            ))}
          </ul>
          <p className="field-hint">
            {t('extensionShortcutsNote')} <code dir="ltr">chrome://extensions/shortcuts</code>
          </p>
          {extensionShortcuts !== null && (
            <button type="button" className="button secondary small"
              onClick={() => window.postMessage({ source: 'shasha-app', type: 'shasha-open-shortcuts' }, window.location.origin)}>
              {t('openExtensionShortcuts')}
            </button>
          )}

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

          <div className="panel-divider" />
          <div className="panel-heading" id="windows-download">
            <Icon name="download" />
            <div><h2>{t('windowsDownloadTitle')}</h2><p>{t('windowsDownloadHint')}</p></div>
          </div>
          {windowsPilotUrl ? (
            <div className="extension-download">
              <a className="button primary" href={windowsPilotUrl} download="Shasha-Windows-0.1.7-x64.exe">
                <Icon name="download" size={16} />
                <span>{t('windowsDownloadButton')}</span>
              </a>
              <p className="field-hint">{t('windowsDownloadMeta')}</p>
              <p className="field-hint">{t('windowsDownloadWarning')}</p>
              <p className="field-hint">
                {t('windowsDownloadChecksum')} <code dir="ltr">{WINDOWS_PILOT_SHA256}</code>
              </p>
              <p className="field-hint">{t('windowsDownloadSteps')}</p>
              <p className="field-hint">{t('windowsDownloadSeparate')}</p>
            </div>
          ) : <p className="field-hint">{t('windowsDownloadUnavailable')}</p>}
        </section>
      </div>
    </section>
  );
}
