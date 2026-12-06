---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's agent guidance drops paths that no longer exist and adds what agents working in copies with app-owned plugins kept missing: the gate as the judge, plugin package scripts and tests, and regenerating a plugin's manifest.

- `KIT.md`: the architecture lists `packages/plugin-*/` and no longer names `src/plugins/api/`; a 0.x app's replant runs from a kit checkout at 1.0; the Gate non-negotiable says a gentler check (Biome without `--error-on-warnings`, one package's typecheck) passes what the gate fails; the Node-APIs non-negotiable covers every plugin package's `src/`, and a plugin's Node-only script goes in `packages/plugin-<id>/scripts/` (not typechecked by its `src/**` tsconfig).
- `.claude/rules/kit/plugin-server.md`: after any edit to a plugin package, `pnpm plugin export packages/plugin-<id>`; a signature change in one plugin's published entry is checked with the workspace `pnpm typecheck`; the reference plugin's engine paths point into `packages/plugin-example-feature/`; `identityFor`'s SSO check defaults to the policy over the request's units.
- `.claude/rules/kit/testing.md` loads for `packages/*/tests/**`, and says a test of the kit's look reads the `kit-look` fixture; `testing-plugins.md` loads for `packages/plugin-*/tests/**`, says where a plugin package's tests live and when they are collected, and names `makeJobCtx({ db, unit }).units`.
- `.claude/rules/kit/ui.md`: a headless smoke check works with Playwright on the installed Chrome.
- `packages/shared/KIT.md` and `apps/web/src/api/routes/KIT.md`: the removed shared barrels and `plugins/api/index.ts` are no longer named.

## How to apply

- Nothing: the files are the kit's guidance, and `pnpm kit:upgrade` replaces each one the app has not changed.

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs --quiet` passes.
