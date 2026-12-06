---
breaking: true
migrations: []
areas: [plugins, api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
exports:
  - row: kit-testkit/./fixtures/plugins#pluginImportFindings
    change: breaking
---

## What changed

A plugin has one shape in 1.0.0: a package, `packages/plugin-<id>/` with its `plugin.json`, importing the kit through `@rocketflare/kit-sdk` (and kit-contracts, kit-cli and kit-testkit's plugin entries).

- The app's plugin barrel is gone: `apps/web/src/plugins/api/` (`index.ts`, `peers.ts`, `ui.ts`, `ui-wiring.ts`), `apps/web/src/plugins/types.ts`, `apps/web/src/db/schema/kit.ts`, `apps/cli/src/plugins/api.ts` and `apps/cli/src/plugins/types.ts`. Every member they re-exported has its kit-sdk entry (`docs/plugin-api.md`; `docs/plugin-surface.json` `moved` names it).
- The 79 `packages/shared/src` stubs that re-exported kit-contracts modules are gone, with the package's `index.ts` and `ai/index.ts`; import `@rocketflare/kit-contracts/<module>`.
- `pnpm plugin add|upgrade|check` no longer install or maintain a tree plugin (`rocketflare-plugin.json` under `apps/web/src/plugins/<id>/`): each refuses one and names `pnpm plugin convert <id>`, which stays.
- `PUBLISHED_PLUGIN_CROSSINGS` is gone: a plugin import past the declared entries fails `plugin check` with no recorded exception.
- `plugin check`'s `role-name` rule now scans a plugin package's `src/` and its scaffold, not only a tree plugin's folder.
- `pluginImportFindings(files, read)` takes two arguments; a finding carries no `recorded` field.

## How to apply

- Convert each tree plugin first, on the release before this one: `pnpm plugin convert <id> --apply`.
- In the app's own code, replace each import of `@/plugins/api`, `@/plugins/api/peers`, `@/plugins/api/ui`, `@/plugins/api/ui-wiring`, `@/plugins/types` and `@/db/schema/kit` with the kit-sdk entry `docs/plugin-surface.json` `moved` names for each symbol.
- Replace each `@rocketflare/shared/<module>` import whose file the release deletes with `@rocketflare/kit-contracts/<module>`; the app's own shared files stay.
- Delete the barrel files listed above once nothing imports them.

## Conflicts to expect

- An app that edited `apps/web/src/plugins/api/index.ts` → the release deletes it → move what the app added into its own module.

## Verify

- `pnpm plugin check` passes.
- `pnpm gate` passes.
