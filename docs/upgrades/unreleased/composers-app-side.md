---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: [example-feature]
requires_surfaces: []
manual: false
---

## What changed

The reference plugin and the plugin seam's types no longer import the app's composers or plugin barrel: types come from `@rocketflare/shared/plugins/api` or `kit/<module>`, merged values from the context.

- `apps/web/src/plugins/types.ts` imports `AgentKeyOf`, `JobTypeOf`, `PromptKeyOf`, `SharedPlugin` and `UnitKind` from `@rocketflare/shared/plugins/types`. `@rocketflare/shared/plugins` is the app's plugin barrel; the types are the same.
- The `example-feature` plugin: its shared module imports `FeatureDefinition`, `SharedPlugin` and the pagination helpers from `../api` (`@rocketflare/shared/plugins/api`); `jobs/ping.ts` takes `JobOf` from there; its `tests/config/contracts.test.ts` takes its types from `plugins/api` and `kit/jobs`, and the merged job types and flags from `testContracts()`. Its `plugin.json` `uses` is re-derived.
- `@testkit/unit` has a new export, `testContracts()`: the app's contracts as every context carries them (`ctx.contracts`), for a plugin's test.
- `packages/shared/CLAUDE.md` says the five composers, `ai/agent-timeline.ts` and the two barrels are app-side files that only publish the app's contracts object; `docs/plugin-api.md` names `kit/<module>` as the home of the registered types. Nothing a published plugin imports moved: the composers keep their paths and names.

## How to apply

- Take the kit's `apps/web/src/plugins/types.ts` import lines (lines 26 and 446: `@rocketflare/shared/plugins` → `@rocketflare/shared/plugins/types`).
- Take the kit's `testContracts` function and its `KitContracts` type import in `packages/kit-testkit/src/unit.ts`.
- If the copy still has `example-feature`, take the kit's `packages/shared/src/plugins/example-feature/index.ts` imports, `apps/web/src/plugins/example-feature/jobs/ping.ts` import, `tests/config/contracts.test.ts` and `plugin.json` `uses`.
- Take the kit's `packages/shared/CLAUDE.md`, `apps/web/tests/config/shared-imports.test.ts` comment changes, and regenerate `docs/plugin-api.md` and `docs/plugin-surface.json` with `node packages/kit-tools/bin/plugin-api-doc.mjs` if the copy keeps them.

## Conflicts to expect

- `packages/kit-testkit/src/unit.ts` → a copy that added its own builders keeps them and adds `testContracts` beside the re-exports.
- `packages/shared/src/plugins/example-feature/index.ts` → a copy that edited the example keeps its edit and changes only the import lines.

## Verify

- `pnpm typecheck` passes.
- `pnpm test config` passes, the example plugin's `tests/config/contracts.test.ts` included.
- `pnpm plugin check` passes.
