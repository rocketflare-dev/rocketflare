---
breaking: true
migrations: []
areas: [scripts, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
replant: true
---

## What changed

`pnpm kit:own` copies a module out, records a patch, ejects a package or releases one, and the guard now refuses every edit to a sealed package until the app owns it.

- New command `pnpm kit:own` (`packages/kit-tools/bin/own.mjs`): `<package>/<file> copy-out [--to <path>]`, `<package> patch --reason "…" [--kind fix|change]` then `patch --save` (writes `patches/<package>.patch`), `<package>|--all eject --reason "…"`, `<piece> release [--discard]`. Each prints its plan; `--apply` carries it out; `--json` prints the plan; a second run is a no-op; it refuses in the kit repository.
- `.rocketflare.json` `ownership` replaces `localEdits`: `{ "<package>": { mode: "patch"|"eject", kind?, reason, since } }` and `{ "<package>/<file>": { mode: "copy-out", to, since } }`. `overrides` is `{ "<dependency>": { version, reason, since? } }`. One module reads and writes both (`packages/kit-tools/src/upgrade/ownership.mjs`); a malformed record makes `kit:verify` exit 2.
- The first `kit:own` run converts a `localEdits` key: an entry inside a package becomes a patch record with no patch file, an entry on scaffold is dropped with its reason shown.
- The guard's tiers are `generated` (was `sealed`: generated files, refused naming the command), a new `sealed` (every file under `packages/kit-*/` and `packages/plugin-*/`, refused every time with the three `kit:own` commands and the seam advice for the path, silent for a patched or ejected package), `open` and `steer`. Steer no longer asks for a record, and the steer rules for middleware, tenancy, permissions, observability, UI primitives, the queue dispatcher and kit packages are gone (those files are in the packages now). `Stop` holds once for a sealed file changed in a package the app does not own, an ownership record with a thin reason, and a leftover `localEdits`.
- `kit:verify` checks a patched package's `devDependencies` too (its tests run in the app), and peers as dependencies; an override must name the version the app resolves. A package opened for a patch with nothing saved is checked as sealed and asks for `--save` on an edit.
- `release.json` gives each package `dependencies` and `devDependencies` (the single list is gone).

## How to apply

A copy on 0.x does not port this: 1.0 is the replant release. A replanted app starts with `ownership: {}` and `overrides: {}`; an edit its 0.x `localEdits` recorded inside what is now a package is re-made after `pnpm kit:own <package> patch --reason "…" --apply`, then saved with `pnpm kit:own <package> patch --save --apply`.

## Conflicts to expect

None for a replanted copy. A `.rocketflare.json` still holding `localEdits` is converted by the first `pnpm kit:own` run, and the guard's `Stop` asks for that run until it happens.

## Verify

- `pnpm kit:own` prints the records (none in a fresh app) and exits 0.
- `pnpm kit:verify` exits 0.
- `pnpm gate` passes.
