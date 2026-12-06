---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A nav badge whose answer has no `pagination.total` and whose source names no `count` reader is now reported on the console, and a unit source under another root names the fix.

- `useNavBadges`: a declared `NavBadgeSource` without `count` reads `pagination.total`; an answer without one logs a `console.error` once per badge key (`nav badge '<key>': GET <path> answered no pagination.total …`) instead of rendering nothing in silence.
- `createKitUi`: a unit's badge or rows query key under a root not its own (the kit's `agent-run`, another unit's) still throws `NavSourceError`; the message now states the `<id>:<name>` rule and the way to the same refresh (the unit's own entity, nudged by `ctx.nudge` or by a run `subject` of that type).

## How to apply

- Every `navBadges` source whose route answers `{ count }` (the 0.x shape) passes a reader: `count: body => countSchema.parse(body).count`, with the route's own zod schema.
- A unit badge counting its agent runs under `['agent-run', …]`: give those runs a `subject` whose type is the unit's (`<id>:<name>`), key the badge on that type, and count with a route of the unit's.

## Conflicts to expect

None.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/nav-model.test.tsx` passes.
- Load the app in development: no `nav badge '…'` error in the console.
- `pnpm gate` passes.
