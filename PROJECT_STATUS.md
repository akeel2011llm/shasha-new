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
- Local environment contains the dedicated project's public URL, publishable key and public Turnstile site key; these are ignored by Git. No secret credentials committed. `VITE_AUTH_READY=false` blocks sign-in until the remaining email setup is finished.
- Resend sender domain `shasha.gulfit.me` created. Three new records added to the Hostinger `gulfit.me` DNS zone: `resend._domainkey.shasha` (TXT), `rsend.shasha` and `send.shasha` (CNAME). No existing record or nameserver changed. Resend verification submitted; one CNAME verified and two records remained pending. Receiving is disabled. No SMTP credential created yet.

## Next checkpoint

Wait for Resend sender domain verification. Create a sending-only API key restricted to `shasha.gulfit.me`, configure Supabase SMTP with `noreply@shasha.gulfit.me`, and set an email sending limit within the free allowance. The Supabase dashboard requires custom SMTP to edit email templates on its Free plan; configure Confirm signup and Magic link/OTP with `{{ .Token }}` before enabling sign-in. Test the live CAPTCHA and emailed OTP end-to-end. Enable Google only if its OAuth configuration is complete. Register and verify the owner's identity, bootstrap the first admin, then prove a second real user stays pending until approved and loses protected access on suspension. Review mobile and session behavior.

Phase 1 is not yet release-ready. Sign-in deliberately stays disabled until the full security configuration is present. SMS, upload, clipboard synchronization, capture, sharing, OCR and E2EE are later phases; no simulated functionality or public deployment.
