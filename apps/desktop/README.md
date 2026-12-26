# Shasha Windows pilots

## Windows Capture (downloadable pilot)

`npm run pack:capture -w @shasha/desktop` builds the unsigned Windows x64
portable **Shasha Capture** EXE (`Shasha-Windows-Capture-0.1.4-x64.exe`). This
version has no cloud configuration, sign-in, or clipboard sync. It captures a
Windows app or display on demand, previews the image, and only writes a PNG
after the user picks its location. Global shortcuts and the tray settings
carry over across launches of this pilot. It uses its own Windows profile
alongside the cloud-enabled pilot. The build clears the previous archive and
excludes `assets/web` from `app.asar`, so the cloud-enabled UI and its
configuration cannot leak into the capture-only package.

## Cloud-enabled pilot (not published)

This is an **unsigned Windows x64 portable pilot**, not a generally available
installer. It bundles the existing React web UI behind a loopback-only local
server and exposes only validated Electron IPC through a sandboxed,
context-isolated preload. Sign-in requires the existing approved account and
email OTP with Turnstile. Google OAuth is deliberately disabled until an
external-browser PKCE/state callback is implemented and verified.

## Build locally

From the repository root, with the same ignored `apps/web/.env.local` publishable
configuration used for web development:

```powershell
npm ci
npm run pack:win -w @shasha/desktop
```

The output `build/desktop/Shasha-Windows-Pilot-0.1.4-x64.exe` is intentionally
ignored by Git. **Do not put this EXE under `apps/web/public/downloads` or
deploy it** until sign-in, ordinary-user network sync, native capture, consent,
tray behavior, installer/update rollback, security, and Windows tests pass and
the owner approves public distribution. Electron and the build tooling are
MIT-licensed; this unsigned build uses no paid signing service but may trigger
Windows SmartScreen and should not be presented as verified or signed.

## Consent and behavior

- After signing in with an approved account, choose **Capture display or
  window…** from Screenshots or the Windows tray menu. Pick an attached display
  or an open Windows app. Capture opens an **unsaved preview** you can crop or
  save privately. Restore minimized target windows before capturing. Protected
  surfaces may be black or unavailable.
- Windows shortcuts are off until explicitly enabled. Turn on **Enable Windows
  capture shortcuts** on the sign-in screen, in Account, or from the tray.
  Shasha remembers this choice on the Windows device. From another app, **Alt+Shift+S**
  captures its active window directly and **Alt+Shift+A** opens the display
  or window picker. Both are customizable in Account. Signed-out captures
  show a local-only preview; cloud saves still need an approved account.
- Clipboard monitoring is independently off at every launch and sign-out.
  After explicit opt-in, new plain-text changes up to 64 KiB are sent through
  `save_clipboard` with an ordinary approved session. It cannot distinguish
  Copy, Cut, app-written text, or password managers. It must **not** be used
  while handling sensitive text. A tray menu and Account settings offer
  pause/disable; errors stop monitoring, and failed text is never queued.
  Copying an existing Shasha item is still a local user action.
- **X** and **Exit…** offer **Keep in tray**, **Quit completely**, or **Cancel**.
  Minimize goes straight to the notification area (check the hidden icons arrow
  if needed). Click the tray icon to reopen. The window title and tray show the
  Windows version. Expand the version badge
  for the source revision and branch.
  No auto-start, remote capture, clipboard writing, or invisible background
  installation is configured.
- Supabase session storage uses Electron `safeStorage` and is encrypted under
  the current Windows account; the local server serves only bundled files and
  never handles API bodies. The app disables its PWA service worker. The
  backend still enforces approval, quota, sharing and Storage access for every
  operation. There is no E2EE claim.

## Tests and known blockers

The exact unsigned capture-only portable EXE passed an isolated Windows smoke
test: no sign-in shell or cloud bundle was present, shortcut opt-in persisted
across relaunch, **X** then **Keep in tray** hid the app, **Alt+Shift+S** while
hidden captured a foreground WinForms fixture and showed a green preview,
**Alt+Shift+A** opened the picker, **Save PNG** wrote the chosen file with the
fixture pixels, **Discard** cleared it, and **Quit completely** exited. The
unsigned EXE may trigger Windows SmartScreen. The capture-only pilot has no
signing certificate, updater, or auto-start.

`npm test` exercises shortcut validation and clipboard size/deduplication.
Local Windows smoke checks in v0.1.1 verified an app window capture, full
display capture, picker cancellation, and reopening from the tray after
Close or Minimize. Live OTP, approved-account uploads and clipboard sync
still need verification.
Turnstile must support/allowlist the loopback hostname `127.0.0.1` for this
pilot; verify the actual challenge and OTP from an ordinary Windows account
before release. The CLI dependency audit currently flags build-tool-only
transitive advisories (including `tar`); review/upstream-fix before public
distribution. No backup/recovery demonstration or signing certificate exists.

Recovery: remove the portable EXE and quit the tray app; no database migration
is included in this pilot. Existing web/extension deployments are unchanged.
