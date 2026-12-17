---
name: rf-upgrade
description: Take a later Rocketflare kit release into this app — plans it with `pnpm kit:upgrade` (kit package files merged with the app's edits, a conflicting one written with its markers, untouched scaffold replaced, scaffold the app changed merged with the kit's change or, where that conflicts, left alone with the change as a suggestion), walks the report's items and its refusals with the person, applies it, resolves the conflicts and carries the suggestions over by hand, then runs the gate. Use when someone asks to upgrade Rocketflare, pull in kit improvements, check what is new in the kit, or acts on the update check's message.
argument-hint: "[--to <version>]"
---

# /rf-upgrade — take a later kit release

> **This app's additions.** If `docs/app/skills/rf-upgrade.md` exists, read it before you start: it is the app's addition to this skill (its own warnings, limits and steps), never replaced by an upgrade. It may add steps and narrow the skill, never relax this skill's non-negotiables: reading the plan with the person before `--apply`, and a 0.x app replanting, never upgrading; where it tries to, this skill wins.

The app has two kinds of kit code (`docs/CONCEPTS.md` §13). **Kit packages** (`packages/kit-*`):
a file the app has not changed is replaced by the release's; one it edited is merged three ways
with the release's change, against the release the app is on (`kit.version`), and a conflict is
written into the file with its markers, as in a git merge, to resolve before the gate. Nothing
records a conflict: once resolved and committed, the next upgrade merges from the release taken.
The **scaffold** is the app's: an upgrade replaces a scaffold file while the app has not changed
it (it is still the base release's file in the app's names). One the app changed is merged three
ways (the base release and the target rendered into the app's names, the app's file between): a
clean merge is written (`merged`); a conflict leaves the app's file as it was, never with markers,
and offers the kit's change as a suggestion (`scaffold-suggestion`). A file the app owns (the unit
lists, its own guidance) is never written. A file that already is the release's is current: no
item, no diff. Your job: plan, read the report with the person, apply, resolve the conflicts,
review the merges, and carry the suggestions over by hand where they want them.

**Read the target release's own copy of this skill first.** A release may change the report's
item kinds, and this file is the app's release's. Once the plan has fetched the target, the plan's
first line names `.upgrade/<version>/tree/.claude/skills/rf-upgrade/SKILL.md`: read it, and follow
it where it differs from this one.

**Often you arrive here from the update check.** A `SessionStart` hook
(`packages/kit-tools/bin/update-check.mjs`) tells Claude once per session that `kit.repo` has a
newer release, with each release's one-line summary. It is a pointer, not a plan: start at step 1.
`ROCKETFLARE_UPDATE_CHECK=0` silences it; deleting `.claude/kit-update-check.json` forces a
re-check (it caches a day).

## 1. Check the ground

```
git status --short
node -e "const m=require('./.rocketflare.json');console.log(m.kit.version, m.kit.commit)"
pnpm kit:verify
pnpm plugin list
```

Expect a clean tree, the kit version and commit, the `kit:verify` report (clean, or the package
files the app edited), and the installed plugins. Tell the
person all three before planning.

