---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade` now replaces a file the app has not changed since install and writes the anchor from the target's manifest, so an unedited install upgrades with no reject.

- Before, every changed file was patched with the diff between the two releases' raw bytes. `plugin add` formats what it copies with Biome and writes the anchor from `rocketflare-plugin.json` rather than from the copy in the plugin's tree, so a release whose files were not Biome-formatted, or whose tree copy of the anchor carried other `uses`, gave a `.rej` in an app that had edited nothing.
- Now a changed file whose bytes are the installed release's, raw or formatted as `add` formats them, is written whole from the target and formatted, which is what a fresh install of the target leaves. A file the app changed is patched as before, and a conflicting edit still rejects.
- The anchor `plugin.json` is never patched: it is written from the target's `rocketflare-plugin.json` and formatted, also when other files reject.
- The plugin's unversioned notes (`docs/upgrades/README.md`, `unreleased.md`) are written from the target into `docs/plugins/<id>/upgrades/` beside the release notes, as `add` copies them.
- The plan counts the replaced files (`N replaced`) and `--json` lists them as `replaced`.

## How to apply

Take `scripts/plugin.mjs` (`cmdUpgrade`). An upgrade that already left a reject on `plugin.json` or on a file nobody edited: take the release's file (`git checkout` it from a fresh `pnpm plugin add` of the target in a scratch clone, or resolve the `.rej` by hand), delete the `.rej`, then `pnpm plugin upgrade <id> --to <version> --continue`.

## Conflicts to expect

`scripts/plugin.mjs` → `cmdUpgrade`: the patch loop gains two early `continue`s (the anchor; an unchanged file, replaced), and the anchor write moves from the stamping block to after the patches. Keep any local change to the loop; take both branches.

## Verify

Install a plugin at an older release, commit, and `pnpm plugin upgrade <id> --apply`: it exits 0 with no `*.rej`, and the plugin's files equal those of a fresh `pnpm plugin add` of the target release.
