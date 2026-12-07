---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant skill says how to turn a feature flag on for the smoke check, and how a replay and a sub-agent combine on a busy plugin package.

- Smoke: a flag write (`PATCH /api/admin/feature-flags/<key>`) needs a global admin, and the seeded tenant's owner and admin get 403. `SKILL.md` names `pnpm seed --demo --feature <key>`, the seed's global admin (`admin@<devAccountDomain>`, printed as `global admin`), `BOOTSTRAP_ADMIN_EMAILS` on a deployment, and `FEATURES_ENABLED` for an environment-gated flag.
- A replay of decisions already made needs no sub-agent, even on a busy package: the main loop applies it as one batch. What it leaves open is new judgement, and goes to one sub-agent only when it is still about eight or more items.

## How to apply

- Nothing for an app: the replant skill lives in the kit repository.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only` passes.
