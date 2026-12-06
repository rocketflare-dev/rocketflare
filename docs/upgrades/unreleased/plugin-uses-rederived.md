---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: [example-feature]
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` re-derives each plugin's `uses` from its source and fails an import past the declared entries.

- `packages/kit-tools/bin/plugin.mjs` `check`: every module a plugin's files name (a `typeof import('…')` and a dynamic import included) must be a declared plugin entry. Under `@/plugins/api/` that means the entries themselves, never the SDK file behind the barrel (`@/plugins/api/ai`, `/http`, …), and the app's `apps/web/scripts/` is host code too. Anything else fails as `<id>:deep-import`.
- A symbol the source imports that `uses` does not record warns, and so does a recorded symbol the source no longer imports. `pnpm plugin export <id> --in-place` rewrites the manifest of a plugin authored in the checkout.
- The plugin import rule has one definition, `pluginImportFindings` in `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`; `packages/kit-testkit/src/fixtures/plugins.ts` re-exports it.
- `@/plugins/api` now also exports the types `AgentContext`, `AgentToolContext`, `ChatModelContext` and `DefinedTool`. `@rocketflare/shared/jobs` re-exports `JobOf` from `./kit/jobs` instead of declaring an identical alias. No runtime code changed.

## How to apply

- Take the kit's `packages/kit-tools/bin/plugin.mjs`, `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`, `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`, `packages/kit-tools/src/plugins/internal/surface.mjs` and `packages/kit-tools/src/plugins/internal/surface.d.mts`.
- Take the kit's `packages/kit-testkit/src/fixtures/plugins.ts` and `apps/web/tests/config/plugins.test.ts`.
- In `apps/web/src/plugins/api/index.ts`, add `AgentContext`, `AgentToolContext`, `ChatModelContext` and `DefinedTool` to the `export type { … } from './ai'` block.
- In `packages/shared/src/jobs.ts`, replace the `JobOf` declaration with `export type { JobOf } from './kit/jobs'`.
- If the copy keeps `example-feature`, take the kit's `apps/web/src/plugins/example-feature/plugin.json`.
- Run `node packages/kit-tools/bin/plugin-api-doc.mjs` and commit `docs/plugin-surface.json` and `docs/plugin-api.md`.
- Where a plugin authored in the copy imports `@/plugins/api/<file>`, import the same name from `@/plugins/api`, then run `pnpm plugin export <id>` and paste the `uses` it prints.

## Conflicts to expect

- `packages/kit-testkit/src/fixtures/plugins.ts` → the local import rule (`HOST_ROOTS`, `pluginImportIssue` and its helpers) is replaced by re-exports from `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` → take the kit's file, then re-add any helper the copy added below it.

## Verify

- `pnpm plugin check` passes.
- `pnpm test config apps/web/tests/config/plugins.test.ts` passes.
- `node packages/kit-tools/bin/plugin-api-doc.mjs --check` reports the surface up to date.
