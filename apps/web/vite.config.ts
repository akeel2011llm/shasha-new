import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';

function git(...args: string[]) {
  try {
    return execFileSync('git', args, {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export default defineConfig((): UserConfig => {
  const env = process.env;
  const revision = env.SHASHA_BUILD_REVISION || env.VERCEL_GIT_COMMIT_SHA || env.CF_PAGES_COMMIT_SHA || env.GITHUB_SHA
    || git('rev-parse', 'HEAD');
  const ref = env.SHASHA_BUILD_REF || env.VERCEL_GIT_COMMIT_REF || env.CF_PAGES_BRANCH || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME
    || git('branch', '--show-current');
  const pullRequest = env.VERCEL_GIT_PULL_REQUEST_ID || '';
  const dirty = !!git('status', '--porcelain', '--untracked-files=no');
  return {
    define: {
      __SHASHA_BUILD__: JSON.stringify({
        revision: (/^[a-f0-9]{7,64}$/i.test(revision) ? revision.slice(0, 8) : 'local') + (dirty ? '*' : ''),
        ref,
        pullRequest: /^[1-9]\d*$/.test(pullRequest) ? pullRequest : '',
      }),
    },
    esbuild: { jsx: 'automatic' },
    server: { port: 5173, strictPort: true },
    build: { sourcemap: false },
  };
});
