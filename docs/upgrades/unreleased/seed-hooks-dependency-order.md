---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm seed` runs the units' `seed` and `seedDemo` hooks in dependency order again, as 0.x did, instead of barrel (alphabetical) order.

- `runPluginSeedHooks` (kit-tools `seed/seed-features.ts`) runs each hook across `seedOrder(units)`: a unit after the installed units its `requires.plugins` (`'<id>'` or `'<id> <range>'`) or `dependsOn` names, barrel order otherwise.
- The order is stable; a prerequisite that is not installed is ignored, and a cycle runs once nothing else can, in barrel order.

## How to apply

- Take `packages/kit-tools`.
- An app that re-made a seed order of its own (a sort before `runPluginSeedHooks`, or an edit to it) drops it.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/seed-features.test.ts` passes.
- `pnpm seed --demo` seeds a plugin after the plugins it requires.
- `pnpm gate` passes.
