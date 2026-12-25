# Shasha

Private cross-device screenshot and clipboard library. Fresh app, not ShopEz.

## Phase 1 setup

1. Use Node.js 24 and npm. Run `npm ci` and `npm run dev` from the repository root.
2. Create a dedicated free Supabase development project. Do not reuse any other app's project. Apply the versioned SQL migrations under `supabase/migrations/` once, in filename order, through the SQL editor or Supabase CLI. On 25 December 2026, the three earlier Phase 2 migrations already installed manually were marked applied in the live Shasha-Dev migration history; `20261225090000_phase2_screenshot_layers.sql` and `20261225090100_phase2_screenshot_staged_replace.sql` were applied. `screenshot-cleanup` v5 and `screenshot-upload` v8 are live. The updated frontend **is not deployed yet**; live ordinary-user Storage and recovery tests remain release gates. Migrations are additive on a new project; use a disposable project to test migration rollback/recreation, never reset a live database. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for current rollout blockers.
3. Set up custom SMTP and confirmed email login. In BOTH the Confirm signup and Magic Link/OTP templates, use the six-digit `{{ .Token }}` instead of a sign-in link. Set OTP expiry to 600 seconds and enforce Auth sending/verification rate limits. Keep SMS provider disabled.
4. Configure Cloudflare Turnstile in Supabase Auth bot protection and use the matching public site key. Use the secret only in the Auth provider configuration. Set the exact permitted site origin and redirect URL (`http://127.0.0.1:5173/` for development). If desired, configure Google OAuth with the correct callback and verified consent settings. Google still requires approval.
5. Copy `apps/web/.env.example` to `apps/web/.env.local`. Enter only the project URL, publishable key and public Turnstile site key. Set `VITE_AUTH_READY=true` only after custom SMTP, both OTP templates and server-side Turnstile are configured. Set `VITE_ENABLE_GOOGLE=true` only after Google is configured. Set `VITE_SCREENSHOT_READY=true` only after private screenshot storage, the upload function, PNG validation and the cleanup job are deployed and verified. Restart Vite. Until these prerequisites are complete, the matching feature is intentionally disabled.
6. Register the owner's email and verify the real OTP. From the trusted SQL editor (not from the client), promote **only the verified intended first owner** using the exact UUID from Auth Users:

```sql
update public.profiles p
set role = 'admin', status = 'approved', updated_at = now()
from auth.users u
where p.id = u.id
  and u.id = 'REPLACE-WITH-VERIFIED-OWNER-UUID'::uuid
  and u.email_confirmed_at is not null;
```

Verify exactly one row changed and sign in again. Approve other verified registrations through the administrator page. Suspension or removal blocks future protected access; removal is a terminal access tombstone in Phase 1, not physical deletion of the Auth user. Permanent account/data deletion belongs to a controlled lifecycle later.

## Checks

`npm run typecheck`, `npm test`, `npm run build`. `npm run test:db` exercises the actual migration in disposable PostgreSQL/PGlite with Supabase Auth/Storage test stubs and role switching. It supplements, not replaces, tests against the actual dedicated Supabase project. Do not run fixtures against live projects.

`npm run preview` serves the built application. The PWA registers a no-cache worker; no private content is cached. The app shell is bilingual (English/Arabic with RTL), responsive and keyboard accessible. Fonts (JetBrains Mono and IBM Plex Sans Arabic, SIL OFL 1.1) are self-hosted under `apps/web/public/fonts/` so the strict `font-src 'self'` CSP is preserved. The workspace uses a paper-toned shell with light/dark themes and desktop/stack/mobile layouts, keeping the navy/blue Shasha accent.

## Current scope

- Text library: private text saved by the signed-in user, approved-recipient sharing through the account picker, revocation, and retention of Until deleted (default), One day or Seven days. Text polls compact metadata and downloads bodies only for new items.
- Screenshot library (requires `VITE_SCREENSHOT_READY=true`): explicit capture or PNG/JPEG upload (JPEG converted locally to PNG), approved-recipient sharing, revocation, retention and deletion. Previews are cached locally per session and refreshed only for new items and force-refreshed after a replace.
- Screenshot annotation: arrows, rectangles/ellipses, pen, highlighter, text labels, numbered markers and permanent pixelation redaction, flattened to PNG and saved through the validated `screenshot-upload` function. The Account screen stores a device-local preference: save as a new copy (default) or replace the original after confirmation. Replace calls `prepare_screenshot_replace` / `finalize_screenshot_replace` and uploads with `x-replace: true`, keeping the item identity, shares and path; it requires `20261224090100_phase2_screenshot_replace.sql` and the redeployed upload function.
- Scrolling capture: a Chrome/Edge MV3 extension in `apps/extension` captures long portrait or wide landscape pages of the active tab, stitches locally and hands an unsaved PNG preview to Shasha (no Shasha credentials in the extension; manual unpacked load, not yet verified live). An experimental in-app assisted capture shares a tab/window via `getDisplayMedia`, lets the user scroll and capture overlapping frames manually, and stitches them on-device into the same preview/save flow. Both downscale to the 5 MiB / 32 MP limits and document their limits honestly.
- Sharing recipient picker: no manual email typing; the share form lists verified approved accounts from the owner-checked `list_share_recipients()` RPC (excluding the caller) with a search filter, ready only after `20261224090000_phase2_share_recipients.sql` is applied. Sharing still goes through the server-validated `manage_clipboard_share` / `manage_screenshot_share` RPCs. Recipient lists call the owner-only `list_clipboard_shares` / `list_screenshot_shares` RPCs; if any of these migrations are missing, the affected controls show an unavailable/error note instead of failing.
- Access (admins only): server-side paginated, searchable and filterable account list with confirm-before-change status updates. Admins do not gain access to other users' private items.
- Account: read-only profile facts, privacy notes and the local annotation save preference. Device/session management, public links, OCR/E2EE, SMS sign-in, billing and the Windows app are not part of this pass.

No mock data or simulated sign-in is used. The live Shasha-Dev checks for the first workspace/share-lists pass were confirmed by the owner; live verification of the new migrations, redeployed upload function, extension and assisted capture is still pending; see [PROJECT_STATUS.md](PROJECT_STATUS.md).

## Project instructions

- [PROJECT_PLAN.md](PROJECT_PLAN.md): scope and phased architecture
- [AGENTS.md](AGENTS.md): mandatory engineering/security rules
- [CLAUDE.md](CLAUDE.md): Claude Code workflow
- [MASTER_PROMPT.md](MASTER_PROMPT.md): implementation startup prompt