- **Below 1.0.0** (`kit.version` 0.x): stop. A 0.x app does not upgrade to 1.0: it **replants**
  (a new 1.0 app, the old app's own code carried in; `docs/upgrades/README.md`). Do not try to
  port 1.0 by hand. With no `--to` it offers the newest 0.x
  release, which the app may still take.
- **A `.rocketflare.lock.json`** (an app 1.0–1.5 left): the upgrade to 1.6 or later retires it.
  It merges each file the lock `held` from the release its record names, so no change the file
  missed is lost, deletes the lock, and lists what it held under "Retired records". Tell the person.
- **A dirty tree**: ask them to commit or stash first. The undo of an upgrade is git, so
  `kit:upgrade` refuses a dirty tree, even to plan.
- **`kit:verify` lists edited files**: nothing to fix first. The upgrade merges each edited
  package file with the kit's change. Name them to the person so the report's conflicts are no
  surprise. **`kit:verify` exits 1 on conflict markers**: a conflict of an earlier upgrade was
  never resolved; resolve it and commit before planning. **Exits 2**: it cannot read the tree; fix
  what it names first.
- **Plugins** have their own repositories and releases: each is a separate
  `pnpm plugin upgrade <id>` after this (step 6). The vendored reference plugin `example-feature`
  is scaffold and moves with the kit.

## 2. Plan

```
pnpm kit:upgrade $ARGUMENTS
```

With no `--to` it plans the newest release. `--repo <path|url>` reads the releases from another
repository for this run only (a local release, a mirror without network): it is never written to
`.rocketflare.json`, and the report names it. Use it instead of editing `kit.repo`. A flag this
app's `kit:upgrade` does not know is passed to the target release's upgrader, which refuses it if
it does not know it either. It writes only under `.upgrade/` (git-ignored): the
kit's mirror, both releases' trees, the diffs, and the report, `.upgrade/<version>/report.md` (and
`report.json`, the same in a fixed shape). Exit 0 is a plan, 1 a refusal, 2 a usage error.

**The hand-over.** The app's `kit:upgrade` checks the ground, fetches the target and checks it
whole, then prints `Handing over to release <version>'s own upgrader, commit <sha> of <kit.repo>`:
from there the **target release's code** runs on this machine and makes the plan (and, with
`--apply`, the writes). Releases are not signed (signing is planned with the long-term-support
versions): the check proves the download whole against its own `release.json`, not who published
it. Tell the person the commit, and that the plan they are about to read was made by that code.

**A refusal** prints `kit:upgrade: refused: <reason>`, the ways out, and `Nothing was written.`
Exit 1. These are every refusal the code can print, in the order it checks, each with its way out.
Never work around one by editing a record or `release.json` by hand.

