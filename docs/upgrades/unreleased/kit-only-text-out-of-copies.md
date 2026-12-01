---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The `pnpm kit:boundaries` text 0.51.3 added to `CLAUDE.md` and `docs/CONCEPTS.md` §13 is gone from both: the tool is kit-only, so its description moved to the kit's own `CONTRIBUTING.md`.

- 0.51.3's hunks about it reached copies as `CLAUDE.md.rej` and `docs/CONCEPTS.md.rej`, or landed as text about a tool a copy does not have. This release removes the commands-block line and the "The kit holds itself to its future package boundaries" bullet.
- In a markdown file, `kit:upgrade` drops a rejected hunk that only removes lines the copy's file no longer has (`dropAppliedRemovals`), and reports the file as `already`: removing text a copy never took is not work for a person.
- The kit now fails its own gate when a doc a copy receives names a kit-only script or `scripts/` path it has not allowed, so the next such text stays in a kit-only file.

## How to apply

- Take the `CLAUDE.md` and `docs/CONCEPTS.md` hunks. Where the 0.51.3 text landed, they remove it. Where it never landed, this release's upgrader (it plans and applies the jump) drops the removal as already applied, so no `.rej` comes back for it.
- Take `scripts/upgrade.mjs`, `scripts/lib/upgrade-lib.mjs` and `scripts/lib/upgrade-lib.d.mts`.
- Delete any `CLAUDE.md.rej` or `docs/CONCEPTS.md.rej` still in the tree from the 0.51.3 upgrade: `git status --short` lists them as untracked, and `--continue` refuses while one remains.
- If a hunk here rejects, delete by hand the `pnpm kit:boundaries …` line from the commands block of `CLAUDE.md` and the bullet that starts "**The kit holds itself to its future package boundaries**" from §13 of `docs/CONCEPTS.md`, then delete the `.rej`.
- If the 0.51.3 upgrade took the kit's `"kit:boundaries"` script into the root `package.json`, delete that script: the file it runs is not in a copy.

## Conflicts to expect

`CLAUDE.md` / `docs/CONCEPTS.md`: a copy that rewrote either file may reject the removal. Delete the `kit:boundaries` text by hand as above.

## Verify

- `grep -n "kit:boundaries" CLAUDE.md docs/CONCEPTS.md package.json` prints nothing.
- No `*.rej` file is left: `git status --short | grep '\.rej$'` prints nothing.
- `pnpm gate` passes.
