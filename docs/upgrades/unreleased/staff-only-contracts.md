---
breaking: false
migrations: []
areas: [permissions, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`staffOnly(contracts)` and `isExternalRole(contracts, role)` tell staff from outside people, as they already did with a context.

- Given the app's `contracts`, as 1.17.0's notes and documentation say to in a service that has no context, `staffOnly`
  left nobody out and `isExternalRole` was false for every role. An app that has declared no external role is not affected

## How to apply

- Look at what a query with `staffOnly(contracts)`, or a check with `isExternalRole(contracts, …)`, let through on 1.17.0:
  a partner or a member may have been listed, notified or given work as a colleague. An app that passed
  `{ roles: contracts.roles }` instead may go back to `contracts` <!-- applies: grep apps/web/src/** (staffOnly|isExternalRole)\( -->

## Conflicts to expect

None.

## Verify

- `pnpm gate`
