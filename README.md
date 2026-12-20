# Shasha

Private cross-device screenshot and clipboard library. Fresh app, not ShopEz.

## Phase 1 setup

1. Use Node.js 24 and npm. Run `npm ci` and `npm run dev` from the repository root.
2. Create a dedicated free Supabase development project. Do not reuse any other app's project. Apply the two versioned SQL migrations under `supabase/migrations/` in order, once, through the SQL editor or Supabase CLI. The dedicated Shasha-Dev project already has both applied. Its changes are additive on a new project; use a disposable project to test migration rollback/recreation, never reset a live database.
3. Set up custom SMTP and confirmed email login. In BOTH the Confirm signup and Magic Link/OTP templates, use the six-digit `{{ .Token }}` instead of a sign-in link. Set OTP expiry to 600 seconds and enforce Auth sending/verification rate limits. Keep SMS provider disabled.
4. Configure Cloudflare Turnstile in Supabase Auth bot protection and use the matching public site key. Use the secret only in the Auth provider configuration. Set the exact permitted site origin and redirect URL (`http://127.0.0.1:5173/` for development). If desired, configure Google OAuth with the correct callback and verified consent settings. Google still requires approval.
5. Copy `apps/web/.env.example` to `apps/web/.env.local`. Enter only the project URL, publishable key and public Turnstile site key. Set `VITE_AUTH_READY=true` only after custom SMTP, both OTP templates and server-side Turnstile are configured. Set `VITE_ENABLE_GOOGLE=true` only after Google is configured. Restart Vite. Until these prerequisites are complete, sign-in is intentionally disabled.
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

`npm run preview` serves the built application. The PWA registers a no-cache worker; no private content is cached. The app shell is bilingual and responsive. All later-phase capture, upload, sync, OCR, sharing, SMS enablement and E2EE functionality is intentionally absent; no mock data or simulated sign-in.

## Project instructions

- [PROJECT_PLAN.md](PROJECT_PLAN.md): scope and phased architecture
- [AGENTS.md](AGENTS.md): mandatory engineering/security rules
- [CLAUDE.md](CLAUDE.md): Claude Code workflow
- [MASTER_PROMPT.md](MASTER_PROMPT.md): implementation startup prompt
