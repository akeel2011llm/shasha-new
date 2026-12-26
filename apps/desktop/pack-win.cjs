'use strict';

const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { Arch, build, Platform } = require('electron-builder');
const { build: sharedConfig } = require('./package.json');

function readPublicEnv() {
  // Publishable web values come from the same ignored apps/web/.env.local (or
  // process env) used for web development. This script never reads or writes
  // service-role keys or other secrets.
  const file = resolve(__dirname, '../web/.env.local');
  const values = { ...process.env };
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (match && !(match[1] in process.env)) values[match[1]] = match[2].trim().replace(/^"(.*)"$/, '$1');
    }
  }
  return {
    url: values.VITE_SUPABASE_URL ?? '',
    key: values.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    turnstile: values.VITE_TURNSTILE_SITE_KEY ?? '',
    authReady: values.VITE_AUTH_READY === 'true',
    screenshotsReady: values.VITE_SCREENSHOT_READY === 'true',
  };
}

function assertCloudBundle(env) {
  if (!env.authReady || !env.screenshotsReady) throw new Error('Cloud build requires VITE_AUTH_READY=true and VITE_SCREENSHOT_READY=true');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.url) || !env.key || !env.turnstile) {
    throw new Error('Cloud build requires publishable Supabase URL, key and Turnstile site key');
  }
  const assets = resolve(__dirname, 'assets/web/assets');
  const scripts = readdirSync(assets).filter(name => name.endsWith('.js'));
  const bundle = scripts.map(name => readFileSync(resolve(assets, name), 'utf8')).join('\n');
  if (!bundle.includes(env.url) || !bundle.includes(env.turnstile)) {
    throw new Error('Bundled web UI is missing the publishable cloud configuration');
  }
}

async function pack() {
  const env = readPublicEnv();
  // Never reuse a previous archive, bundled web UI or capture-only resources:
  // the cloud build must contain only the freshly built web UI.
  rmSync(resolve(__dirname, '../../build/desktop/win-unpacked'), { recursive: true, force: true });
  rmSync(resolve(__dirname, 'assets/web'), { recursive: true, force: true });
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build', '-w', '@shasha/web'], {
    stdio: 'inherit',
    env: process.env,
  });
  execFileSync(process.execPath, [resolve(__dirname, 'copy-assets.cjs')], { stdio: 'inherit' });
  assertCloudBundle(env);
  execFileSync(process.execPath, [resolve(__dirname, 'build-foreground.cjs')], { stdio: 'inherit' });

  await build({
    projectDir: __dirname,
    targets: Platform.WINDOWS.createTarget('portable', Arch.x64),
    config: { ...sharedConfig },
  });
}

pack().catch(error => { console.error(error.message); process.exitCode = 1; });
