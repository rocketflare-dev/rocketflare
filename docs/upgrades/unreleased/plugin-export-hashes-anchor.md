---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin export` no longer adds `hashes` to a manifest that had none, and writes the same manifest to the anchor `plugin.json` in the exported tree as to `rocketflare-plugin.json`.

- Before, an export from a checkout with the kit's plugin ledger wrote `hashes` into every manifest, so a plugin released for a kit that publishes no ledger carried rows taken from another kit's. The tree's anchor copy kept the `uses` it was installed with, so the plugin repository held two manifests that disagreed.
- Now `hashes` are refreshed only where the installed manifest already carries them. `--hashes` records them (it stops where this checkout has no ledger) and `--no-hashes` drops them. The anchor copy is written from the same manifest, formatted as `plugin add` leaves it.
- `rocketflare-plugin.json` stays the source of truth: `plugin add` and `upgrade` write the host's anchor from it, as before.

## How to apply

Take `packages/kit-tools/bin/plugin.mjs`. A plugin repository whose manifest gained `hashes` from an earlier export and is released for a kit without a plugin ledger: run `pnpm plugin export <id> <dir> --no-hashes`.

## Conflicts to expect

None expected: the file is kit tooling a copy does not edit.

## Verify

`pnpm plugin export <id> <dir>` of a plugin whose manifest has no `hashes` writes none, and `<dir>/rocketflare-plugin.json` and `<dir>/apps/web/src/plugins/<id>/plugin.json` parse to the same object.
