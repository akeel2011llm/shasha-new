# Shasha | Project status

Updated 23 December 2026.

## Phase 2 workspace polish (local work, branch `phase2/workspace-polish`, not yet committed or deployed)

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

Not yet verified / pending:

- `20261223090000_phase2_share_lists.sql` has **not** been applied to Shasha-Dev. Until the owner applies it, the app shows the share list as unavailable while item details, sharing mutations, retention and deletion still work.
- No live Shasha-Dev requests were made for this pass. Live tests still required: apply migration; owner-assisted checks with both approved accounts and clearly labelled disposable items for text and screenshot share/list/revoke, suspended recipient and owner denial, timed expiry and cleanup, real PNG/JPEG upload on desktop and Android, PWA install/relaunch and cross-network use.
- Screenshot upload remains gated by the ignored local `VITE_SCREENSHOT_READY` flag; the committed example stays `false`.
- No commits, push or deployment yet. Release readiness is still not claimed (see earlier checkpoints below).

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
