---
breaking: false
migrations: []
areas: [plugins, api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./http#PublicSitesDeclaration
    change: compatible
  - row: kit-sdk/./plugin-types#PublicSitesDeclaration
    change: compatible
---

## What changed

A public site can name the paths where its own staff look at it, such as an unpublished page (`publicSites.previews`).

- Its router gets those requests with their cookies and query string, no signed-in visitor is read for them, no copy of
  the answer is kept, and the kit's sign-in and sign-out forms do not post from them.
- A site that names none works as before.

## How to apply

None.

## Conflicts to expect

- `packages/kit-core/src/http/middleware/public-sites.ts` → a preview path is answered before any cache is asked → take
  the kit's and re-make the app's edit.

## Verify

- `pnpm gate` passes.
