---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin export <id> <dir>` now writes `rocketflare-plugin.json` and the anchor copy in the exported tree as the same manifest and the same bytes, Biome-formatted as `plugin add` leaves the anchor.

- Before, the release manifest was written as `JSON.stringify(…, 2)` with `uses` re-derived, while the anchor copy in the tree was the host's anchor as installed, still holding the `uses` it was installed with: a plugin repository kept two manifests that disagreed in content and in layout.
- Now both are the exported manifest, formatted by the host's Biome at the anchor's path. Re-exporting an untouched plugin rewrites neither file. A repository whose manifest an earlier export wrote sees a one-time, format-only diff.
- `rocketflare-plugin.json` stays the source of truth: `plugin add` and `upgrade` write the host's anchor from it, as before.

## How to apply

Take `scripts/plugin.mjs` (`cmdExport`). A plugin repository re-exports once and commits the format-only change to `rocketflare-plugin.json`.

## Conflicts to expect

None expected: the change is the two writes at the end of `cmdExport`.

## Verify

`pnpm plugin export <id> <dir>` twice into two directories gives byte-identical `rocketflare-plugin.json` and anchor files, in all four places.
