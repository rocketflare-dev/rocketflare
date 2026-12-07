---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

In an app, `/rf-agent-docs`' check warns, instead of failing, on a kit rule's `paths:` glob that matches nothing, and the kit's plugin rules name the package form of each plugin path.

- `.claude/skills/rf-agent-docs/check.mjs`: a glob in a kit-owned rule (`guidance.kit`, `.claude/rules/kit/`) that matches no file is `!` in a copy, as a stale reference in kit text already was; in the kit repository and in the app's own rules it is still `✖`.
- `.claude/rules/kit/plugin-ui.md` adds `packages/plugin-*/src/ui/**`; `.claude/rules/kit/tools.md` adds `packages/plugin-*/src/server.ts`. Together with the package globs the other plugin rules already carried, every tree glob (`apps/web/src/plugins/*/…`) has its package form.

## How to apply

- Take `.claude/skills/rf-agent-docs/` and `.claude/rules/kit/` (kit guidance, replaced whole while the app has not changed it).
- An app whose check failed only on kit rule globs (all its plugins are packages) now passes; drop any workaround recorded for it.

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs --quiet` exits 0.
- `pnpm test config apps/web/tests/config/agent-docs-rule-globs.test.ts` passes.
