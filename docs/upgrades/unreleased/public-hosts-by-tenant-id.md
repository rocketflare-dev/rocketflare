---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./http#PublicSitesDeclaration
    change: compatible
  - row: kit-sdk/./plugin-types#PublicSitesDeclaration
    change: compatible
  - row: kit-sdk/./public#PublicCtx
    change: compatible
  - row: kit-sdk/./identity#resolveOwnerTenant
    change: compatible
---

## What changed

A public site's host can be bound to an organisation by its id, so renaming the organisation no longer moves the site.

- `publicSites.hostsVar` names the var that lists the hosts; `publicSiteHosts`, `resolvePublicSiteTenant` and `publicCtx(c).site` (`@rocketflare/kit-sdk/public`) read it. The entries: `.claude/skills/rf-plugin/reference.md`, "Public site hosts".
- A plugin or domain that does not set `hostsVar` behaves as before, and `host=<siteKey>` keeps its meaning.
- Suspending, reactivating or deleting an organisation now drops the cached pages of every public site, within about a minute. Before, a suspended organisation's cached pages were served until they expired.
- `pnpm gate` fails when a toml lists one public site host twice, in one plugin's var or two, or lists the app's own host. At run time such a host was already refused.
- `resolveOwnerTenant` with an owner slug is deprecated: a slug can be renamed and taken by another organisation. The call without one, under `TENANCY_MODE=single`, is not.

## How to apply

- Bind each public site host to an organisation id under `TENANCY_MODE=multi`, once the plugin that serves it documents the form. <!-- applies: info -->

## Conflicts to expect

- `packages/kit-core/src/http/middleware/public-sites.ts` → each claimed host carries its binding, and a host bound by id is checked before the router → take the kit's and re-make the app's edit.

## Verify

- `pnpm gate` passes.
