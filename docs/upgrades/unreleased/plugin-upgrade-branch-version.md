---
breaking: false
migrations: []
areas: [plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade <id> --to <branch>` now records the version the target's own manifest declares, not the version installed before.

- A tag names its version, and that is still what is recorded. A branch or a bare commit names none, so the upgrade now takes `version` from the target's `plugin.json`. Before, it kept the old version beside the new commit.
- The stamp line names both, for example `✔ surface 'orders' stamped at 1.2.0, 3f2a9c1b7d4e`.

## How to apply

- Take the kit's `packages/kit-tools/bin/plugin.mjs`.
- A plugin already upgraded from a branch records the stale version. Run `pnpm plugin upgrade <id> --to <same ref> --apply` again, or set `source.version` in `.rocketflare.json` (or `.rocketflare.local.json`) by hand to the installed `plugin.json`'s `version`.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/plugin-skills.test.ts` passes.
- `pnpm gate` passes.
