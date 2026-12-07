---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

kit-tools' `tests/config/keep-look.test.ts` no longer assumes the kit's fonts: the `--adopt-default-look` and `fontLoading` cases read the faces the checkout's look names and how its `main.tsx` loads them, so an app that changed its fonts passes it under `TEST_KIT_PACKAGES=kit-tools`.

## How to apply

- Take `packages/kit-tools/tests/config/keep-look.test.ts`. A copy that edited it to its own fonts can take the kit's file: it reads the copy's faces now.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/keep-look.test.ts` passes.
