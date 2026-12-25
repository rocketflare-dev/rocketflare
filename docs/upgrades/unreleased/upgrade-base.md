---
breaking: false
migrations: []
areas: [upgrade]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

`pnpm kit:upgrade --to X.Y.Z --base <commit>` merges from the kit commit you name, for an app that holds an unreleased kit.

- The commit is held to the app's own files. When a kit package file of the app is another kit commit's version, neither
  the base's nor the release's, the upgrade is refused and names a closer commit: from a wrong base, a change of the
  kit's would be left out without a conflict
- `--own <path>` says such a file is yours on purpose. Your other edits of package files are listed before the plan and
  before `--apply` writes, and kept or merged as always
- It says so when the commit is not in the release's history, and goes on
- Without `--base` an upgrade merges from the release `.rocketflare.json` records, as before

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
