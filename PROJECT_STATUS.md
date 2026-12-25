# Shasha | Project status

Updated 25 December 2026. Earlier dated sections below are historical snapshots; use the current section for rollout status.

## 25 December 2026 — authorized Supabase backend rollout, first safe step

- Owner signed in as `akeel2011llm@gmail.com` and authorized changes to `leuzlmsduuozdavpujha`. Supabase labels it **Shasha-Dev**, but the CLI targets its production branch and the public sites use this project.
- Read-only checks confirmed the three previously unrecorded migrations (`20261223090000`, `20261224090000`, `20261224090100`) already had their expected functions, grants and share timestamp column. Repaired **migration history only** to mark them applied; did not rerun their SQL. The layered migration was then the sole pending file.
- Applied `20261225090000_phase2_screenshot_layers.sql` transactionally. Post-check: 3 existing screenshot rows and 1 share remain; approved clients retain `id`/`object_path` SELECT but cannot directly SELECT `annotations`; four new public layered RPCs and the owner-only Storage base policy exist. No data reset or client upload was attempted.
- Deployed `screenshot-cleanup` version 4 with JWT verification still disabled (its wrapper requires the existing secret); `screenshot-upload` remains version 7. **Do not publish the layered web frontend as a complete feature yet:** layered uploads are not live. The in-place replacement path needs a staged/recoverable design before deploying a new upload function.
- Supabase reports no hosted backups or PITR for this project. A schema-only CLI dump was attempted but could not run because Docker/Podman is not installed; the incomplete empty file was removed. A complete recovery plan and ordinary-session live tests remain release blockers.

## 25 December 2026 — layered screenshots, panning, shortcuts and UI pass (local only)

- Added private editable annotation layers and a redacted base PNG alongside the flattened PNG, with owner-only RPC access, layered quota accounting, server-side payload validation, authenticated base downloads, and cleanup for both objects. New SQL migration: `20261225090000_phase2_screenshot_layers.sql`; both `screenshot-upload` and `screenshot-cleanup` need deployment after the migration. No production database or function changes were made in this pass.
- Space-drag pans the zoomed editor in both axes; drawing does not leave selection handles visible. Screenshot previews receive focus after capture/import/upload. Account has distinct per-device in-app capture shortcuts and shows browser-reported extension shortcuts; when the extension is absent, suggested keys are explicitly labelled as suggestions. Removed the duplicate header workspace navigation. Rebuilt the extension ZIP at `apps/web/public/downloads/shasha-extension.zip`.
- `npm run typecheck`, `npm test` (52/52) and `npm run build` pass; Vite still reports the non-fatal >500 kB chunk warning. A temporary local headless Edge harness with stubbed network responses (not shipped and **not** proof of real backend behavior) passed 137 browser checks with no console errors. It exercised layered copy/replace/reopen, redaction exclusion, flat saves and fallback, Space pan, selection visibility, shortcut recording/conflicts, mocked extension shortcut announcements, and EN/AR responsive layouts at desktop/tablet/mobile widths. This pass found and fixed stacked-layout header overflow at 768 px.
- **Rollout blocker:** the current Supabase CLI account receives HTTP 403 for `functions list` on project `leuzlmsduuozdavpujha`; it cannot apply the migration or deploy functions here. Do not ship the layered frontend alone as a complete feature. An older upload function can only save the flattened image and the UI explicitly reports this fallback.
- **Known risk:** current replace-in-place upload overwrites Storage before metadata finalization. A partial failure can change pixels without a success response; the UI now asks users to refresh before retrying instead of claiming the original is unchanged. Make replacement atomic or recoverable and test with real Storage before release.
- Still required: owner-authorized migration and function deployment, ordinary-user live authorization/storage/expiry/revocation checks, real-browser extension command/capture and OCR QA, and explicit production release approval. Cloudflare Turnstile hostname allowlisting for `shasha.akeel2011.workers.dev` is not yet confirmed.

## Phase 2 additions: paper workspace, annotation, scrolling capture, share picker (commit `e11ef53` on branch `phase2/workspace-polish`, pushed; `main` unchanged pending migrations)

Decisions approved for this pass:

