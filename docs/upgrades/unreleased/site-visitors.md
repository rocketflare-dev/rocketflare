---
breaking: false
migrations:
  - "`user_sessions` gains a nullable `site_host` and `email_outbox` a nullable `from_name`"
areas: [auth, plugins, email, db, api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./http/types#AppVariables
    change: compatible
  - row: kit-core/./schema#emailOutbox
    change: compatible
  - row: kit-core/./schema#userSessions
    change: compatible
  - row: kit-core/./units/units#CoreUnit
    change: compatible
  - row: kit-sdk/./http#PublicSitesDeclaration
    change: compatible
  - row: kit-sdk/./plugin-types#DomainServerSlots
    change: compatible
  - row: kit-sdk/./plugin-types#PublicSitesDeclaration
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-sdk/./public#PublicCtx
    change: compatible
---

## What changed

A public site can sign outside people in by an emailed link, on its own host, and show them pages and answers of their own.

- `publicSites.visitors` turns it on for a plugin's or domain's site, and `personAttributes` gives each visitor what the
  plugin knows about them. `.claude/skills/rf-plugin/reference.md`, "Public site hosts"
- A domain may declare `publicSites` and `personAttributes` in `defineDomain`, as a plugin does. Provisioning and the toml
  checks read its `hostsVar` there
- On such a site, and nowhere else, the kit answers `/__auth/*`. `plugin check` and the gate refuse a public site that
  declares a form there
- `visitors.page` gives the kit's sign-in pages the site's name, logo, colours, layout and font files. The page an
  invitation opens says who sent it and to which site, and to close it if it was not expected
- Mail to an outside person calls the site by that name, else the organisation's, and comes from it at the `EMAIL_FROM`
  address. Other mail is unchanged
- The header `x-public-site-by-visitor` is the kit's: it is removed from every public site's answers
- `redact_query_string` keeps query strings, where a sign-in link's token is, out of Cloudflare's logs and traces
- A site that does not declare `visitors`, and sign-in on the app's own host, work as before, with no new setting

## How to apply

- Set `redact_query_string = true` under `[observability]`, above `[observability.logs]`, in `apps/web/wrangler.toml` and
  `apps/web/wrangler.staging.toml`, unless the merge brought it.
  <!-- applies: absent apps/web/wrangler*.toml ^redact_query_string\s*=\s*true -->

## Conflicts to expect

- `packages/kit-core/src/http/middleware/public-sites.ts` → a page can be rendered again for a signed-in visitor, and
  the visitor's cookies are removed from what a router reads → take the kit's and re-make the app's edit.
- `packages/kit-core/src/identity/sign-in/site-mail.ts` → the site's own renderer is asked first → take the kit's and
  re-make the app's edit.

## Verify

- `pnpm gate` passes.
