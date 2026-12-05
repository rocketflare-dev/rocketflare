---
breaking: false
migrations: []
areas: [plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

`plugin add <bare id>` and `plugin list --available` read the catalogue faster. At each release they read, the manifests, READMEs and licence files come from one `git cat-file --batch` instead of one `git show` apiece, and a file the release does not hold is answered without git. What they print is unchanged.

## How to apply

- Take the kit's `packages/kit-tools/` (sealed).

## Conflicts to expect

None.

## Verify

- `pnpm plugin list --available` lists the same plugins, versions and tags as before.
