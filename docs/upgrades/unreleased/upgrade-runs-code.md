---
breaking: false
migrations: []
areas: [scripts, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` lists first, in its plan and its report, every hook, workflow, script or other scaffold file it touches that runs code without the app importing it.

- The plan prints "Files that run code" after its summary, before it offers `--apply`, and `report.md` opens its sections with it; `report.json` has it as `runsCode`. Each entry names the path, what runs it and when, and whether the upgrade replaced it (the app had not changed it), added it, removed it, or left it alone with the kit's diff.
- A `package.json` is listed when a script's command changed, each shown old and new; a wrangler toml when its `[build]` changed. The rules, each with a reason, are one list in `packages/kit-tools/src/upgrade/runs-code.mjs`. With nothing to list, the section is absent.
- The hand-over line and the report say that releases are not signed (signing is planned with the long-term-support versions) and name the commit whose code runs.
- `pnpm kit:release` no longer asks a breaking change for an `app_steps` entry: the 1.x upgrade report shows each note's steps. A fragment may no longer carry `app_steps`; released notes that do still read.

## How to apply

- Take the kit's files. Before the next `--apply`, read the plan's "Files that run code" section.

## Conflicts to expect

None: every file is under `packages/kit-tools`, `scripts/` or the kit's documents.

## Verify

- `pnpm kit:upgrade` prints "Files that run code" when the release touches such a file, and nothing of it otherwise.
- `pnpm gate` passes.
