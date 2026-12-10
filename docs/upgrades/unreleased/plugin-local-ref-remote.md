---
breaking: false
migrations: []
areas: [plugins]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

`pnpm plugin add <local path>@<ref>` now records the checkout's `origin` URL (its absolute path when it has none) as the plugin's repository, where it recorded the path as typed, which stopped the next `plugin upgrade` at the mirror check.

- `packages/kit-tools/bin/plugin.mjs`: `openSource` records `checkoutRemote(path)` and reads the release through the mirror it cloned, by its absolute path.
- `packages/kit-tools/src/repository/git-lib.mjs`: a local path's mirror is `.upgrade/plugins/.local/<name>-<hash>.git`, apart from its remote's `<name>.git`, so the add's mirror and the upgrade's never refuse each other.
- `/rf-plugin` says what a local path with a ref records.

## How to apply

- Take the release: `pnpm kit:upgrade` merges both kit-tools files.
- Read each plugin's `source.repo` in `.rocketflare.json`. Where it is a relative path, replace it with the plugin repository's URL (or the checkout's absolute path), commit, and delete `.upgrade/plugins/` before the next `pnpm plugin upgrade`.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/plugin-local-source.test.ts` passes.
- `pnpm gate` passes.
