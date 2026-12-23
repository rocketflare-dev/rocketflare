---
breaking: false
migrations: []
areas: [api, security, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The SPA shell now carries the kit's CSP and framing headers, unit files follow the unit's door, cron skips suspended organisations, and webhook verification costs one MAC per secret.

- `apps/web/src/ui/public/_headers` (new) gives every response the asset layer answers before the Worker (the SPA shell on a navigation, static files) the same CSP (`frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and HSTS the Worker sends. A new kit check, `packages/kit-testkit/checks/api/shell-headers.test.ts`, fails when the file and the Worker's headers differ, and prints the lines to write.
- `GET` and `DELETE /api/files/:id` answer 404 for a file of a governed unit's upload target when the unit is closed to the person in that organisation (its access mode or its kill switch), as its upload already did.
- A suspended organisation runs nothing on a cron tick: `perTenantTask` and `iterateTenants` iterate active organisations only, and every task, `allTenants` ones included, finds the suspended organisations in `ctx.tenantsOff`.
- `verifyStandardWebhook` computes one MAC per call and compares each `v1,` entry in constant time; a `webhook-signature` header of more than eight entries is refused. Two signatures during a rotation still verify.
- `docs/THREAT-MODEL.md` states that run visibility wins over document visibility: whoever may see a run sees the knowledge its requester retrieved.

## How to apply

- Add the origins in `APP_CSP_SOURCES` to the matching directives of the `Content-Security-Policy` line in `apps/web/src/ui/public/_headers`, exactly as the `shell-headers` kit check prints them. <!-- applies: grep apps/web/src/api/csp-sources.ts https:// -->
- Add every installed unit's `cspSources` origins to the `Content-Security-Policy` line in `apps/web/src/ui/public/_headers`, exactly as the `shell-headers` kit check prints them. <!-- applies: grep apps/web/src cspSources\s*: -->
- Add `X-Robots-Tag: noindex, nofollow` under `/*` in `apps/web/src/ui/public/_headers` for a deployment that sets `NO_INDEX = "true"` and wants the shell left out of search too. <!-- applies: grep apps/web/wrangler*.toml NO_INDEX = "true" -->
- Re-make in an `allTenants` cron task of the app's that does work for an organisation the skip of `ctx.tenantsOff`, which now also holds suspended organisations. <!-- applies: grep apps/web/src allTenants: true -->

## Conflicts to expect

- `apps/web/src/ui/public/_headers` → new scaffold file → if the app already had one, keep its rules and add the `/*` block the `shell-headers` kit check prints.
- `packages/kit-core/src/files/files.ts` → `ownerOf` takes the auth context and answers `'closed'` for a closed unit → keep the kit's door check above an app edit.
- `packages/kit-core/src/identity/idp/internal/standard-webhooks.ts` → `verifyStandardWebhook` signs once and compares → take the kit's.

## Verify

- `pnpm test api shell-headers` passes.
- `pnpm build`, then `apps/web/dist/ui/_headers` exists.
- `pnpm gate` passes.
