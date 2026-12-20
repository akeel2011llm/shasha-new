# Shasha | Phase 1 status

Updated 20 December 2026.

## Complete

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

## Approval notification setup and recovery

1. Create a new Resend sending-only key restricted to `shasha.gulfit.me`. Do not modify the existing OTP SMTP key.
2. Store the key directly in Shasha-Dev Vault as `shasha_approval_resend_key`. Never copy the value into chat, source, SQL logs, or environment files. Only configure after both migrations are applied.
3. Cron runs every two minutes; a separate committed reservation precedes each send. Notices address current verified approved admins only and contain no applicant email or action link. A four-attempt rolling 24-hour pilot cap and three attempts per notification preserve free quota; notices can be delayed during bursts or outages. The admin dashboard remains authoritative. Provider HTTP 2xx means accepted, not delivered.
4. Verify the queue state with an aggregate query and confirm delivery in Resend, without exposing secrets or identities in logs. To pause, use Cron dashboard to deactivate `shasha-approval-notifications`. Remove/revoke only the dedicated notice key if necessary; keep OTP configuration intact. Do not rewind a failed notification outside the idempotency window without reviewing provider delivery and current account status.

## Next checkpoint

Second-user real emailed OTP, admin notification and the approval/suspension/reactivation lifecycle are verified. Next, test repeat sign-in. Enable Google only after OAuth configuration is complete. Review mobile and session behavior.

Phase 1 is not yet release-ready. Email OTP, registration approval and suspension/reactivation work on the local development preview; repeat sign-in, Google OAuth and further responsive/session tests remain. SMS, upload, clipboard synchronization, capture, sharing, OCR and E2EE are later phases; no simulated functionality or public deployment.

