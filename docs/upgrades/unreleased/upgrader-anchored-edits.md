---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` makes two earlier porting-note steps itself where the app's lines are still the kit's, and holds a package merge that places the same export block twice instead of writing it as clean.

- An upgrade crossing 1.3.0 adds `"/__internal"` and `"/__internal/*"` to `[assets] run_worker_first` in both wrangler tomls, after the kit's `"/.well-known/openid-configuration/*"` line; one crossing 1.4.0 puts `createKitAiUnit(appPrompts)` in place of `kitAiUnit` in `apps/web/src/kit.ts`, with its two imports. Each is listed under "Porting-note steps the upgrade made" (`report.json` `scaffold.patched`, `anchoredEdits`) and its step as done; a toml or `kit.ts` whose whole kit change it made is no longer a diff to carry over.
- Where the app's lines differ (a `run_worker_first` of `"/*"`, a wrapped kit-ai unit, a list without the anchor line), the file is left alone and the step stays a person's, with why: a `left` list on its `porting-note` item, and a line under the step in the report.
- A three-way merge of a kit or plugin package file that declares or exports a top-level name more often than both the app's file and the release's (an `export { … } from` list, an import, as well as a declaration) is held as a conflict, the names in its why (`the merge exports storeUploadedFile 2 times …`). It was written as a clean merge when the duplicate was a re-export list.

## How to apply

- Nothing is required: an app below 1.3.0 or 1.4.0 that upgrades to this release has the steps made for it, and an app past them already has them.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-anchored-edits.test.ts packages/kit-tools/tests/config/upgrade-held.test.ts` passes (with `TEST_KIT_PACKAGES=kit-tools` in an app).
- `pnpm gate` passes.
