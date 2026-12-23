# Shasha

Private cross-device screenshot and clipboard library. Fresh app, not ShopEz.

## Phase 1 setup

1. Use Node.js 24 and npm. Run `npm ci` and `npm run dev` from the repository root.
2. Create a dedicated free Supabase development project. Do not reuse any other app's project. Apply the versioned SQL migrations under `supabase/migrations/` once, in filename order, through the SQL editor or Supabase CLI. Shasha-Dev already has every migration through `20261221071458_phase2_screenshot_cleanup_modern_key.sql` applied; `20261223090000_phase2_share_lists.sql` is pending owner review. Migrations are additive on a new project; use a disposable project to test migration rollback/recreation, never reset a live database.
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

`npm run preview` serves the built application. The PWA registers a no-cache worker; no private content is cached. The app shell is bilingual (English/Arabic with RTL), responsive and keyboard accessible.

## Current scope

- Text library: private text saved by the signed-in user, approved-recipient sharing by email, revocation, and retention of Until deleted (default), One day or Seven days. Text polls compact metadata and downloads bodies only for new items.
- Screenshot library (requires `VITE_SCREENSHOT_READY=true`): explicit capture or PNG/JPEG upload (JPEG converted locally to PNG), approved-recipient sharing, revocation, retention and deletion. Previews are cached locally per session and refreshed only for new or changed items.
- Access (admins only): server-side paginated, searchable and filterable account list with confirm-before-change status updates. Admins do not gain access to other users' private items.
- Account: read-only profile facts and privacy notes. Device/session management, public links, OCR/editing, E2EE, SMS sign-in, the Windows app and the Chrome extension are not part of this pass.
- Sharing recipient lists call the owner-only `list_clipboard_shares` / `list_screenshot_shares` RPCs. Before migration `20261223090000_phase2_share_lists.sql` is applied, item details stay usable and show an "unavailable" note for the share list instead of failing.

No mock data or simulated sign-in is used. Live end-to-end verification of this pass in Shasha-Dev is still pending; see [PROJECT_STATUS.md](PROJECT_STATUS.md).

## Project instructions

- [PROJECT_PLAN.md](PROJECT_PLAN.md): scope and phased architecture
- [AGENTS.md](AGENTS.md): mandatory engineering/security rules
- [CLAUDE.md](CLAUDE.md): Claude Code workflow
- [MASTER_PROMPT.md](MASTER_PROMPT.md): implementation startup prompt
