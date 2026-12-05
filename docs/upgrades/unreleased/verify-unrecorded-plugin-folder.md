---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm kit:verify` no longer crashes ("cannot verify. Cannot read properties of undefined") on a `packages/plugin-<id>/` folder the release does not list in the kit repository: it reports the folder as an unknown package and lists the plugin with no version.

- Met converting a published plugin in a kit checkout used as its host (`pnpm plugin convert`).

## How to apply

- Take `packages/kit-tools/src/upgrade/verify-lib.mjs`.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/verify.test.ts` passes.
