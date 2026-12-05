---
breaking: false
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin package's scaffold libraries now reach the app's `package.json`, and a UI assembly with no pages hands the shell an empty route list instead of none.

- `pnpm plugin add|upgrade` on a plugin package writes each library its `plugin.json` `dependencies` names into that host package's `package.json` (absent, or held at a range outside the declared one); `remove` leaves them. Before, only the package itself was added, so a scaffold page importing a library the package depends on (analytics' `drizzle-cube/client`) failed the app's typecheck.
- `withPages` (`@rocketflare/kit-sdk/ui-wiring`) always returns `routes`, `[]` when neither the engine nor the assembly declares a page. Before, an assembly attaching only settings tabs left `routes` undefined and the shell's route list threw (`unit.routes is not iterable`).

## How to apply

- Nothing to do for a kit file you have not edited. An installed plugin package whose scaffold imports a library the app does not declare: run `pnpm plugin upgrade <id>` once its next release is out, or add the library from its `plugin.json` `dependencies` to the named `package.json` and run `pnpm install`.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-package-commands.test.ts packages/kit-sdk/tests/config/assembly.test.ts` passes.
- `pnpm gate` passes.