- Use the supplied Paper UI kit as the layout language: warm paper surfaces, self-hosted JetBrains Mono / IBM Plex Sans Arabic, ink-bordered "pop" controls and a sidebar / sheet / guide-rail shell (stacked at 701–1180 px, mobile drawer at ≤700 px) with the Shasha navy/blue accent, bilingual EN/AR copy, RTL logical properties, light/dark paper themes and reduced-motion support.
- Screenshot annotation: arrows, rectangles, ellipses, pen, highlighter, text labels, numbered markers and permanent pixelation redaction; the flattened PNG goes through the existing validated upload path.
- Annotation save destination is a device-local Account setting: save as a copy (default) or replace the original with an explicit confirmation. The replace path keeps item identity, shares and storage path, then forces a preview re-download.
- Share picker: no manual email typing. A dropdown lists verified approved accounts (excluding the caller and accounts that already have access) with a search filter; verified approved users may see other approved users' emails. Sharing mutations still call the existing server-validated RPCs.
- Scrolling capture: a Chrome/Edge MV3 extension for long portrait and wide landscape pages (primary, desktop) plus an experimental in-app assisted capture (`getDisplayMedia`, manual scrolling, on-device stitching). Captures arrive as an unsaved preview; nothing is saved until the user saves it.

Backend and extension additions (not yet applied/deployed/loaded in Shasha-Dev):

- `supabase/migrations/20261224090000_phase2_share_recipients.sql`: owner-checked `public.list_share_recipients()` returning verified approved accounts excluding the caller. Pending owner application.
- `supabase/migrations/20261224090100_phase2_screenshot_replace.sql`: `prepare_screenshot_replace` / `finalize_screenshot_replace`. Pending owner application.
- `supabase/functions/screenshot-upload/index.ts`: handles `x-replace: true` (service-role overwrite in place after ownership/active/quota/Storage-size checks; metadata finalized only after the stored size matches) and allows the header in CORS. Pending redeploy.
- `apps/extension/`: MV3 manifest, popup, background worker, offscreen stitcher and import bridge. Loads unpacked manually; no Shasha tokens are stored in it, and host access is limited to Shasha origins. Details in [apps/extension/README.md](apps/extension/README.md).

Locally verified on 24 December 2026:

- `npm run typecheck` passes; `npm test` passes 36 tests; `npm run build` succeeds (only the existing Vite >500 kB chunk-size warning). New tests cover share-recipient RPC semantics and denial, replace RPC ownership/active/size/finalization rules, annotation drawing/serialization helpers, scroll-overlap/stitching/layout helpers, library helper changes and extension capture planning/URL rules; i18n EN/AR parity remains green.
- A temporary headless-browser harness outside the repository (stubbed network responses, not shipped) passed 209 checks with zero console errors and zero unhandled requests. It exercised: text filter counts, search and empty state, metadata-only refresh and new-item body fetch; composer focus/save; delete cancel/confirm; drawer focus, scroll lock, Escape and focus restore; share list status; picker exclusion of caller/hidden existing/pending-suspended-rejected accounts, filtering, empty state, revoke and share; retention changes; PNG upload through the file input, preview; annotation editor driven with real mouse events (arrow, undo/redo, rectangle, ellipse, pen, highlighter, numbered markers, text-label validation including Arabic text, redact), Apply, save, delete; existing-screenshot annotation in copy mode (original untouched); Account save-mode switch persisted to localStorage; replace mode labels and confirmation cancel/confirm, mock in-place replace preserving shares and forcing one re-download; extension `postMessage` import bridge (malformed payload error plus acknowledgement, valid capture opening the Screenshots preview, duplicate replay acknowledged but ignored, save, delete); experimental assisted capture with a canvas-stream stub (zero-frame state, screen-share start, overlap detection and error on non-overlapping frame, three-frame stitch to a 320×1000 preview, share tracks stopped after stitch, landscape mode, Escape close); theme toggle and persistence; admin server-side paging/search/filter/approve; responsive EN and AR at 1180/1024/768/390/320 px with no horizontal overflow, no clipped top-bar controls and no controls below 24 px, RTL drawer opening from the inline-start edge; annotation and assisted-capture dialogs fitting at 390 px in Arabic.
- Sign-in screen rechecked in English (1440/768/390) and Arabic (390): single column on stack/mobile, no horizontal overflow.

Not yet verified / pending:

- `20261224090000_phase2_share_recipients.sql` and `20261224090100_phase2_screenshot_replace.sql` have **not** been applied to Shasha-Dev, and `screenshot-upload` has **not** been redeployed. Until then the live app shows the picker and replace flows as unavailable/error, and replace uploads would fail at the gateway's CORS header check.
- The Chrome/Edge extension has not been loaded in a real browser and no live page capture has been attempted; automated tests cover only the pure planning/URL rules.
- Assisted capture was exercised only with a stubbed `getDisplayMedia` stream in headless Edge; real screen/tab sharing, scrolling and stitching on desktop Chrome/Edge are unverified. Experimental feature; mobile browsers do not support `getDisplayMedia`.
- No live Shasha-Dev requests were made for this pass. Owner-assisted checks still required after applying migrations and redeploying: picker listing/exclusion/share/revoke, copy-mode annotate and save, replace-mode annotate with confirmation plus re-download on another device, extension long and wide capture from a normal page into Shasha, assisted capture from a real shared tab/window, bidi/Arabic text labels in annotations, and 320 px mobile dialog checks on a real phone.
- Release readiness is not claimed.

