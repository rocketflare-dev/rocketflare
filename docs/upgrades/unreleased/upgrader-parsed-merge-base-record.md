---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` holds a clean package merge that a parser sees is broken, and judges a scaffold file by the base release's file rather than the lock's hash.

- A three-way merge of a kit or plugin package code file (`.ts`, `.tsx`, `.mjs`…) that `git merge-file` calls clean is parsed (`oxc-parser`, from the app's `node_modules`). It is held as a conflict when it holds a name more often than both the app's file and the release's: a key of one object literal (the app and the release each added the same var to kit-core's vars schema, in different places, a TS1117 at the typecheck), a member of one interface, type literal or class, a top-level declaration or import, or an export. Its why names each name and its lines (`repeats RESEND_FROM 2 times (lines 9, 24) in the object at \`coreVars › z.object()\``). A merge that does not parse when each side does is held too. A function overload, a getter beside its setter and an interface merged by name are not duplicates. Where the parser cannot be loaded (the app has not run `pnpm install`), or a side does not parse, the top-level declarations and exports are counted by line, as before, and the upgrade says so: one `warning:` line in the plan's output, and in the report each such file with why (`report.md` "Kit packages", `report.json` `packages.lineCountOnly`, a field the report's format gains, empty when every merge was parsed).
- A scaffold file is the kit's when it is the base release's file rendered into the app's names, whatever hash `.rocketflare.lock.json` holds for it: a file byte-identical to the release the app is on, under a hash an older release wrote, is replaced (or removed with the release) rather than listed as changed by the app. A file that already is the target release's, rendered, is current: no item and no diff to carry. The upgrade writes the lock's hash of each again. The lock's hash still marks a file the rename wrote itself (`brand.ts`) as untouched but not the kit's.

## How to apply

- Nothing is required. An app whose upgrades listed files it never edited as "changed by the app" sees them replaced at its next upgrade, and its lock's stale hashes rewritten.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-held.test.ts packages/kit-tools/tests/config/upgrade-merge-no-parser.test.ts packages/kit-tools/tests/config/upgrade-stale-lock.test.ts` passes (with `TEST_KIT_PACKAGES=kit-tools` in an app).
- `pnpm gate` passes.
