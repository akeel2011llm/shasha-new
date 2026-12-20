# Shasha | Claude Code instructions

Read [AGENTS.md](AGENTS.md) and [PROJECT_PLAN.md](PROJECT_PLAN.md) first. Use [MASTER_PROMPT.md](MASTER_PROMPT.md) once to start development.

- New project only: https://github.com/akeelebrahim/shasha. Do not migrate ShopEz.
- Follow the approved scope, safety rules and phased plan. Do not preload the whole repository; inspect only files relevant to the current task.
- Prefer native tools, small complete changes, reuse and deterministic checks. Avoid unnecessary agents, plugins, dependency installation, repeated audits and speculative complexity.
- Request only essential missing information or approvals: provider project/account, credentials configured securely by owner, spending or destructive/production actions.
- Do not ask the owner to paste secrets into chat. Do not use paid APIs or install global tools without approval.
- Do not create a repository MEMORY.md. Use Claude Code Auto Memory for durable non-secret decisions and unresolved issues when enabled.
- Use the same development contract as Codex: read the source, make a real implementation, test, then give a brief status with changed files, checks, limitations and next step. Never report unfinished or simulated behavior as complete.