## Phase 2 workspace polish — first pass (commit `812f9b1`, owner-confirmed in Shasha-Dev)

Decisions approved for this pass:

- Calm private-workspace redesign keeping the navy/blue identity, with separate Text and Screenshots views.
- Default retention is Until deleted; One day and Seven days remain available per item.
- Device/session management is deferred; Account shows read-only profile facts and privacy notes.
- Share controls live in the item details drawer/modal: recipient list with status, revoke, add, retention, delete.
- Admin list, counts, search and status filter are server-side (25 per page); admins do not gain access to private libraries.
- Backend change is additive and versioned: `supabase/migrations/20261223090000_phase2_share_lists.sql` adds `created_at` to screenshot shares and owner-only no-arg `list_clipboard_shares()` / `list_screenshot_shares()` RPCs.

Locally verified on 23 December 2026:

- `npm run typecheck` and `npm run build` pass; `npm test` passes 20 tests, including the PGlite migration test for owner-only share lists, recipient status, revocation, expiry and denial for suspended owners/anonymous callers, plus i18n parity and library-helper tests.
- Sign-in screen checked in English and Arabic at 320, 390, 768, 1024 and 1440 widths: no horizontal overflow, no undersized controls, RTL layout correct.
- Workspace views (Text, Screenshots, Account, Access, details drawer, delete confirmation, preview panel) exercised in a temporary headless-browser harness outside the repository with stubbed network responses: 138 checks passed across EN/AR at desktop, tablet and phone widths, with no console errors. Checks covered: filters and counts, search and empty state, metadata-only polling and new-item body fetch, cached screenshot previews, composer focus handling, add/revoke/invalid-email/rejected share, retention changes, delete cancel/confirm, Escape/focus restore/scroll lock, PNG upload and delete, server-side admin paging/search/filter/approve, language toggle, no overflow and all navigation tabs visible. The harness found and we fixed an admin search-debounce bug that reset the page to the first page, and a mobile navigation clipping issue.
- The temporary harness is QA tooling only; it is not part of the app, which contains no mock data or simulated sign-in.

Follow-up:

- `20261223090000_phase2_share_lists.sql` was applied to Shasha-Dev by the owner and the owner confirmed the live Phase 2 checks for this pass. The commit was pushed to the remote `main` and `phase2/workspace-polish` branches.
- Screenshot upload remains gated by the ignored local `VITE_SCREENSHOT_READY` flag; the committed example stays `false`.
- Release readiness is still not claimed (see earlier checkpoints below).

## Phase 1 complete

