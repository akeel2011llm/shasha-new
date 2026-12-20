# Shasha | Engineering rules

Read PROJECT_PLAN.md for scope and implementation phases. This is a new app at https://github.com/akeelebrahim/shasha, main branch. Never import ShopEz code, Git history, credentials or databases.

## Do

- Verify remote, branch, clean working tree and target environment. Preserve unrelated work. Use separate development and production projects.
- Work one phase/task at a time. Implement, test and report evidence, blockers and one next step. Use succinct English, with Arabic translations in the UI.
- Prefer React/Vite/TypeScript, npm workspaces, Supabase, Electron and Chrome MV3. Share types, validation, translations and UI; isolate privileged platform adapters.
- Use accessible, responsive, keyboard-friendly UI, RTL logical properties and clear empty/error/loading/sync states. Test mobile, tablet, desktop, English/Arabic.
- Keep public registration separate from approval. A verified identity is not permission to use Shasha. Server checks active status for each protected action, not only JWT claims or routes.
- Enforce least-privilege database grants/RLS and private Storage on all operations. Test using ordinary user sessions, not service-role credentials. Admin status changes, share revocation and expiry must block fresh reads/writes/downloads. Realtime sends opaque refresh signals only.
- Prefer authenticated downloads over signed URLs, which may remain usable until expiry. Validate user ownership, recipient approval, device access, upload type/size, quotas, and permissions server-side. Apply rate limits, idempotency and durable cleanup.
- Require explicit local consent for capture and optional per-device clipboard monitoring. Provide visible pause/disable controls; never remotely trigger capture or secretly record screens/clipboard. Do not automatically write received items to another device's clipboard.
- Treat clipboard text as plain text and every capture as private. Sanitize filenames, render untrusted data safely, scrub temporary data, avoid content in telemetry and audit logs.
- Keep optional E2EE opt-in. Encrypt content/derivatives locally; verify and wrap keys for authorized devices/recipients. Use reviewed primitives, unique nonces and authenticated encryption. No invented crypto, silent downgrade or false claims; gate release on design/recovery/revocation tests and security review.
- Keep Windows renderer sandboxed and context-isolated, nodeIntegration off, tightly scoped validated IPC; bundle trusted UI and open OAuth in system browser with PKCE/state and verified callback. Use OS-backed protection for desktop secrets.
- Chrome MV3: minimum permissions, bundled executable code, explicit action for capture, no broad access by default. PWA: cache only public app shell; don't store sensitive API responses in service worker caches.
- Use Cloudflare Turnstile supported by Auth, validate challenges at trusted backend, protect both OTP signup/sign-in with rate limits. Use real email OTP templates and custom SMTP before public registration. Google sign-in still requires admin approval. SMS is disabled by default; only enable a configured provider after admin confirmation and cost review. Enforce the switch server-side, not only in UI.
- Store secrets in ignored local env or provider vaults; frontend uses only publishable values. Never log OTPs, access tokens, credentials or clipboard content.
- Add versioned migrations, rollback/recovery steps and meaningful unit/integration/authorization tests. Check typecheck, build and tests after changes. Review new dependencies for license, security and maintenance. Pin compatible versions with lockfile.
- Use free plans first; flag limits and real costs. Record decisions in PROJECT_PLAN.md if approved. Confirm paid tools, store fees or production releases before proceeding.

## Never

- Use mock auth or pretend uploads, sync, sharing, OCR, encryption or deletion succeeded.
- Bypass OS/browser protections, record in background without consent, capture password managers deliberately, expose public file buckets or grant admin ordinary content access.
- Commit .env, credentials, customer captures, personal data, signing keys, build output or dependencies. Read only the files needed for the current task.
- Reset existing data or run destructive migrations without recovery and explicit approval. Do not publish under an unverified account or configure paid services without approval.
- Claim Chrome Store approval, Windows signing, production readiness, security or app functionality without observed checks.
- Clone proprietary UI, copy unlicensed assets or add ads, billing, video recording or public sharing links without agreement.

## Release checklist

Real sign-in + approval; multi-device network sync; account/item/share/device negative tests; storage/expiry/orphan cleanup; clipboard opt-in and pause; valid capture on supported surfaces; bilingual OCR and redaction; E2EE review and tamper/recovery tests; mobile and RTL; installer and extension checks; secrets scan, dependency/license review, privacy policy and rollback. Document unsupported cases, actual checks and known risks.
