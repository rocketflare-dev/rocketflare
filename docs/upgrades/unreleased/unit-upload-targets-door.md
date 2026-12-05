---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

A plugin's or a domain's upload target (`uploadTargets`) now runs as its unit. The upload routes are the kit's (`/api/uploads`), mounted under no unit, so before this its `prepare` and `confirm` ran with no unit stamped and behind no unit door: `ctx.unitRole` was the tenant role, and `ctx.startAgentRun` skipped the `dependsOn` edge check.

- Before the target's permission check, the request is stamped with the target's unit and passes the unit's door: a person the unit is not open to here (turned off, or restricted to groups they are not in) gets 404 `domain_unavailable`, at `prepare` and again at `confirm`.
- `ctx.unitRole` / `ctx.isUnitAdmin` in a target are the person's role in the unit.

## How to apply

- Take the kit packages (`packages/kit-sdk`).
- Nothing else: a target that relied on the tenant role in `ctx.unitRole` now reads the unit role, which is the same unless the unit grants roles through groups.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-core/tests/api/uploads.test.ts` passes.