- Original bilingual React/TypeScript PWA shell, sign-in/OTP client, Google OAuth option, pending/denied states and admin user approval implementation.
- Dedicated Shasha-Dev Supabase project in CallsDash organization, Mumbai region; project creation quoted $0/month. No existing app was changed.
- Two applied migrations, version-matched to the repository: 20261220174941 phase1_access and 20261220175027 phase1_audit_hardening.
- Live database verified: RLS enabled; anonymous profile access and direct role/status edits denied; private media bucket; unknown identity denied approval/admin access. Supabase security advisors returned no findings. Two new unused foreign-key indexes are retained for future data.
- Local checks: TypeScript, four Node/PGlite tests, Vite build and English/Arabic desktop preview passed. PGlite tests use a disposable PostgreSQL database with Auth/Storage stubs; they are not live sign-in tests.
- Supabase Auth email provider and confirmation enabled; six-digit OTP expires in 600 seconds. Phone and anonymous sign-in disabled. Signup/sign-in and verification rate limits set to 10 requests per five minutes per IP. Exact local site and redirect URLs configured.
- Cloudflare managed Turnstile widget created for 127.0.0.1 only; Supabase Auth attack protection saved with the corresponding secret, which is not in app files.
- Local environment contains the dedicated project's public URL, publishable key and public Turnstile site key; these are ignored by Git. No secret credentials committed. `VITE_AUTH_READY=true` was enabled locally after provider configuration; the committed example stays fail-closed.
- Resend sender domain `shasha.gulfit.me` verified (all three DNS records). Three new records added to the Hostinger `gulfit.me` DNS zone: `resend._domainkey.shasha` (TXT), `rsend.shasha` and `send.shasha` (CNAME). No existing record or nameserver changed. Receiving remains disabled.
- Dedicated sending-only Resend key restricted to `shasha.gulfit.me`, stored in Supabase custom SMTP only. Sender `noreply@shasha.gulfit.me`, TLS port 465; email rate configured at four per hour. Both signup and repeat sign-in templates saved with bilingual instructions and `{{ .Token }}`.
- Live owner signup verified: Turnstile passed, real six-digit email delivered, owner confirmed the code, and the app withheld protected content while awaiting approval. Verified the intended owner was the only pending identity selected for bootstrap and no prior admin existed; updated exactly one profile to approved/admin. The user's ordinary authenticated session displayed Manage user access. No owner identifiers in this repository.
- Typecheck, four tests and production build also passed after enabling local authentication. Vite dev dependency prebundling hit Windows sandbox access restrictions, so the built preview served on the configured exact origin `http://127.0.0.1:5173/` instead.
- Second-user email OTP request accepted by live Auth; three quick retries received HTTP 429 during the configured 60-second cooldown. The client now distinguishes cooldown, CAPTCHA and other request errors, preserves the cooldown when switching email or entering a previously requested code, and provides an existing-code entry path. Restored UTF-8 Arabic translations and UI symbols in source. Typecheck, five tests and production build passed. Second-user email confirmation is still pending.
- Second user subsequently verified their email; their ordinary authenticated session showed Awaiting approval and the admin's real session showed one pending request after refresh. Admin notifications were requested separately.
- Applied migrations 20261220204555 approval_notifications and 20261220204809 approval_notification_delivery to Shasha-Dev. The private queue contains one verified pending registration and zero send attempts. The scheduled worker uses synchronous HTTP, not the temporary pg_net request table (hosted extension grants prevented fully revoking access). No notification secret was stored or transmitted via pg_net. Client role access to the private queue, worker and Vault secret view is denied. RLS has no client policy by design. The advisor also reported leaked-password protection disabled; the app uses email OTP, and password-provider policy needs release review.
- Typecheck, six tests (including notification eligibility, cancellation, retry idempotency and private-access checks in disposable PostgreSQL with network/Vault stubs) and build passed.
- The dedicated notification key was stored in Vault by the owner. Corrected its name without exposing its value or changing the OTP SMTP key. Live notification worker reserved and sent one notice, with HTTP 200 and state `accepted` on the first attempt. Resend's Emails dashboard confirmed `Delivered` for the administrator notification; the new account remains pending manual approval. Cron job runs succeeded.
- Live second-user lifecycle passed: admin approved the verified registration; ordinary user's separate session opened the workspace (no admin controls). Admin suspended that account; reopening the same user session showed Suspended and withheld the workspace. Admin reactivated it; Refresh status returned the user to the workspace. Verified database audit contains pending-to-approved, approved-to-suspended, suspended-to-approved, each once. Both test accounts are currently approved, no account removed. Future content-access tests are required when Phase 2 implements storage and sharing.
- Repeat sign-in test: signed out the ordinary user and requested one new OTP; live Auth returned HTTP 429 `over_email_send_rate_limit`. The updated client displayed the cooldown message instead of the misleading invalid-address error. Do not retry repeatedly: the four-per-hour pilot quota remains configured. Repeat authentication verification is still pending; user remains approved but signed out.
- Responsive check: desktop and mobile English/Arabic sign-in and administrator views observed. Replaced the cramped mobile admin table with labeled account cards (desktop/tablet retain semantic table headers). At narrow 320px viewport, removed scrollbar-related horizontal overflow and selected Cloudflare's supported compact CAPTCHA below the 300px container minimum; the real widget showed Success. The admin card at 320px had no horizontal overflow and action buttons fit in both languages; 390px cards and 768px tablet layout verified. Restored language and browser viewport. Typecheck, six tests and production build passed.

## Approval notification setup and recovery

1. Create a new Resend sending-only key restricted to `shasha.gulfit.me`. Do not modify the existing OTP SMTP key.
2. Store the key directly in Shasha-Dev Vault as `shasha_approval_resend_key`. Never copy the value into chat, source, SQL logs, or environment files. Only configure after both migrations are applied.
3. Cron runs every two minutes; a separate committed reservation precedes each send. Notices address current verified approved admins only and contain no applicant email or action link. A four-attempt rolling 24-hour pilot cap and three attempts per notification preserve free quota; notices can be delayed during bursts or outages. The admin dashboard remains authoritative. Provider HTTP 2xx means accepted, not delivered.
4. Verify the queue state with an aggregate query and confirm delivery in Resend, without exposing secrets or identities in logs. To pause, use Cron dashboard to deactivate `shasha-approval-notifications`. Remove/revoke only the dedicated notice key if necessary; keep OTP configuration intact. Do not rewind a failed notification outside the idempotency window without reviewing provider delivery and current account status.

