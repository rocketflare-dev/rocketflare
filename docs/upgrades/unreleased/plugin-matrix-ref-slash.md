---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The plugin matrix's `resolve` step now refuses a `plugins_ref` containing '/' or ':', which every job's `pnpm plugin add <repo>@<ref>` would read as part of the repository path.

- Before, `resolve --plugins-ref feature/x` cloned the branch and listed the jobs, and then every job failed at its install.
- Now it stops at once with the reason and a name to push instead; the workflow's input says the same. A ref without '/' or ':' is unchanged.

## How to apply

Nothing in an app: the plugin matrix is the kit's own workflow.

## Conflicts to expect

None.

## Verify

`node scripts/plugin-matrix.mjs resolve --plugins-ref prep/all` exits 1 naming the '/' before any clone.
