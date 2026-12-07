---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The look tooling's package tests no longer read the checkout's token files as the kit's look, so `TEST_KIT_PACKAGES=kit-tools` passes in a copy with its own theme.

- `packages/kit-tools/tests/config/keep-look.test.ts` and `brand-look.test.ts` take the kit's look from a new fixture, `packages/kit-tools/tests/config/fixtures/kit-look/`, and run `design:docs --from` a throwaway kit checkout built from it.
- `design-docs.test.ts` checks that a heading face leaves the checkout's own body face, whichever it is, not IBM Plex Sans by name.

## How to apply

- Nothing: the files are kit package files, and `pnpm kit:upgrade` takes them.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/keep-look.test.ts packages/kit-tools/tests/config/brand-look.test.ts packages/kit-tools/tests/config/design-docs.test.ts` passes, with the app's own theme in place.
