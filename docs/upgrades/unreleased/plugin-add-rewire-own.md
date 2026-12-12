---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin add packages/plugin-<id>` on an installed app-owned package now re-wires that package's barrel lines from its manifest and writes nothing else; a published plugin already installed is still refused.

- kit-tools `plugins/package/plugin-package.mjs`: `planPackageAdd` of an installed app-owned package returns a `rewire` plan (`Rewire plugin <id>`). Each barrel's line for the package is taken out as it was wired (by a package subpath or by an assembly file) and put back as the manifest says now, so a package that gained or dropped a scaffold assembly is wired to it. No scaffold, records, lock row, hooks or dependencies are written; a line already right is left (a note says so); an assembly file missing from the app refuses `assembly-missing`.
- kit-tools `bin/plugin.mjs`: a local package at `packages/plugin-<id>` counts as the app's own when it has no `release.json` OR `.rocketflare.json` records its surface `appOwned: true` (`plugin export` writes a `release.json` for an app-owned package too).
- `PackagePlan.command` (`plugin-package.d.mts`) gains `'rewire'`.
- Docs: `docs/CONCEPTS.md` §16 (the app's own plugin package), `.claude/rules/kit/plugin-server.md`, the `rf-plugin` reference (exit 7) and the `rf-replant` skill (rule 7, the loop's plugin section): an installed app-owned package is re-wired by `plugin add`, not reported as a missing command.

## How to apply

- Nothing to do: the next time an app-owned package gains or drops a scaffold assembly, run `pnpm plugin add packages/plugin-<id>` (the plan), then again with `--apply`.
- If the app added the same re-wire to kit-tools' `bin/plugin.mjs` and `src/plugins/package/plugin-package.mjs`, and its four tests to `tests/config/plugin-package-commands.test.ts`, take the kit's files at the upgrade: they merge to the kit's, and the app's edits to the package go away.

## Conflicts to expect

None, for an app that made the same edit: the kit's code is the same text.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-package-commands.test.ts` passes.
- `pnpm gate` passes.
