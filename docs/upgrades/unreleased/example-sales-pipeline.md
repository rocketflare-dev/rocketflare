---
breaking: false
migrations:
  - "example_leads: an index on (tenant_id, status); leads marked disqualified become lost"
areas: [ui, api, docs]
touches_surfaces: [example-sales]
requires_surfaces: []
manual: false
---

## What changed

A unit's page can show one agent run live with the kit's own blocks (`@rocketflare/kit-sdk/ui-runs`), and `example-sales` became a complete pipeline: a board, a funnel, a lead page, edit, delete and qualify from the lead.

- `@rocketflare/kit-sdk/ui-runs` (new, for lazy pages): `useAgentRun`, `runOwesAnswer`, `useLiveRun`, `RunTimeline` and `RunStatusBadge`, the blocks the kit's run page uses, apart from `ui-kit` because the timeline carries the markdown renderer.
- `@rocketflare/kit-sdk/ui-kit` now also re-exports `Avatar` and `AvatarStack` (with `AvatarPerson`, `AvatarStackProps`), which the shared barrel already offered.
- `example-sales` (fresh copies only): stages `new → contacted → qualified → proposal → won`, plus `lost`, replace `new | qualified | disqualified` (the contract field is `stage`; the column keeps its name, `status`); the board at `/example-sales` with drag and a "Move to" menu (one `PATCH /leads/:id`, optimistic, rolled back on failure), a table view, a funnel strip (`GET /leads/funnel`, one grouped read), the lead page at `/example-sales/:id` (edit, owner with HR's availability, qualify run live, activity, delete for the owner or an admin); the qualify agent moves a lead to `qualified` or `lost`.

## How to apply

- Nothing to do for `ui-runs` or `Avatar`: both only add names. <!-- applies: info -->
- An app that kept `example-sales` and takes the new version of its files: leads stored as `disqualified` no longer parse; add a custom migration (`pnpm db:generate --custom`) with `UPDATE "example_leads" SET "status" = 'lost' WHERE "status" = 'disqualified';`, then `pnpm db:migrate`. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm test api apps/web/tests/example-sales` passes in a copy that keeps the example.
- `pnpm gate` passes.
