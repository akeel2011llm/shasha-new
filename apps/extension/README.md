# Shasha Scrolling Capture (Chrome/Edge MV3)

Optional Chrome/Edge companion for capturing visible, selected, long (portrait) and wide (landscape) web pages. It captures only after a local popup action or assigned shortcut, stitches locally, and hands the finished PNG to Shasha. Shasha auto-saves only under a currently approved signed-in account and shows the saved screenshot on screen. Otherwise the screenshot stays as an unsaved preview for retry or explicit discard. No Shasha credentials are stored in the extension.

## Load unpacked (development)

1. Open `edge://extensions` (or `chrome://extensions`) and enable **Developer mode**.
2. Choose **Load unpacked** and select this `apps/extension` folder.
3. Pin **Shasha Scrolling Capture** to the toolbar.

## Use

1. Open the page you want to capture and scroll it to the top (for a wide capture, scroll to the vertical position you want).
2. Click the extension icon and choose **Capture long page** or **Capture wide page**.
3. Keep the tab visible and active while frames are captured (about 0.8 s per viewport).
4. Shasha opens in a new tab and auto-saves to your existing approved account. When offline, signed out, or rejected by the server, the capture remains an unsaved local preview. Sign in, review and press Save or Discard. An upload failure never claims success or clears the extension's pending capture. Signing out or switching accounts discards an unsaved capture for privacy. Only one pending capture is held per browser session for up to five minutes.
5. The popup's **App address** setting selects the Shasha origin (production Cloudflare URL, Vercel, future Gulfit domain, or the local dev/preview origins listed in `manifest.json`).
6. The popup displays browser-reported assigned shortcut keys (or **Not assigned**) for every capture mode, plus a **Change shortcuts in Chrome/Edge** button opening `chrome://extensions/shortcuts`. Chrome does not let an extension assign its own shortcuts. `Alt+Shift+1` to `Alt+Shift+4` are only suggestions and may be unavailable due to conflicts. The web app's Account settings also show reported keys when the extension bridge is active.
7. Optional **page text capture** is off by default. While signed in to Shasha, open the extension popup on a regular website and choose **Enable for this site**; grant only that site's optional permission. The extension observes trusted Copy/Cut of selected plain text on that site (not arbitrary clipboard writes, other apps, restricted pages, PDF viewers or password inputs). Keep an approved Shasha tab open. Pause/resume or disable in the popup. A save failure pauses monitoring; failed text is not queued. Shasha's Text library lists each saved item separately with its own existing per-recipient sharing controls. For system-wide Windows plain-text clipboard changes, use the separately consented Windows tray pilot after its release.

## Limits and known behaviour

- Needs `activeTab` (granted by clicking the action), `scripting`, `offscreen` and `storage`; default host access is limited to the Shasha app origins. Page text capture requests an optional site permission only after explicit action. Already injected site listeners stop forwarding when disabled; the browser may keep their code loaded until page reload.
- Maximum 30 frames, 32 megapixels and 32,000 px per side. Larger pages are scaled down; the PNG is re-encoded in steps until it fits Shasha's 5 MB upload limit. A message reports any resizing.
- Fixed and sticky elements are hidden after the first frame so repeated headers do not appear down the page. Pages that repaint, animate or lazy-load during capture can show seams.
- Browser pages (`chrome://`, `edge://`, extension pages, web stores) and PDF viewers cannot be captured.
- Capture is sequential because the browser limits visible-tab captures to about two per second.
- The extension has no automated end-to-end real-Chrome/Edge test in this repository. `tests/extension-capture.test.mjs` covers capture planning, URL rules, commands, opt-in permissions and guarded selected-text events. A separate stubbed-browser test exercises app auto-save, failure/retry and account binding, **not** real Chrome permissions or live Storage. Manual unpacked-extension testing with two approved users, actual OTP, capture, consent, revocation, restricted pages and browser shortcut assignments is required before a public rollout.
