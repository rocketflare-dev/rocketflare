---
breaking: false
migrations: []
areas: [docs, tooling]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The kit's agent guidance keeps only what the code cannot say: five directory guides are gone, the root `KIT.md` is under 200 lines, and the config list moved to the code.

- Deleted, with each `CLAUDE.md` stub beside it: `apps/web/src/api/routes/KIT.md`, `apps/web/src/ui/KIT.md` and the `KIT.md` of `apps/web/src/ui/pages/{agents,chat,documents,settings}/`. Their rules are in `.claude/rules/kit/api.md` and `ui.md` (the mounts without `authMiddleware`, the SSO check on a sign-in path, identity changes through `replaceSession()`) or in the code's own header comments.
- `api.md`'s route anatomy is the public form a domain or a plugin uses: `requestCtx(c)`, `ctx.guard(…)`.
- Root `KIT.md`: the config variables are documented beside their schemas in each package's `src/config.ts` (`docs/CONCEPTS.md` §10, "Config"); the architecture tree says where code goes; the rules list is "`.claude/rules/kit/`, auto-loaded by path".
- The other directory guides, `.claude/rules/kit/code-quality.md` and the package READMEs lost what restated the code, and their stale paths, signatures and test locations are fixed.
- Skills: `rf-adapt`, `rf-plugin`, `rf-preflight`, `rf-upgrade`, `rf-mcp` and `rf-agent-replay` no longer name removed checks, the plugin sidecar, `.rej` files or a wrong eval filter; `rf-agent-docs`' `check.mjs` fails an unquoted frontmatter value holding `: `.
- `pnpm plugin` help no longer lists exit 4; `rename.mjs` says the RLS role keeps its name.

## How to apply

- `pnpm kit:upgrade` deletes each removed `KIT.md` the app has not changed, and lists one it changed: move what the app wrote there to the `CLAUDE.md` beside it, then delete the `KIT.md`.
- The `CLAUDE.md` beside each deleted `KIT.md` is the app's file, so the upgrade keeps it, and its `@KIT.md` line now imports nothing. If the app wrote nothing below that line, delete the `CLAUDE.md`; otherwise delete only the `@KIT.md` line and the ownership comment, and keep the app's text.
- A var the app looked up in the root `KIT.md`'s config list: read its package's `src/config.ts`, or `docs/DEPLOY.md`, "Secrets model".

## Conflicts to expect

An app that edited a deleted `KIT.md`, or the root `KIT.md`, gets the kit's diff to carry over by hand.

## Verify

- `grep -rl '^@KIT.md' --include=CLAUDE.md . | while read f; do test -f "$(dirname "$f")/KIT.md" || echo "$f"; done` prints nothing.
- `node .claude/skills/rf-agent-docs/check.mjs --quiet` reports no failure.
- `pnpm gate` passes.