## Latest screenshot checkpoint

- Shasha-Dev cleanup uses secret-key authentication, with a Vault key and a scheduled job. An authenticated invocation returned 204 and an unauthenticated invocation returned 401. The scheduled job is active; deletion of an actual expired image has not yet been observed.
- The user requested deletion of the test screenshot. A manually invoked cleanup removed both metadata and the Storage object; actual timed expiry cleanup remains untested.
- The local 4173 preview enables screenshot storage for development. A real approved user captured and saved an image. The second approved account downloaded the shared image, and it disappeared after revocation and refresh. The test image remains in the owner account.
- Fixed the upload preflight to allow x-client-info. Simplified the preview to show one capture workflow. Typecheck and build passed. Cross-network testing, expiry and actual deletion remain pending. The preview is not a production release.

## Next checkpoint

Screenshot development setup: migrations 20261221064551 and 20261221064605 are applied in Shasha-Dev. Upload and cleanup Edge Functions are deployed with gateway JWT verification; screenshot upload remains disabled in the UI until cleanup is configured and verified. The cleanup scheduler uses a private Vault secret and synchronous HTTP to avoid exposing a key through the pg_net request table. The scheduler is inert while the secret is missing. Private bucket and RLS remain enabled; direct authenticated inserts and anonymous reads are denied. Thirteen local tests, typecheck and build passed. Real upload, authenticated download, share, revocation, expiry, cleanup and cross-network tests are pending. Developer must not put the service-role credential in source, logs, or chat.

Screenshot work includes a bounded PNG structure check, tests for malformed and oversized images, a cleanup worker and additional canvas cleanup. PNG checks do not fully decode image data. Worker authentication, scheduling, upload/cleanup races, screenshot authorization and cross-network transfer remain unverified.

Quota reservation, finalization and private read/sharing rules have local PostgreSQL checks. The user reported local capture preview working; this has not been independently verified from the live page. The screenshot UI remains disabled pending cleanup setup and live tests.

Local screen capture preview is implemented in the development web UI. Screen selection requires a user action and browser permission. The capture remains local; screenshot upload, cloud storage and sharing are not implemented. Typecheck, nine tests and build passed. Browser capture and mobile compatibility need user-assisted verification.

Clipboard expiry: migration 20261221055112 applied to Shasha-Dev. An owner may choose permanent storage, one day or seven days. RLS blocks expired items; a daily database job deletes expired clipboard records. Existing items remain permanent unless changed. Nine local tests, typecheck and build passed; the real scheduled cleanup has not yet been observed. No screenshots or screenshot deletion are covered by this job.

Phase 2 clipboard sharing: migration 20261221054745 applied to Shasha-Dev. The two ordinary signed-in account sessions verified sharing a harmless test item, reading it as recipient, and losing access after revocation and refresh. Eight local tests and build passed. Sharing by exact approved recipient email is limited; no public links. Test items remain in each account. Image storage, device controls, configurable expiry and full Phase 2 testing remain incomplete.

Phase 2 clipboard pilot: migration 20261221052659 applied to Shasha-Dev; private text library connected locally. Live admin session successfully saved and read a harmless development test entry, which remains in that account. RLS is enabled, anonymous access and direct inserts are denied. Local PostgreSQL tests cover owner isolation and suspended access; live cross-account and suspension checks remain pending because the second user was signed out. Seven tests, typecheck and build passed. Text remains until explicitly deleted; pilot limits are 500 items, 5 MiB total and 64 KiB per item. These limits were selected for development and need product review. No end-to-end encryption, image upload or sharing in this phase yet.

Second-user real emailed OTP, admin notification and the approval/suspension/reactivation lifecycle are verified. Next, test repeat sign-in. Enable Google only after OAuth configuration is complete. Review mobile and session behavior.

Phase 1 is not yet release-ready. Email OTP, registration approval and suspension/reactivation work on the local development preview; repeat sign-in, Google OAuth and further responsive/session tests remain. SMS, upload, clipboard synchronization, capture, sharing, OCR and E2EE are later phases; no simulated functionality or public deployment.
