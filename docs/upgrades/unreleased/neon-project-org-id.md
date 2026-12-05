---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm provision` now names the Neon organisation when it looks for and creates the app's project, so a personal API key whose account belongs to an organisation no longer fails with 400 `org_id is required`.

- Neon's API requires `org_id` on `GET /projects` and `POST /projects` for a personal key; an organisation key's organisation is inferred. The client sent neither, so a personal key in an organisation could not provision at all.
- `NeonClient.orgId()` resolves the organisation once: `NEON_ORG_ID` (optional, `apps/web/.provision.env` or the environment) when set, else the one organisation `GET /users/me/organizations` lists (for an organisation key, its own), else none (a personal account outside any organisation). A key that sees several organisations and no `NEON_ORG_ID` stops with the list rather than guessing.
- `findProject` sends `org_id` as a query parameter and `createProject` as `project.org_id`. Written to Neon's documented contract and tested against a faked API; not yet run against a real organisation key.

## How to apply

- Take `packages/kit-tools/src/provision/neon.ts`, `packages/kit-tools/bin/provision.ts` (the two `new NeonClient(…)` lines) and `apps/web/.provision.env.example`.
- If the key belongs to more than one Neon organisation, add `NEON_ORG_ID=org-…` to `apps/web/.provision.env`. A copy that passed `org_id` itself (its own `orgId` helper or a hard-coded id) can drop that code and set `NEON_ORG_ID` instead.

## Conflicts to expect

`packages/kit-tools/src/provision/neon.ts` → `findProject` and `createProject` gain the `org_id` → take the kit's versions and its `orgId()`.

## Verify

- `pnpm provision neon` (or `pnpm provision all`) with a personal key in an organisation reports the project instead of `400 org_id is required`.