*Before the fetch* (the app's own upgrader, `upgrade-run.mjs`):

| Refusal | What to do |
| --- | --- |
| `.rocketflare.json is missing or unreadable` | restore it from git (`git checkout -- .rocketflare.json`) |
| `.rocketflare.json is format N, newer than this kit-tools reads`, or `` `format` must be a whole number `` | the record was written by a later kit-tools than the app has: a half-undone upgrade. Restore `.rocketflare.json` and `packages/` from one commit (`git checkout <commit> -- …`); never edit the number |
| `this is the kit repository (… app is null)` | nothing to upgrade: run it in an app |
| `` `kit.version` is not a release `` | restore `.rocketflare.json` from git: the upgrade writes `kit` |
| `this app is on 0.x; an app below 1.0.0 replants` | step 1: a 0.x app replants |
| `.rocketflare.lock.json` cannot be read, is not JSON, or `held` records a file with no release to merge it from | restore it from git; a file with no recorded release: settle it by hand and delete its record from `held` in a commit first |
| `<root> is not a git checkout` | upgrade inside the app's git checkout: git is the undo |
| `the git tree is not clean` | commit or stash (`git stash -u`), run again |
| `.upgrade/ is not ignored by git` | add `.upgrade/` to `.gitignore`, commit, run again |
| `` `kit.repo` is not set `` | set it to the kit's repository, or pass `--repo <path|url>` for this run |
| `cannot read the kit's repository …: cannot clone` / `cannot reach` | the network or credentials (`git ls-remote <kit.repo>` shows which); a cached mirror is used when a fetch fails |
| `… .upgrade/kit.git points at <url>, not <kit.repo> — delete it and re-run` | `kit.repo` changed: `rm -rf .upgrade/kit.git`, run again |
| `no cached mirror … and --no-fetch was given` | run without `--no-fetch` once |
| `<repo> has no release tags` / `has no release X.Y.Z (newest: …)` | pick a release it names; check `kit.repo` (a mirror must carry the tags) |
| `X.Y.Z is older than this app's …` | pick a later release |
| `release X.Y.Z's tag moved` (git's own `would clobber existing tag` line above it) | a release tag never moves: ask the kit's maintainers which commit is the release. Only if the move is theirs and meant (a release cut again before it shipped): delete the mirror it names, run again (with `--to X.Y.Z` when it is the app's own version) |
| `release X.Y.Z's tag names commit A, and this app records B: X.Y.Z was cut again` | the same version at another commit (only before it shipped). If the maintainers mean it: `pnpm kit:upgrade --to X.Y.Z` (with `--repo` if it came from one) plans it like any upgrade |
| `<repo> does not hold the commit this app records …` | the release cut again replaced the one the app took: `--repo` a repository with a branch on the old commit |
| `<repo> has neither the commit this app records nor the tag …` | `kit.repo` does not hold this app's own release (a mirror missing it): fix `kit.repo` or the mirror |
| `release X.Y.Z's tree has paths that may not be written` (`..`, `.git`, absolute, a backslash or NUL, a submodule, an unknown git mode) | stop and tell the person: no kit release holds these; report it to the kit |
| `release X.Y.Z does not match its own release.json` (a file missing, changed or extra, a digest, another version's manifest, two paths that differ only by case) | stop: the download is not what the release says it is |

*At the hand-over* (the release's own upgrader takes the run):

| Refusal | What to do |
| --- | --- |
| `release X.Y.Z has no packages/kit-tools/bin/upgrade.mjs` | not a 1.x release: stop |
| `release X.Y.Z's upgrader did not run: …` | the reason follows (usually Node itself); fix it and run again |
| `this upgrader is release A's, and was handed release B` | only when `KIT_UPGRADE_ROOT` is set by hand: unset it |

*The plan* (the target's upgrader; also written to `.upgrade/<version>/report.md` with a code):

| Refusal | What to do |
| --- | --- |
| `app`: the record or the retired lock again (as above), or `` `app` cannot be read `` | as above; `app` holds the names the rename used |
| `held-base-missing`: `.rocketflare.lock.json holds a package file at a release that cannot be read` (each file with its release) | pass `--repo` a clone of the kit that holds that tag, and run again; or settle the file by hand (the release's lines taken into the app's file) and delete its record from the lock's `held` in a commit first. Never delete the record without settling the file: the changes it missed would be lost |
| `release`: `a release manifest cannot be read` | stop: tell the person |
| `plugin-clash`: `release X.Y.Z ships packages/plugin-<id>, the folder of the installed plugin <id>` | the release took over a plugin's folder name: stop, tell the person and the kit; `pnpm plugin remove <id>` first only if the person chooses to drop the plugin |
| `case-rename`: `release X.Y.Z renames files by case only` | stay on this release and tell the kit: git on macOS or Windows records such a rename as no change |
| `path`: `<path> passes through the symlink <dir>`, `needs <dir> to be a folder, and the app has a file there`, `is a folder in the app`, or a path rule (`..`, `.git`, absolute) | the app has a link, a file or a folder where the release writes: move or remove it in a commit of its own, then run again |
| `path`: `<path> cannot be written: the folder <dir> is read-only` | make it writable (`chmod u+w <dir>`), run again |
| `ignored-path`: `the release writes files this app's .gitignore ignores` | git would neither show nor undo them: add a `!<path>` line for each to `.gitignore`, commit, run again |
| `the formatter is not installed (node_modules/.bin/biome)` (printed as `kit:upgrade: Error: …`) | `pnpm install`, run again |

*With `--apply`, before the first write:* `the git tree changed while the upgrade was planning`:
something wrote into the tree during the run. Read `git status`, settle it, run again.

A usage error (an unknown flag, `--to` that is not `X.Y.Z`) exits 2. A failure *after* the first
write is not a refusal: the run stops, the report's "Where it got to" says how far it got, and the
undo is git (step 3).

**Not refusals** (each is an item in `report.json` `items`, and the upgrade goes ahead): a kit
package file the app edited (merged; a conflict is marked), an installed plugin that does not fit the release (`kind:
'plugin'`, the members named, the ways: `pnpm plugin upgrade <id>`, fix it, or `pnpm plugin remove
<id>`; ask the person which), a package the release removes while the app changed some of its
files (those are kept).

**Read the plan's report with the person.** Say in a few lines: which release, how many files it
writes, and what is left for them. `report.json` `items` is the list to work through, in its
order: a moved test's exemptions (`kit-checks-moved`, `kit-checks-by-hand`) first, then package
conflicts (`conflict`, `conflict-kept`), then plugins, then the other package files kept, then the
edited packages' tests to run (`package-tests`), then scaffold suggestions (`scaffold-suggestion`)
and diffs, then the rest. The sections
that matter most:

- **Exemptions moved to kit-checks.ts**, first, when present. A test the app had edited was taken
  out of the scaffold by the release (into a kit check that runs in every app) and declared the
  app's own exemptions (an allow-list entry, a route waiver). The kit check reads them from
  `apps/web/src/kit-checks.ts` and fails until they are there: the upgrade wrote those it could
  read, each group marked `// carried from <file>`; a `kit-checks-by-hand` item is one it could not
  read: move its entries by hand under the key it names, each with its reason. Read each with the
  person.

- **Conflicts (resolve before the gate)**, next. Both the app and the release changed the same
  lines of a kit package file. A `conflict` item is written into the file with git's markers
  (`<<<<<<< this app`, `=======`, `>>>>>>> release <version>`), every other change of the release
  merged in around them; `base` is the release it was merged from, and `diff` the release's change
  (`.upgrade/<version>/conflicts/<path>.diff`). `.upgrade/<version>/state.json` `conflicted` lists
  them, and `kit:verify` (the gate's first step) fails until no marker is left. A `conflict-kept`
  item is one that cannot be written with markers (a binary file, a link or folder, a merge that
  places a name twice or does not parse): the app's file is kept, the release's side is beside the
  report (`diff`, the merge in `conflict`, the release's file in `kit`), and **the kit's change is
  not offered again after this upgrade**: take what the app wants of it now (step 4).

- **Retired records**, when the app had a `.rocketflare.lock.json`: the lock is deleted, and each
  file it held was merged from the release its record named (which may be older than the app's),
  so a change it missed since is offered now, cleanly or as a conflict above. Each plugin row was
  compared once with the plugin's `release.json`; a difference is a warning to read.

- **`kit-list-edited`**: a key of the kit's lists (`kitOnly`, `core`, `guidance`,
  `retiredSurfaces`, or a kit surface, `surfaces.<id>`) the app had changed in `.rocketflare.json`.
  The lists live in `packages/kit-tools/kit.json` from 1.6.0 and the upgrade removed the key from
  the app's file; `app` is the value it had. Re-make the change in `kit.json` with the person (a
  package edit) or drop it.

- **Files that run code: read this section before you apply.** It comes first in the plan's
  output and the report (and is `runsCode` in `report.json`); it is absent when the list is
  empty. Each file there runs without the app importing it: `.claude/settings.json` hooks and the
  scripts a hook or skill runs, `.mcp.json`, `.github/workflows/`, git hooks, the `scripts` of a
  `package.json` (each changed command, old and new), pnpm's settings, tool configs, `scripts/`,
  shell scripts, Dockerfiles and compose files, a wrangler toml's `[build]`. A file *replaced* or
  *added* runs the release's content on its own trigger (an agent hook at the next session, a
  workflow at the next push): open each with the person in `.upgrade/<version>/tree/` and say what
  it will run. One *merged* runs the merge of the app's file and the kit's change: read the merge
  (`git diff` after `--apply`) with the kit's `diff`. One *left alone* keeps the app's; its diff
  is the kit's change.

- **Kit packages**. A file the app had not changed is the release's; one it changed was merged
  with the release's change (listed as merged).
- **Scaffold files replaced / added / removed**: files the app never changed. Nothing to do. A
  removed test carries its why: where the release moved it (a kit check, a kit-only test, a
  package's own test).
- **Files the release removed that the app changed (kept)**: a moved test the app had edited
  carries its why. Move the app's own cases to a test of the app's own under `apps/web/tests/` and
  its exemptions to `kit-checks.ts` (done for you where the first section says so), then delete
  the kept copy: it runs beside the kit check, frozen at the old kit. An edit made only to pass a
  test that is now kit-only is no longer needed.
- **Scaffold files merged with the app's edits** (`scaffold.merged`): the app's file with the
  kit's change merged in, written as merged (Biome is not run over it). A `package.json` whose
  lines did not merge (scripts the app keeps sorted) is merged by key (`byKey`): the kit's
  changed keys taken, the app's kept, in the app's order. Not an item, but read each
  in `git diff` with the person after `--apply`: a clean merge is git's judgement, not a review.
- **Scaffold suggestions** (`scaffold-suggestion` items): the app's file kept as it was, because
  the merge conflicted or could not be made (its `why` says which). The kit's change is
  `.upgrade/<version>/suggestions/<path>.diff`, and the merge with its markers, when there is one,
  `<path>.conflict`, which shows where the two sides met. A `package.json` merged by key is a
  suggestion only for the keys both changed (`keys`): the rest of the kit's change was written,
  the app's value of each such key kept, and `<path>.conflict` holds each key's two values.
  Nothing records it: the next upgrade merges from this release, so what is not carried now is
  not offered again.
- **The app's own since birth** and **the app deleted**: each names a diff under
  `.upgrade/<version>/diffs/`. These are the person's decisions (step 4).
- **New files skipped**: they belong to an example or a feature the app removed, or to an example
  new in the release. Examples reach a fresh app only: never add one by hand unless asked.
- **Dependencies**, **Database**, **Export changes** (public names the release added, removed or
  changed: look for the removed and changed ones in the app's code, and import their replacement
  from a public subpath, `docs/KIT-API.md` §1, never an `internal/` or unlisted module), and
  **What a person must do**: each release's porting-note steps, in order.

If several releases are in range, ask whether to go all the way or one at a time. One at a time,
each committed, is easier to review.

## 3. Apply

```
pnpm kit:upgrade --to <version> --apply
```

It checks the tree is still clean, writes every file (each one whole), then runs
`pnpm install`, formats the scaffold files it replaced or added (never one it merged) with the release's Biome, the generators, `drizzle-kit generate` (a migration file when a table
changed; it never connects to a database, and runs with no terminal) and the test tiers, stopping
at the first failure. It never commits
and never runs the gate: its last line says how many items are left and that the gate has not run.

**With conflict markers written**, the commands that parse the sources (`plugin-api-doc`,
`unit-doors`, `drizzle-kit generate`) are deferred, the rest run, and `--apply` exits 0: a
`commands-deferred` item, and the report's "Once every conflict marker is resolved, run:" line,
name them. Resolve every conflict first, then run that line (and read a new migration as below).

**When a command fails**, the report's "Where it got to" names it, with a "To finish" line. Fix
the cause (usually the app's own code against a changed public name), then run what it says.
**To abandon the upgrade:** `git checkout -- . && git clean -fd && pnpm install`. Nothing outside
the tree but the ignored `.upgrade/` was written. Once you have run the gate (step 5), its tests
migrated this checkout's test database to the release's schema, and git does not undo that: drop
that database (`pnpm test` names it on its first lines) before the next upgrade or test run.

## 4. Carry over what the app wants

Open each diff the report names with the person. `porting.md` beside this file has the detail for
migrations, the wrangler tomls, `.dev.vars.example`, `package.json` and the unit lists: read it
before touching any of them.

- **A `conflict`** (first): resolve it in the file with the person, as in a git merge. Between
  the markers, `this app` is the app's lines and `release <version>` the release's: keep the
  release's change and the app's where it still matters, and delete the markers. Read the `diff`
  to see what the release meant. Check the merge outside the markers too (it was written as git
  merged it). Then `pnpm kit:verify` reports no conflict markers. Nothing is recorded: committed,
  the file is the app's edit, and the next upgrade merges from this release.
- **A `conflict-kept`**: the app's file was kept. Its `why` says why it could not be marked (a
  block placed twice names the name and its lines: in its `conflict` file keep one copy). Open the
  `kit` file (the release's) and the `diff` with the person, and take into the app's file what it
  wants now: **this change is not offered again**, because the next upgrade merges from this
  release. Say plainly what is declined, if anything.
- **A file the retired lock held** ("Retired records"): settled as a `conflict` or
  `conflict-kept` above when it conflicts; a clean merge needs nothing, but tell the person which
  of the release's changes it took that the lock had held back.
- **A `scaffold-suggestion`**: the kit's change between the two releases, in the app's names,
  that did not merge into the app's file. Carry over what applies, by hand, with the `.conflict`
  as a guide. Never copy the kit's whole file over the app's, and never leave markers in it.
- **A merged scaffold file**: read the merge with the person; undo with git what they do not want.
- **A file the app deleted**: usually nothing; say what the kit changed in case it matters.
- **A kit guidance file the app changed** (a `KIT.md`, a kit rule or skill, a kit document):
  merged, or a suggestion, like any changed scaffold file. Better: move the app's own text into the app's file beside
  it (`CLAUDE.md`, `.claude/rules/app/`, `docs/app/`; for a kit skill's `SKILL.md`,
  `docs/app/skills/<skill>.md`, which the skill reads before it starts) and restore the kit's file
  from the release tree, `.upgrade/<version>/tree/`, so the next upgrade replaces it.
- **`package.json`, the wrangler tomls, `.dev.vars.example`**: scaffold too. A new binding goes in
  both tomls with its `<PLACEHOLDER>`, never a resource id (`pnpm provision cloudflare <env>`
  fills it). A dependency the report lists goes into the `package.json` it names.
- **The unit lists** (`src/kit.ts`, `src/app.ts` and its twins, the plugin barrels): never written
  by the upgrade, but for a porting-note step that is one exact edit whose anchor lines are still
  the kit's ("Porting-note steps the upgrade made": read it in `git diff`). If a porting note adds
  a kit unit, add the line by hand.

Then the porting notes' steps ("What a person must do"), top to bottom: each step is
self-contained, and each is a `porting-note` item. A step whose condition is false for this app is
not an item: the report counts it in one line ("Not applicable: …"), so do not look for it; nor
is one whose change is already in the tree the upgrade leaves (listed as done, with what put it
there: "in place after the merge", "done by the upgrade" where it replaced, added or edited the
file, or "already in the app's file": its `done:` test, or its `absent` condition's text, now
matches). A
step marked take-kit (its item has `takeKit` and `saved`) is a package file the upgrade wrote as
the release has it, the app's edit not merged: the app's version is in
`.upgrade/<version>/<saved>`, and the step says what of it to carry back, by the seam it names.

**The edited packages' tests** (each `package-tests` item). The release was merged into a kit
package the app had edited, and an app's gate never runs a kit package's own tests. Once the
database is migrated (below), run each item's command, `pnpm test --kit <folder>` (it runs over
the test kit's fixture app, not this app).
A failure is not a gate failure: it is an item to judge with the person. Either the app's edit
meant it (the kit's test pins the behaviour the edit changed): say so, and make sure the app's own
tests pin the edit; or it is a bug, in the edit or in the merge: fix it in the package file. Never
edit the kit's test to make it pass.

**Database.** A `migration-prompt` item means `drizzle-kit generate` stopped on a question (a
table or column it cannot tell created from renamed) and wrote nothing: run `pnpm db:generate` in
a terminal and answer it with the person. A `migration-destructive` item names a statement of the
new migration that is not plainly additive (a drop, a rename, a type change): read it with the
person; a rename drizzle-kit wrote as a drop and an add loses data, so regenerate it as a rename.
A `migration-review` item is additive but changes who sees or may write what, or writes rows (a
`CREATE POLICY`, `USING (true)` above all; a rule, a trigger, a `GRANT`, an `INSERT`, a `dblink`
call): read it with the person. A `format-failed` item means the release's Biome did not run over
the scaffold files the upgrade wrote: fix what it names, then run the item's `command`.
Read the generated `apps/web/migrations/*_kit-<version>.sql` with the person, then:

```
pnpm db:generate --check     # a scratch database: the journal applies cleanly
pnpm db:migrate              # role, migrations, the kit's SQL supplements, grants
```

Never edit a migration the upgrade did not write, and never touch `apps/web/migrations/meta/`.

## 5. The gate and the commit

The upgrade is **done** when every item in `report.json` `items` is settled, no conflict marker is
left (`pnpm kit:verify`), and `pnpm gate` passes. The tool never runs the gate: run it now. A failing typecheck in
a plugin the report listed as not fitting is that item: settle it as the person chose. After a
fix to an app-owned plugin package, run the command `pnpm plugin check` names, `pnpm plugin export
packages/plugin-<id>`, and commit its `plugin.json` and `release.json` with the upgrade. A
`⚠ [kit-check] roles-table` line (a warning, never a failure in an app) means the release changed
a default cell the app's matrix inherits: run `pnpm web roles:table`, read the diff of
`docs/roles-table.md` with the person (`docs/ROLES.md`), and commit it with the upgrade.

Commit once per release: `Upgrade Rocketflare to <version>`. The upgrade already wrote
`.rocketflare.json` (`kit`, `history`) and deleted a retired `.rocketflare.lock.json`: commit them with the rest.

## 6. Then each plugin, separately

A plugin is not part of this upgrade. Once the kit's release is committed and green, hand off to
`/rf-plugin`, once per installed plugin:

```
pnpm plugin upgrade <id>             # the plan
pnpm plugin upgrade <id> --apply
```

The vendored `example-feature` answers "upgrade it with `pnpm kit:upgrade`" and does nothing.
Finish with `pnpm plugin check`, and read its `warn:` lines, not only its exit code: each names
its fix (`<id>:uses-undeclared` on an app-owned package is `pnpm plugin export
packages/plugin-<id>`, then a commit).

## 7. Hand back

End the turn with `AskUserQuestion`: **run it** (`pnpm dev`: one process, the Worker inside Vite
on `DEV_PORT`, default 3000), **upgrade the plugins** (step 6),
**the next release** if more are in range, **review the diff** together, or **stop**.

## Rules

- **Never carry a diff over without the person.** A changed scaffold file is theirs; a
  suggestion is the kit's offer, and a merge is undone with git where they do not want it.
- **Never edit `release.json` by hand.** A kit package file the app needs changed is edited
  directly; the next upgrade merges it. There are no held records: `pnpm kit:upgrade --held` is
  refused.
- **Never edit `kit` or `history` in `.rocketflare.json`.** The upgrade writes them.
- **Never copy a kit migration.** `drizzle-kit generate` wrote the app's.
- **Never write a resource id into a wrangler toml.**
- **Never add an example's files the report skipped**, unless the person asks for that example.
- **Never squash several releases into one commit.**
- **Never weaken or delete a test to make the gate pass.** A failing test is evidence. An
  app-written test is deleted only when a kit package test asserts the exact case (named in the
  commit), or when it guards nothing (it always passes, asserts only a mock, or repeats another);
  a security, tenancy or permission test only when the exact kit case is named. A kept copy of a
  test the release moved is deleted once its own cases and exemptions are moved, as its why says.
  List every deletion in the commit.
- **A kit package's test failing after the merge is judged, never silenced**: the edit's intended
  change (pinned in the app's own tests) or a bug (fixed). It is not a gate failure.
- **A number the kit chose never fails the app.** Kit budgets warn in an app and kit defaults are
  the app's to change (`docs/CONCEPTS.md` §13.6); only a real platform limit fails. A release
  check that fails the app over either is a kit defect: report it, never raise the app's number
  or restyle the app.
- **Adapt the app to the release's idiom** rather than add kit surface for old code; a real gap
  is an edit to the package file, reported.
- `rm -rf .upgrade` is always safe: it is a cache.
