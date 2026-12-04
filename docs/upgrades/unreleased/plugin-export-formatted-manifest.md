---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin export <id> <dir>` now writes `rocketflare-plugin.json` and the anchor copy as the same bytes, Biome-formatted as `plugin add` leaves the anchor.

- Before, the release manifest was written as `JSON.stringify(…, 2)` and the anchor copy Biome-formatted: the same content in two byte forms, so a repository keeping them identical copied one over the other, and a hand-formatted manifest saw its short arrays expanded at every export.
- Now both are formatted by the host's Biome at the anchor's path. Re-exporting an untouched plugin rewrites neither file. A repository whose manifest an earlier export wrote sees a one-time, format-only diff.

## How to apply

Take `packages/kit-tools/bin/plugin.mjs` (`cmdExport`). A plugin repository re-exports once and commits the format-only change to `rocketflare-plugin.json`.

## Conflicts to expect

None expected: the change is the two writes at the end of `cmdExport`.

## Verify

`pnpm plugin export <id> <dir>` twice into two directories gives byte-identical `rocketflare-plugin.json` and anchor files, in all four places.
