---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade --to <branch>` now reads the branch where it is now, and refuses a name that is both a tag and a branch at different commits.

- Before, a mirror under `.upgrade/plugins/` fetched branches into `refs/remotes/origin/*` while `--to <branch>` (and `HEAD`) resolved to the heads the clone made, so a second upgrade to a branch that had moved read the old commit. Now a mirror fetches the remote's branches onto its own heads; an existing mirror is switched by its next fetch. Tags behaved correctly and are unchanged. The same mirrors serve `pnpm kit:upgrade`, which gains the same fix.
- A ref that names a tag and a branch at different commits is refused with both full names to choose from.

## How to apply

Take `scripts/lib/git-lib.mjs` (`MIRROR_REFSPEC`, `ensureMirror`, `releaseRef`) and `scripts/lib/git-lib.d.mts`. Nothing to run: each mirror is corrected on its next fetch, or delete `.upgrade/` (a cache).

## Conflicts to expect

`scripts/lib/git-lib.mjs` → `ensureMirror`: the refspec is set after the clone-or-check branch on every run rather than once after the clone. Keep any local change to the clone itself.

## Verify

Upgrade a plugin to a branch with `--to <branch> --apply`, commit, move the branch on in the plugin's repository, and upgrade to it again: the second run applies the new commit instead of answering "already at".
