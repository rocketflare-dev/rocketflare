---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: [example-feature]
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` re-derives each plugin's `uses` from its source and fails an import past the declared entries, and `plugin export` records the kit's row hashes beside `uses`.

- `packages/kit-tools/bin/plugin.mjs` `check`: every module a plugin's files name (a `typeof import('…')` and a dynamic import included) must be a declared plugin entry. Under `@/plugins/api/` that means the entries themselves, never the SDK file behind the barrel (`@/plugins/api/ai`, `/http`, …), and the app's `apps/web/scripts/` is host code too. Anything else fails as `<id>:deep-import`, except a published release's crossing recorded in `PUBLISHED_PLUGIN_CROSSINGS` (`packages/kit-tools/src/plugins/internal/surface.mjs`), which is reported.
- A symbol the source imports that `uses` does not record fails a manifest carrying `hashes`, and warns for one without (every release published before this one). A recorded symbol the source no longer imports warns.
- `pnpm plugin export <id>` writes `hashes` beside `uses`: `{ "<entry>#<name>": "<hash>" }` for every used symbol and every type it reaches, read from the kit's plugin ledger. A copy has no ledger, so its export writes none and its `check` compares names only. `plugin add` and `plugin check` fail a used symbol whose recorded hash has no row, and warn, naming what changed, when a hash differs. `--in-place` rewrites the manifest of a plugin authored in the checkout.
- The plugin import rule has one definition, `pluginImportFindings` in `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`; `packages/kit-testkit/src/fixtures/plugins.ts` re-exports it, and `tests/config/plugins.test.ts` reports a recorded crossing rather than failing it.
- `@/plugins/api` now also exports the types `AgentContext`, `AgentToolContext`, `ChatModelContext` and `DefinedTool`. `@rocketflare/shared/jobs` re-exports `JobOf` from `./kit/jobs` instead of declaring an identical alias. No runtime code changed.
- The vendored `example-feature` manifest carries `hashes`.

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
- `apps/web/src/plugins/example-feature/plugin.json` → `hashes` is new and the objects are formatted one key per line → take the kit's file.

## Verify

- `pnpm plugin check` passes, and lists any recorded crossing as a warning.
- `pnpm test config apps/web/tests/config/plugins.test.ts` passes.
- `node packages/kit-tools/bin/plugin-api-doc.mjs --check` reports the surface up to date.
