---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app picks its date vocabulary with `setDateWording` (kit-ui `display/format`), once in `ui/kit.ts`, instead of editing the kit file: the year on every date, and the long form of `timeAgo`.

- `setDateWording({ year: 'always' })` writes the year on every date ("25 Nov 2026, 18:32"); the default, `notThisYear`, leaves the current year out, as before.
- `setDateWording({ timeAgo: 'long' })` makes `timeAgo` read "about 3 hours ago"; the default stays "3h ago". `timeAgoShort` is always short.
- Nothing changes for an app that does not call it.
- Found in an app's replant, which had edited `display/format.ts` to keep its earlier wording. That wording is one app's taste, so it is an option, not the new default.

## How to apply

- Nothing to do to keep the kit's wording.
- An app that edited kit-ui's `display/format.ts` for its dates: take the kit's file, then add `setDateWording({ year: 'always', timeAgo: 'long' })` (or only the member it changed) to `apps/web/src/ui/kit.ts`, imported from `@rocketflare/kit-ui/display/format`.

## Conflicts to expect

- kit-ui `src/display/format.ts`, where an app carried this edit: take the kit's.

## Verify

- `pnpm test config packages/kit-ui/tests/config/date-wording.test.ts` passes.
- `pnpm gate` passes.
