# Shasha Windows pilots

## Previous local-only Windows Capture pilot

The previous unsigned Windows x64 portable **Shasha Capture** EXE is
`Shasha-Windows-Capture-0.1.4-x64.exe` (built from the earlier 0.1.4 source). This
version has no cloud configuration, sign-in, or clipboard sync. It captures a
Windows app or display on demand, previews the image, and only writes a PNG
after the user picks its location. Global shortcuts and the tray settings
carry over across launches of this pilot. It uses its own Windows profile
alongside the cloud-enabled pilot. The build clears the previous archive and
excludes `assets/web` from `app.asar`, so the cloud-enabled UI and its
configuration cannot leak into the capture-only package.

## Cloud-enabled pilot 0.1.7 (published)

This is an **unsigned Windows x64 portable pilot**, not a generally available
installer. It bundles the existing React web UI behind a loopback-only local
server and exposes only validated Electron IPC through a sandboxed,
context-isolated preload. Sign-in requires the existing approved account and
email OTP with Turnstile. Google OAuth is deliberately disabled until an
external-browser PKCE/state callback is implemented and verified.

The current download is linked from Account at https://shasha1.vercel.app/.
Artifact: `Shasha-Windows-0.1.7-x64.exe`, 110,890,089 bytes, SHA-256
`880B062357A06F0D576586D874F60B885821829F1C8815DDD9C66DAA726E553E`.
This release merges the one-copy layered screenshot redesign (only the redacted
base PNG is stored; merged images render on demand), unified sharing with
recipient copy-on-edit, authenticated downloads through `screenshot-download`,
automatic capture saving for the matching approved signed-in owner while online,
and the 256 MiB / 250 item quota. Quit the older Capture or 0.1.6 program before
enabling the same Windows shortcuts. This remains an unsigned pilot; read the
known-limit notes below.

## Build locally

The current source builds the **published 0.1.7 cloud pilot** from the merged
web UI. Tests, typecheck, production build and portable packaging passed before
publication. The owner approved publication; the website now offers 0.1.7.
Existing installations are not auto-updated: quit the previous tray process
completely before running the new EXE.

From the repository root, with the same ignored `apps/web/.env.local` publishable
configuration used for web development:

```powershell
npm ci
npm run pack:win -w @shasha/desktop
```

The output `build/desktop/Shasha-Windows-0.1.7-x64.exe` is intentionally
ignored by Git. **Do not put this EXE under `apps/web/public/downloads` or
deploy it** until sign-in, ordinary-user network sync, native capture, consent,
tray behavior, installer/update rollback, security, and Windows tests pass and
the owner approves public distribution. Electron and the build tooling are
MIT-licensed; this unsigned build uses no paid signing service but may trigger
Windows SmartScreen and should not be presented as verified or signed.

## Consent and behavior

- After signing in with an approved account, choose **Capture display or
  window…** from Screenshots or the Windows tray menu. Pick an attached display
  or an open Windows app. While approved, signed in and online, new Windows
  captures automatically upload to the private library and open Details for
  annotation/sharing. Offline or failed uploads stay in an in-memory preview
  with Save and Discard; there is no disk queue. Signed-out captures are local
  previews only and are dropped on sign-in. Restore minimized target windows
  before capturing. Protected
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
- In 0.1.5, **X**, **Exit**, and Minimize silently hide to the notification area.
  Right-click the tray icon and choose **Exit completely** to quit directly.
  Check the hidden icons arrow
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

## Cloud 0.1.5 verification — 27 December 2026

- Published artifact `73EC8A5E…FA1ED14` uses the new `screenshot-download`
  endpoint; the direct Storage path is now blocked by a restrictive policy.
  Repeated live owner/recipient revocation, suspension, expiry and separate base
  grant checks passed. The exact published EXE passed capture/save/annotation/
  sharing, offline retry/discard, restart and its packaged tray quit handler.
  See the current `PROJECT_STATUS.md` section; earlier candidate failures below
  explain the fix and are not the current rollout status.
- Exact portable EXE checks used disposable approved ordinary accounts with
  real Supabase sessions. Fixture setup/approval/cleanup used administrative
  credentials in memory only; capture uploads, annotation and sharing used
  ordinary sessions. This **does not verify email OTP delivery/sign-in UI**:
  the test session was obtained via Auth verification and loaded through
  the protected desktop storage bridge.
- Passed: Electron Turnstile token, visible version/branch, silent X/Exit,
  global foreground-window capture while hidden, persisted shortcut consent,
  signed-out capture not queued on sign-in, automatic cloud save with fixture
  pixels, annotation and an editable-layer copy, approved-recipient sharing,
  and fresh cache-busted metadata/download denial after revocation.
- Final-artifact end-to-end run also passed offline capture → reconnect → explicit
  Save, Discard without upload, and restart restoring protected sign-in,
  opted-in shortcuts and the cloud library. Final-artifact recheck is recorded
  in `PROJECT_STATUS.md`.
- Fixed the desktop CSP to allow local `blob:` reads used by annotation.
  Portable launches now extract to independent directories: the pinned
  electron-builder 26.18.0 implementation skips `UNPACK_DIR_NAME` when
  `portable.unpackDirName` is `true`, using launch-unique `$PLUGINSDIR`.
  Its default build-shared extraction directory let a second launcher delete
  native capture resources belonging to the first tray instance. Second-launch
  capture subsequently passed.
- **Historical release blocker (superseded by the endpoint correction):** a recipient's repeated identical authenticated Storage
  URL returned HTTP 200 after share revocation, even for a new upload with
  `private, max-age=0, must-revalidate`. A new cache-busted URL was denied.
  The final recheck denied the repeated URL as well, but earlier identical tests
  did not; this remains an inconsistent result, not a verified fix.
  A subsequent focused five-item live recheck reproduced the failure once with
  `CF-Cache-Status: HIT`, even when the request specified `Cache-Control: no-cache`.
  Client downloads now use fresh cache nonces and upload function v10 sets
  zero cache lifetime, but these are **not a complete fix** for the existing
  direct Storage endpoint. Do not claim immediate revocation or publish 0.1.5
  until the authenticated download/cache boundary is resolved and retested.
- Real OTP delivery, exact-EXE tray-menu exit, broader DPI/multi-monitor tests,
  backup/recovery and release security checks remain outstanding. The public
  web/extension downloads remain unchanged.

## Historical capture-only checks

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
Close or Minimize. Live OTP delivery and clipboard sync still need verification.
Turnstile did issue a token on loopback in the actual 0.1.5 Electron renderer.
The CLI dependency audit previously flagged build-tool-only
transitive advisories (including `tar`); review/upstream-fix before public
distribution. No backup/recovery demonstration or signing certificate exists.

Recovery: remove the portable EXE and quit the tray app; no database migration
is included in this pilot. Existing web/extension deployments are unchanged.
