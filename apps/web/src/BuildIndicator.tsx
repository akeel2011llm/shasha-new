import type { Translator } from './i18n';

declare const __SHASHA_BUILD__: { revision: string; ref: string; pullRequest: string };

export function BuildIndicator({ t }: { t: Translator }) {
  const { revision, ref, pullRequest } = __SHASHA_BUILD__;
  return (
    <details className="build-indicator">
      <summary>{t('buildLabel')} <bdi>{revision}</bdi></summary>
      <div className="build-indicator__details">
        {pullRequest && <div>PR <bdi>#{pullRequest}</bdi></div>}
        <div>{t('buildBranch')}: <bdi>{ref || '—'}</bdi></div>
        {revision.endsWith('*') && <div>{t('buildLocalChanges')}</div>}
      </div>
    </details>
  );
}
