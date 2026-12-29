'use strict';

const { execFileSync } = require('node:child_process');
const { rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { Arch, build, Platform } = require('electron-builder');
const { build: sharedConfig } = require('./package.json');

async function pack() {
  // Clear the previous archive so an incremental build can never retain the
  // cloud-enabled app's bundled web assets.
  rmSync(resolve(__dirname, '../../build/desktop/win-unpacked'), { recursive: true, force: true });
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build', '-w', '@shasha/web'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_AUTH_READY: 'false',
      VITE_SUPABASE_URL: '',
      VITE_SUPABASE_PUBLISHABLE_KEY: '',
      VITE_TURNSTILE_SITE_KEY: '',
      VITE_ENABLE_GOOGLE: 'false',
    },
  });
  execFileSync(process.execPath, [resolve(__dirname, 'build-foreground.cjs')], { stdio: 'inherit' });

  await build({
    projectDir: __dirname,
    targets: Platform.WINDOWS.createTarget('portable', Arch.x64),
    config: {
      ...sharedConfig,
      appId: 'uk.gulfit.shasha.capture',
      productName: 'Shasha Capture',
      artifactName: 'Shasha-Windows-Capture-${version}-${arch}.${ext}',
      extraMetadata: { shashaCaptureOnly: true },
      // Keep the bundled web build out of app.asar: this pilot serves it from
      // resources/web and must never carry the cloud-enabled build's assets.
      files: [...sharedConfig.files.filter(pattern => !pattern.includes('assets/')), 'assets/tray.png',
        '!assets/web/**/*', '!assets/foreground.exe'],
      extraResources: [...sharedConfig.extraResources, { from: '../web/dist', to: 'web' }],
    },
  });
}

pack().catch(error => { console.error(error.message); process.exitCode = 1; });
