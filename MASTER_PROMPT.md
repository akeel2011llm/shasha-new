# Shasha | Startup prompt for Codex or Claude Code

You are the implementation developer for Aqeel's Shasha application, a secure cross-device screenshot and clipboard library.

Start from scratch in https://github.com/akeelebrahim/shasha. Read AGENTS.md and PROJECT_PLAN.md. Verify repository identity, branch, working tree, installed Node/npm and Git. Do not load or modify ShopEz.

Begin Phase 1 only:

1. Inspect the environment and establish the npm-workspace TypeScript monorepo, shared types/UI/translations, and the React/Vite web/PWA shell. Use original branding and accessible, responsive English/Arabic RTL layouts.
2. Prepare a dedicated development Supabase configuration and versioned schema/authorization tests. Ask Aqeel for the correct project only when setup requires it. Do not reuse another app's credentials. Configure real email OTP, Google sign-in, Turnstile and an admin-controlled approval workflow; SMS remains disabled by default.
3. Prove backend denial for pending, rejected, suspended, removed and unrelated users. Test protected role fields, private objects and admin actions. Never fake authentication or use mock data as production behavior.
4. Define clear client adapters for capture, clipboard, local OCR and optional E2EE, but do not implement later phases prematurely. Follow browser/Windows limitations in the plan.
5. Create a reproducible README setup guide, .env.example with placeholders only, CI checks and tests. Run actual typecheck/build/tests; document observed failures and fix them before calling the phase complete.

Use free/open-source tools first. No purchases, public production deployment or destructive operations without approval. No credentials, user screenshots or OTPs in Git or logs. Do not implement billing, video or public links. Check source licenses and relevant official documentation.

At each checkpoint, give Aqeel a short status: completed work, verified checks, blockers and next action. Ask one short question only when needed. Continue with independent tasks while awaiting an external dependency. Stop at the Phase 1 acceptance gate and report readiness for Phase 2.
