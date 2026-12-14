---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
order: first
---

## What changed

`kit:upgrade` now merges like git: no lock or held files, a conflicting package file is written with markers, a changed scaffold file is merged or suggested, and the report lists only the porting steps that apply.

- **No lock.** `.rocketflare.lock.json` is retired: the upgrade to this release deletes it, merges each file it held from the release its record names, and lists them under "Retired records". The app's `release.json` files and `.rocketflare.json` are the record; an upgrade merges against `kit.version`. `kit:upgrade --held/--reason/--resolved` is refused, `rename.mjs --lock` does nothing, and the guard no longer refuses an edit to the lock.
- **Package conflicts.** A conflicting package file is written with markers (`<<<<<<< this app`, `>>>>>>> release <version>`), item `conflict`, named in `.upgrade/<version>/state.json` `conflicted`. One that cannot be written so (binary, link, folder, a clean merge that repeats a name or key, a merge that does not parse) keeps the app's file, puts the release's side in `conflicts/<path>.{diff,conflict,new}`, and is `conflict-kept`: not offered again. The same holds in `pnpm plugin upgrade`.
- **Repeated names are caught.** A clean merge of a code, `.json` or `.toml` package file that repeats a declaration, export, object key, member, table or key more often than both sides is `conflict-kept`, its why naming each repeat. The parser is `oxc-parser` from the app's `node_modules`; without it the upgrade counts top-level names by line and says so (`packages.lineCountOnly`).
- **Scaffold merge.** A scaffold file the app changed is merged three ways from the base release rendered into the app's names: a clean merge is written ("Scaffold files merged with the app's edits", `scaffold.merged`); a conflict keeps the app's file and is a `scaffold-suggestion` (`suggestions/<path>.{diff,conflict}`), replacing `scaffold-changed-by-app`. App-owned files and the app's guidance are never written. `pnpm plugin upgrade` merges a plugin's scaffold the same way.
- **A scaffold file is the kit's when it equals the base release's file rendered**, whatever hash an older lock recorded, so files the app never edited stop showing as changed.
- **Gated steps.** A porting step may end `<!-- applies: … -->` (`always`, `info`, `edited`, `exists`, `grep`, `absent`; `packages/kit-tools/src/upgrade/step-conditions.mjs`; `grep` counts only matches the app wrote, `absent` is true when nothing under its glob matches): a false one is counted, never an item; an `info` one is listed under "New in this release"; a step is done by the upgrade only where the kit's file was written whole (replaced, added, or taken by `take-kit`), never where it was merged, since a merged file still carries the app's edit; `edited <file>; resolve: take-kit` takes the release's file and saves the app's to `.upgrade/<version>/released-edits/`.
- **Steps the upgrade makes itself**: crossing 1.3.0 it adds `/__internal` to both tomls' `run_worker_first`; crossing 1.4.0 it puts `createKitAiUnit(appPrompts)` in `apps/web/src/kit.ts`. Where the app's lines differ the step stays the person's, with why.
- **The kit's lists move to `packages/kit-tools/kit.json`** (`surfaces`, `retiredSurfaces`, `kitOnly`, `core`, `guidance`); `.rocketflare.json` keeps the app's own keys, and the upgrade deletes the moved ones. The export ledger moves from `docs/ledger/` to `packages/kit-tools/ledger/`.
- **`kit:verify`** fails on a conflict marker (`conflict-markers`, in every edited package file and every file a `state.json` names), checks the kit packages against `packages/kit-tools/release.json` alone (its `kit.version` must match `.rocketflare.json`), checks each plugin against its own `release.json`, and never reports `held`.
- **`report.json`** keeps its old fields (`held`, `packages.held`, `scaffold.changedByApp` and `kit:verify --json`'s `held`/`manifest` always empty) and gains `packages.conflicts`, `retired`, `skill`, `scaffold.merged`, `scaffold.suggestions`, `scaffold.patched`, `porting`, `takeKit`, and a step's `applies`, `warning`, `takeKit`.

## How to apply

- Read this release's own `/rf-upgrade` skill before the report, not the one installed: the report's item kinds changed (`conflict` is now a file written with markers, `conflict-kept` is new, `scaffold-suggestion` replaces `scaffold-changed-by-app`). It is at `.upgrade/<version>/tree/.claude/skills/rf-upgrade/SKILL.md`, and the plan names it on its first line. <!-- applies: always -->
- Resolve each `conflict` item in its file (the markers name the app's side and the release's), take what the app wants of each `conflict-kept` item's `.new` now (it is not offered again), then run `pnpm kit:verify` until it reports no conflict markers. <!-- applies: info -->
- After `--apply`, read `git diff` over each file under "Scaffold files merged with the app's edits"; for each `scaffold-suggestion` item, carry over what applies from its `.diff` (the `.conflict` shows where the two sides met), by hand. <!-- applies: always -->
- Read "Retired records" in the report: the files the lock held were merged from the release each record named; settle any that conflict as above. If the upgrade refused because a held file's release cannot be read, pass `--repo` a clone of the kit that holds that tag, or settle the file by hand and delete its record from `.rocketflare.lock.json` `held` in a commit first. <!-- applies: grep .rocketflare.lock.json "held"\s*:\s*\{\s*" -->
- Settle each `kit-list-edited` item: re-make the app's change in `packages/kit-tools/kit.json` (for a `surfaces.<id>` item, the surface's entry there), or drop it.
- If you edited a `docs/ledger/` file (`kit:upgrade` keeps an edited file the release removed), delete it: the ledger is generated by the kit and read from `packages/kit-tools/ledger/` now. <!-- applies: edited docs/ledger/ -->
- A script of the app's own that read `kitOnly`, `core`, `guidance` or the kit's surfaces from `.rocketflare.json` reads them from `packages/kit-tools/kit.json`, or through `readManifest()`. <!-- applies: grep **/*.*s \.rocketflare\.json['"][\s\S]*\.(kitOnly|core|guidance|surfaces)\b -->
- Remove `--held`, `--reason` and `--resolved` from any script of the app's own that records a held file: there is nothing to record. <!-- applies: grep scripts/** kit:upgrade.*--(held|resolved) -->
- Remove `rename.mjs --lock` from any CI step or script of the app's own; it does nothing now and goes in a later release. <!-- applies: grep .github/** rename\.mjs --lock -->
- If a script or CI step of the app's own read `kit:verify --json`'s `held` or `manifest`, or the `held` / `unknown-plugin` difference kinds, read the `edited` differences instead. <!-- applies: grep ** (kit:verify|verify\.mjs)['"]?,?\s*['"]?--json -->
- In each script of the app's own that reads `report.json` items of kind `scaffold-changed-by-app` or `scaffold.changedByApp`, read `scaffold-suggestion` and `scaffold.suggestions` (`diff`, `conflict`, `why`), and `scaffold.merged`. <!-- applies: grep **/*.*s scaffold-changed-by-app|changedByApp -->
- In each script of the app's own that reads `report.json` `notes[].steps[].state`, accept `not-applicable` and `info` beside `todo`, `done` and `none`. <!-- applies: grep **/*.*s report\.json -->
- If `kit:verify` now says it cannot verify because `release.json` and `.rocketflare.json` name different releases, restore the one that changed (`git checkout -- packages/kit-tools/release.json .rocketflare.json`), or finish the upgrade that left them apart. <!-- applies: info -->
- The upgrade report counts the porting-note steps that do not apply to the app and lists the information-only ones under "New in this release": nothing to do. <!-- applies: info -->
- Nothing is required: an app below 1.3.0 or 1.4.0 that upgrades to this release has the steps made for it, and an app past them already has them. <!-- applies: info -->
- Nothing is required. An app whose upgrades listed files it never edited as "changed by the app" sees them replaced at its next upgrade. <!-- applies: info -->

## Conflicts to expect

- A package file the app edited where the release changed it too → written with conflict markers (1.0–1.5 kept and held it) → resolve it before the gate.
- A scaffold file the app changed → may arrive merged → review it in `git diff` before the commit.

## Verify

- `.rocketflare.lock.json` and `docs/ledger/` are gone; `.rocketflare.json` holds no `kitOnly`, `core`, `guidance` or `retiredSurfaces` key; `packages/kit-tools/kit.json` exists.
- `pnpm kit:verify` exits 0 with no conflict markers.
- `pnpm test --kit kit-tools config` passes.
- `pnpm gate` passes.
