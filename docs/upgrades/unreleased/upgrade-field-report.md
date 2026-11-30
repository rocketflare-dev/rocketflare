---
breaking: false
migrations: []
areas: [scripts, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` now compares and merges kit files the way the copy's own Biome formats them, keeps an app's own look whole in `merged/`, plans much faster, and fixes the other upgrader bugs from a 0.36.1 → 0.51.0 field report.

- A file whose patch no longer applies is merged 3-way against the old and new kit files after both are translated and then formatted by the copy's Biome over stdin (`formatText` in `scripts/lib/biome-run.mjs`). A shorter app name that let Biome join a wrapped import, or re-sort one, no longer causes a reject. A vendored plugin file that differs from a kit release only in formatting now matches that release (`matchingRelease` with `normalise`).
- In a copy with its own look, the `merged/` copies of the look files keep the app's tokens, `[data-theme]` blocks, `theme-color` and font imports, and take only the hunks outside the look (`withOwnLook`). A token the release added is derived from the app's palette (`keepOwnLookTokens`, as `design:docs --add-missing-tokens` does), and the report lists it under `own-look`.
- `merged/.claude/settings.json` and `merged/**/package.json` no longer bring in hooks or scripts that name a `kitOnly` file. A migration file gets no `merged/` copy, only `reference/`.
- `--continue` works on a copy whose `kit.commit` is null (or a tag): it resolves `kit.version` the way the plan run did.
- The stamp adds `guard`, `localEdits` and their `$` notes from the target release's manifest when the copy has none (`manifestDefaults`).
- Before planning, the upgrader fetches every missing blob of both ends in one round trip (`prefetchTrees` in `scripts/lib/git-lib.mjs`). The vendored-plugin comparison does the same for the older releases. Fetched lazily, one blob per request, a first plan on a fresh mirror had taken minutes at almost no CPU.
- The report lists every deleted file still in the tree by name. It used to print a heading with nothing under it, and to cap the list at ten. A move into a `kitOnly` path is no longer listed under "Moved in the kit".
- A copy below 0.44.0 hears about the 0.44.1 stop before it plans. The SessionStart update check says so, `/rf-upgrade` checks for it first, and a current upgrader refuses a jump across it without `--force` (`upgradeStops` and `stopBefore` in `scripts/lib/upgrade-lib.mjs`).

## How to apply

- Nothing by hand: `scripts/upgrade.mjs`, `scripts/lib/*` and `scripts/kit-update-check.mjs` arrive with this upgrade, and the target release's upgrader plans the jump.
- If the copy has no `guard` or `localEdits` in `.rocketflare.json`, the stamp adds them (`guard.enabled: true`, `localEdits: []`). Review them in the upgrade diff.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
