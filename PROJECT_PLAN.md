# Shasha | Product and development plan

Agreed requirements, recommended tools and implementation plan. 20 December 2026. New app, unrelated to ShopEz.

## 1. Features

| Area | Requirements |
|---|---|
| Capture | Still screenshots: entire screen, window, selected area, browser tab, full scrolling webpage. |
| Clipboard | Multiple text entries; manual and optional automatic sync (off by default). |
| Editor | Crop, rotate, resize, text, arrows, highlight, blur/redaction, English/Arabic OCR with editable copyable text. |
| Library | Search, folders, tags, favorites, pins, device names, filters, bulk delete; configurable expiry or permanent save. |
| Sharing | Private by default; own devices and explicitly selected approved users, across networks. Revoke future access. |
| Accounts | Public registration; every new user requires admin approval. Email OTP, optional Google sign-in, SMS OTP disabled by default; Cloudflare Turnstile. |
| Admin | Email notification to approved administrators after a new user's email is verified; approve/reject, suspend/reactivate/remove, SMS enable/disable, quotas, usage and content-free audits. |
| Clients | Responsive English/Arabic (RTL) web/PWA, standalone Windows app, Chrome extension. Future languages and commercial expansion. |
| Privacy | Encrypted transfer/storage, optional end-to-end encrypted items. |

## 2. Recommended tools

| Component | Tool |
|---|---|
| Frontend | React, Vite, TypeScript, responsive accessible UI, PWA manifest/service worker |
| Windows | Electron + Electron Forge (established capture/clipboard APIs; shares React code, but larger installer than Tauri) |
| Chrome | Manifest V3, Vite, minimal permissions |
| Backend | New Supabase: Auth, PostgreSQL/RLS, private Storage, Realtime, Edge Functions, Cron |
| Hosting | Vercel at `https://shasha1.vercel.app/` is the sole public app URL until `shasha.gulfit.uk` is configured. Managed legacy hosts redirect to the current URL. |
| Security | Turnstile, secure OTP/OAuth, rate limits, custom SMTP |
| Editor/OCR | Canvas API, evaluate Fabric.js; Tesseract.js local web worker (eng/ara), no paid OCR API |
| Encryption | Evaluate established libsodium/Web Crypto primitives; review key protocol before release |
| Testing | Vitest, Playwright, Supabase SQL authorization tests, Windows and Chrome tests |

One TypeScript/npm-workspace monorepo: apps/web, apps/desktop, apps/extension, packages/shared, packages/ui, packages/crypto, supabase/migrations, supabase/functions, tests.

All clients use the same authenticated cloud backend: no inbound firewall ports or peer-to-peer setup. Store profiles/roles, devices, items, private image objects, folders/tags, shares, key envelopes, settings, quotas and cleanup jobs. Realtime signals changes; clients fetch authorized records, retry and deduplicate. Use durable expiration cleanup for objects and metadata.

27 December 2026 security correction (owner approved fixing the release blocker):
private screenshot/base downloads go through an authenticated, non-caching
backend endpoint, not direct Storage GETs or signed URLs. It checks current
approval/share/expiry before and after fetching bytes. A restrictive policy
closes direct client reads in the media bucket; files and existing shares stay
intact. See `supabase/SCREENSHOT_DOWNLOAD_ROLLOUT.md` for ordered rollout/recovery.

## 3. Platform limits

27 December 2026 approved usability update: keep the existing paper/navy
design, but use a full-window fit-to-image annotation/crop workspace; honour
filled-shape opacity literally; keep Text/Screenshots/Account available in
the fixed header; provide direct Annotate/Crop actions; and support two-finger
pan/pinch plus explicit Move/Fit/zoom controls. Preserve full-resolution
exports, independent save/layer permissions, RTL and desktop keyboard access.
Implement/test web and Windows together; obtain approval before replacing
the currently published web/Windows release.

29 December 2026 screenshot-library decision: replacing an owned screenshot
after annotation is the default, keeping one visible library item; explicit
copy mode remains available and shared-recipient edits always create a private
copy. Layered items offer authenticated downloads of the annotated render or
the redacted base without annotation marks. Redactions remain baked into the
base; never present that base as unredacted original content.

| Feature | Windows desktop | Web/PWA | Chrome extension |
|---|---|---|---|
| Screen/window/area | Native capture, hotkeys, crop/overlay | User-selected display/window/tab where supported; crop afterward | Tab capture; optional OS capture where supported |
| Full page | Via extension | Not guaranteed | Scroll/stitch supported pages |
| Clipboard | Manual + opt-in background monitoring | Manual paste/copy, subject to permissions | Manual/permission-supported; no always-on guarantee |
| Mobile | Not initially | View, paste, upload screenshots, edit/share; install on supported browsers | Desktop Chrome first |

Never bypass OS/browser permission prompts or restricted/protected screens. Automatic clipboard history must not overwrite another device's clipboard. No automatic screenshots.

## 4. Security essentials

