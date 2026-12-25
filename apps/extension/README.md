# Shasha Scrolling Capture (Chrome/Edge MV3)

Optional desktop companion for capturing long (portrait) or wide (landscape) scrolling web pages. It captures only the active tab after you click its toolbar button, stitches locally, and hands the finished PNG to a new Shasha tab as an unsaved preview. No Shasha credentials are stored in the extension.

## Load unpacked (development)

1. Open `edge://extensions` (or `chrome://extensions`) and enable **Developer mode**.
2. Choose **Load unpacked** and select this `apps/extension` folder.
3. Pin **Shasha Scrolling Capture** to the toolbar.

## Use

1. Open the page you want to capture and scroll it to the top (for a wide capture, scroll to the vertical position you want).
2. Click the extension icon and choose **Capture long page** or **Capture wide page**.
3. Keep the tab visible and active while frames are captured (about 0.8 s per viewport).
4. Shasha opens in a new tab. Sign in if needed; the capture appears as an unsaved preview where you can annotate, download or save it privately.
5. The popup's **App address** setting selects the Shasha origin (production Cloudflare URL, Vercel, future Gulfit domain, or the local dev/preview origins listed in `manifest.json`).
6. Optional keyboard shortcuts: the extension registers one command per capture mode with suggested keys `Alt+Shift+1` to `Alt+Shift+4`. Change or clear them in your browser's extension shortcut page (`chrome://extensions/shortcuts`); currently assigned keys are shown in Shasha's Account settings. Every shortcut triggers the same explicit capture as its popup button.

## Limits and known behaviour

- Needs `activeTab` (granted by clicking the action), `scripting`, `offscreen` and `storage`; host access is limited to the Shasha app origins for delivering the preview.
- Maximum 30 frames, 32 megapixels and 32,000 px per side. Larger pages are scaled down; the PNG is re-encoded in steps until it fits Shasha's 5 MB upload limit. A message reports any resizing.
- Fixed and sticky elements are hidden after the first frame so repeated headers do not appear down the page. Pages that repaint, animate or lazy-load during capture can show seams.
- Browser pages (`chrome://`, `edge://`, extension pages, web stores) and PDF viewers cannot be captured.
- Capture is sequential because the browser limits visible-tab captures to about two per second.
- The extension has no automated end-to-end browser test in this repository; `tests/extension-capture.test.mjs` covers the pure capture planning, URL rules, manifest origins and command registration. Manual unpacked-extension verification is required (including that each command receives the `activeTab` grant on your browser version).
