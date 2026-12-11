---
breaking: false
migrations: []
areas: [config, ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

In an app, going over a UI bundle ceiling (`startUp` or a view in `apps/web/vite.config.ts`) is now a warning, not a failed build.

- `check-ui-bundle.mjs` prints the crossed ceiling as a `⚠` line with what to look at, and the build passes. Before, an app a few hundred bytes over its start-up ceiling failed `pnpm build` and the gate.
- The kit repository (`.rocketflare.json` `app: null`) still fails above its own ceilings, so a regression in the kit's bundle is caught there.
- What is misplaced still fails everywhere: a start-up module only a lazy import reaches, a plugin's module in the entry chunk, or a second copy of a shared library.
- `checkUiBundle(dist, { budget: 'warn', warnings })` collects the crossed ceilings instead of returning them as problems.

## How to apply

- Nothing to do: the change is in `packages/kit-tools`, and the rule text is the kit's guidance. An app that raised its ceiling only to pass the build may lower it back.

## Conflicts to expect

None.

## Verify

- `pnpm build` in an app over its start-up ceiling passes and prints a `⚠ the start-up set … above its ceiling` line.