- Verify identity AND current admin approval on every protected action. Account suspension and share revocation deny subsequent reads/writes/downloads; previously downloaded copies cannot be recalled.
- Private Storage, RLS, least privilege, authenticated downloads, no service-role key in clients. Realtime events carry no content. No sensitive cache, logging or telemetry.
- Optional E2EE: encrypt content, thumbnails, OCR and sensitive metadata before upload; verified devices/recipient keys, wrapped keys, local search after unlock, recovery instructions and no silent plaintext fallback. Loss of recovery keys can mean loss of content. Review before releasing.
- Auto clipboard monitoring requires explicit consent, visible status, pause/stop and sensitive-text warnings (not guaranteed secret detection). Screenshots require user action.
- Flatten opaque redactions, remove original/thumbnail/OCR remnants when requested. Treat all user content as untrusted. Admin manages accounts, not routine private content.
- Detailed mandatory rules and prohibited practices: [AGENTS.md](AGENTS.md).

## 5. Development phases

| Phase | Work | Acceptance |
|---|---|---|
| 1 | Fresh monorepo, bilingual UI, real OTP/Google/Turnstile, admin approval | Build/tests pass; non-approved and unrelated users denied |
| 2 | Web/PWA, screenshot and text library, device sync, sharing, expiry, admin controls | Two devices on different networks sync; revocation/expiry tested |
| 3 | Windows standalone installer, tray, hotkeys, screen/window/area capture, clipboard monitor | Multi-monitor/DPI, privacy controls and duplicate handling tested |
| 4 | Chrome extension, tab and full-page capture | Restricted-page behavior, minimal permissions and packaging tested |
| 5 | Editor, local Arabic/English OCR, E2EE | Irreversible exported redaction; OCR, E2EE tamper, sharing and recovery tests |
| 6 | Release security, quota/cleanup, device/RTL/accessibility tests, deployment | Recovery/rollback tested, privacy policy, costs and release approved |

Release completed features only. Before public launch, review Bahrain PDPL, cross-border transfers, data regions and privacy/deletion/export obligations with appropriate legal/security review.

## 6. Cost and suggested defaults

- Start free. Supabase Free currently lists 500 MB database, 1 GB files, 5 GB egress and 5 GB cached egress; inactivity can pause projects. Monitor quotas and backup/reliability needs.
- Approved pilot limits: 7-day expiry, permanent save within quota, 256 MB/user, 250 screenshots/account, 5 MB/image, 64 KiB/text; global alert at 80% storage. Layered screenshots store one redacted base PNG plus editable annotation JSON; merged PNGs are rendered on demand and never persisted as a second copy.
- Cloudflare Pages static hosting and Turnstile offer free plans. Public OTP requires a separate custom SMTP provider; check free-tier delivery limits. SMS may cost per message. Chrome Store registration has a fee; Windows signing may cost extra.
- No spending or commercial billing without Aqeel's approval. Review whether the public GitHub repo should be private before commercial launch.
- Development approval notices run on a two-minute schedule with a four-attempt rolling 24-hour cap to reserve free email capacity for OTP. The admin dashboard remains the source of truth; no email-based approval links.

Suggested future improvements: verified QR device pairing, quick tray search/paste, duplicate detection, lossless image compression, session/device management, secure export and usage dashboard. No billing, video capture, cloud OCR or public links unless agreed.

## 7. Official references

- Supabase: [pricing](https://supabase.com/pricing), [email OTP](https://supabase.com/docs/guides/auth/auth-email-passwordless), [SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Storage](https://supabase.com/docs/guides/storage/security/access-control), [Realtime](https://supabase.com/docs/guides/realtime/authorization), [Cron](https://supabase.com/docs/guides/cron).
- Cloudflare: [Pages pricing](https://developers.cloudflare.com/pages/functions/pricing/), [Turnstile](https://developers.cloudflare.com/turnstile/plans/), [token validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/); [Vercel terms](https://vercel.com/legal/terms).
- Electron: [capture](https://www.electronjs.org/docs/latest/api/desktop-capturer), [clipboard](https://www.electronjs.org/docs/latest/api/clipboard), [shortcuts](https://www.electronjs.org/docs/latest/api/global-shortcut), [security](https://www.electronjs.org/docs/latest/tutorial/security), [Forge](https://www.electronforge.io/).
- Chrome: [tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs), [MV3](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3), [policies](https://developer.chrome.com/docs/webstore/program-policies/policies), [registration](https://developer.chrome.com/docs/webstore/register).
- MDN: [screen capture](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia), [clipboard](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API), [PWA](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable).
- [Tesseract.js](https://github.com/naptha/tesseract.js), [Arabic OCR data](https://github.com/tesseract-ocr/tessdata/blob/main/ara.traineddata), [libsodium AEAD](https://doc.libsodium.org/secret-key_cryptography/aead), [Bahrain PDPL](https://www.pdp.gov.bh/en/assets/pdf/regulations.pdf).

Recheck versions, licenses (including models/icons), limits and compatibility before installing. Use original assets; check name/trademark availability before commercial launch.
