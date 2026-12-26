import type { Translator } from './i18n';

declare const __SHASHA_BUILD__: { revision: string; ref: string; pullRequest: string };

export function BuildIndicator({ t, desktopVersion }: { t: Translator; desktopVersion?: string }) {
  const { revision, ref, pullRequest } = __SHASHA_BUILD__;
  return (
    <details className="build-indicator">
      <summary>
        {desktopVersion ? <bdi>Windows v{desktopVersion}</bdi> : <>{t('buildLabel')} <bdi>{revision}</bdi></>}
      </summary>
      <div className="build-indicator__details">
        {desktopVersion && <div>{t('buildLabel')}: <bdi>{revision}</bdi></div>}
        {pullRequest && <div>PR <bdi>#{pullRequest}</bdi></div>}
        <div>{t('buildBranch')}: <bdi>{ref || '—'}</bdi></div>
        {revision.endsWith('*') && <div>{t('buildLocalChanges')}</div>}
      </div>
    </details>
  );
}
