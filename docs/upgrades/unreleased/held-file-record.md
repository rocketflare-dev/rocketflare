---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

A held package file's record is now written by `pnpm kit:upgrade --held <path> --reason "…" [--resolved [X.Y.Z]]`, so a file resolved by hand merges from the release it was resolved against, and a merge that places a block twice is held instead of written.

- New `pnpm kit:upgrade --held <path> --reason "<one line>"`: writes why the app keeps a held file. It is the only way to write the record: the guard refuses a hand edit to `.rocketflare.lock.json`, and says so.
- With `--resolved` (or `--resolved X.Y.Z`): the release's lines are in the app's file, so the record's `base` moves to that release (default: the one the app is on). The next upgrade merges from it and offers only later changes. A file that is now the release's exactly is no longer held. It refuses a file with conflict markers, a path that is not held, and a release older than the base or newer than the app's.
- Each record carries `reasonAt`, the release its reason was written at. An upgrade that holds a file again keeps the reason, and the report says it predates the upgrade.
- The report says when a held file's base is older than the release the app was on: its conflicts may be spurious (changes the app already took, offered again), with the command that fixes it.
- A merge that declares a name (a function, class, const…) more often than both the app's file and the release's, outside any conflict marker, is held with that reason; it was written as clean, or its duplicate sat outside the markers.
- `.claude/skills/rf-upgrade/SKILL.md` and `KIT.md`: the command replaces "write the reason in the lock, leave `base` as it is".

## How to apply

- Take the release: `pnpm kit:upgrade` brings kit-tools, the skill and `KIT.md`.
- For each file `.rocketflare.lock.json` `held` lists (`pnpm kit:verify` shows them): if it was resolved by hand against a later release than its `base`, record that release: `pnpm kit:upgrade --held <path> --resolved <that release> --reason "<what the app keeps and why>"`. Otherwise write its reason again for this release: `pnpm kit:upgrade --held <path> --reason "<why>"`. Commit the lock.
- Read the held section of this upgrade's report: a held file's line now says when its base is older than the release the app was on, or when its reason was written for an earlier one.

## Conflicts to expect

- `.claude/skills/rf-upgrade/SKILL.md` and `KIT.md`, if the app edited them: take the release's text on held files.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-held.test.ts packages/kit-tools/tests/config/upgrade-merge.test.ts` passes.
- `pnpm kit:verify` lists each held file with a reason.
