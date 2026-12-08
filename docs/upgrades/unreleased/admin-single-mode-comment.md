---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Two comments that still said the admin console's organisation list answers 404 `tenancy_mode_single` in single mode now say it lists the one organisation, as it has since 1.1.0.

- `apps/web/src/api/routes/admin.ts`: the header names what works in single mode and what is 404 `tenancy_mode_single` (the issuer-org link, organisation delete, approving an access request as a new organisation, the per-organisation flag overrides).
- `packages/kit-core/src/org/tenancy.ts`: the header names the issuer-org link instead of the admin list.

## How to apply

- Take the release: `pnpm kit:upgrade` replaces `admin.ts` where the app left it alone and merges `tenancy.ts`.
- If the upgrade report lists `apps/web/src/api/routes/admin.ts` as left alone (the app changed it), replace its header's sentence on single mode with the one from the release.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
