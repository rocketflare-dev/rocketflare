---
name: rf-replant
description: Replant a 0.x app onto kit 1.x — a fresh 1.x tree on its own branch and worktree, the app's own code, settings and migrations carried over, then every kit file the app edited re-made item by item (a kind at a time, the mechanical ones in batches) by the ladder (obsolete, seam, move, edit — a direct edit to the package file). Use when a 0.x app's upgrade refuses a 1.x release, or someone asks to replant, cross to 1.x, or resume a replant.
argument-hint: "<path to the 0.x app>"
---

# /rf-replant — a 0.x app onto 1.x

The replant builds the app again on a fresh 1.x tree instead of merging 1.x into it. Read
`docs/REPLANT.md` first if the person has not: it says what this costs and what it never touches.
Every command is `node <kit>/scripts/replant.mjs <command>`, where `<kit>` is the kit checkout at
the release: `status` prints it, and every command `next` prints names it in full.

## Where you run

- **Phases 0–3** (check → carry): in the kit checkout. The app is `$ARGUMENTS`.
- **The item loop**: in the replant worktree (`<app>-replant`). `plant` places this skill there,
  ignored through the repository's `info/exclude` and never committed; `finish` removes it. Open
  the session in the worktree so the app's own 1.x guard and rules apply.

## Rules, at every step

1. **Every change belongs to an item.** Take a kind of item at a time (`next --kind <k> --all`),
   decide each, and close the mechanical ones together (`done --batch`); judgement items (an
   edit to kit code, a test reconcile, a `plugin-convert-left`) one at a time or in a small batch,
   each with its own note. A replay of decisions already made (a rehearsal's patches, a
   sub-agent's closes of a package) may be one large batch; it is judgement made now that stays
   small. Never make a change that belongs to no item.
2. **Edit a kit package (`packages/kit-*`) only as an item's last rung**: prefer what 1.x already
   has, a seam, or the app's own file. The guard lets the first edit to a package file through
   with a note beside it; read the note (`kit:verify` lists the edit). The app's own files are the
   app's to change: an item may thread `ctx.units` through the app's own seed or reset code, or move
   its file handling to `ctx.storage()`, when 1.x asks for it. A kit gap (1.x has no public way to
   do what the app needs) is such an edit too: its note names the gap, its diff stays whole so it
   can go upstream unchanged, and its test goes in the package's own tests. Never reshape the
   app's code around a gap without saying so. App code that does not fit 1.x is not a gap: change
   it to the idiomatic 1.x shape (a seam, a unit's slot) rather than add kit surface for it. Add
   surface only where 1.x truly cannot do what the app needs, and report it.
3. **Never weaken or delete a test** to make it pass. A failing test is evidence: find whose item
   it is, and carry its intent. A test that pins a kit default is narrowed to what the kit
   promises, and reported; one for a feature "1.x removed" is checked against kit main first
   ([loop.md](loop.md), `test-*`). The one exception is the deletion rule ([loop.md](loop.md),
   "Deleting a test"). A test file the kit shipped into the app in 0.x is always deleted, at rung
   obsolete, once the assertions the app added about its own behaviour have moved into an app test.
   An app-written test is deleted only when a kit package test asserts the exact case, or when it
   guards nothing. Every deletion is listed in the test accounting and the PR.
4. **Never push.** Never open a PR, never deploy.
5. **The gate is the judge.** Run every check the way `pnpm gate` runs it (its Biome flags,
   `pnpm typecheck` (every package's script), the whole suite under its project): a check that
   passes another way proves nothing at `finish`.
6. **Never touch the app's own checkout** (its files, branches, `.dev.vars`) or any database but
   the worktree's own local or test one. The live database is the person's (`finish` prints how).
   When `apps/web/.env.test` takes the test port from a variable (`${TEST_DB_PORT:-<default>}`),
   export it and assert it in every shell before `done`, `pnpm test`, the gate or `finish`
   (`export TEST_DB_PORT=<port> && [ "$TEST_DB_PORT" = <port> ] || exit 1`): the committed
   default may be another server on this machine.
7. **Never hand-edit a generated file** (the plugin barrels, `public-functions.json`, the
   migration journal, a plugin's `release.json`, `pnpm-lock.yaml`): run the command that writes it.
   The guard's refusal names it (`pnpm plugin add|remove`, `pnpm plugin export`, `pnpm
   db:generate`; `done` writes `public-functions.json`). An installed app-owned package's barrel
   lines are re-wired from its manifest by `pnpm plugin add packages/plugin-<id>`. When no command writes what you need,
   the gap is the command's: report it (**Blocked**, below) and, once the person agrees, close it
   in the command as a kit gap (rule 2), never in the file.
8. **Record what you improvised.** Every step this skill or an item did not cover (a command you
   had to guess, a workaround, a check you added) is a gap: say it in the item's note as you go,
   and keep a running list outside the worktree for the report (Finish).
9. **Stop at an item boundary** when asked, or when the session must end: close or set aside the
   item in hand, then say in one line where it stopped (`stopped after <id>; <n> open; next:
   <id>`).
10. **A number the kit chose never fails the app.** Kit budgets (bundle ceilings, contrast, chunk
   discipline, design-lint bans) warn in an app, and kit defaults (theme, look, nav, roles, copy,
   example code, CI timeouts) are the app's to change (`docs/CONCEPTS.md` §13.6). Only a real
   platform limit fails. A kit check that fails the app over either is a kit defect: fix the kit
   (warn in an app, or move the pin to a kit-only test) as a kit gap, never raise the app's number
   or restyle the app to pass.
11. **Kit rules are guides.** Where honouring a rule's letter costs real work for no gain, take the
   pragmatic fix and record the exception (the reason, and where it is) in the item's note and the
   code. Never loosen the rule itself.
12. **Verify by risk**: scale checks to the change's size and how well tests cover it. Hand-check
   what no test covers or what moved; never crawl every route or screenshot every page.

## Phases 0–3: a plan shown, then applied

Run each without `--apply`, show the person the plan (the table, the counts), apply on their yes:

1. `check <app>`: every precondition. A refusal names its way out; fix nothing in the app
   yourself, tell the person. `check` and `plant` start from the app's `main`; when its work is
   on another branch, give `--main <branch>` to all three. `inventory` reads the same branch
   through git, whatever the app checkout has out (its report notes when it did).
2. `inventory <app> --plugin-source <clone>`: give one clone per plugin repository the app
   installed from (`pnpm plugin list` names them; a clone's `origin` must be the repository's
   URL). Without it the plugins' files are "not compared" and an edit the app made to a plugin is
   missed. The app's own plugins record the app's repository: the inventory knows them by the
   app checkout's remotes, following a remote that is a local path (a clone of a clone) to that
   repository's remotes. When none of them names the app's repository, every own plugin reads
   as published and "not compared": add its URL as a fetch-only remote, or carry each with
   `plugins --own <id>`. Show the summary table and its "Agent items (estimate)" row: what the loop takes in
   from the inventory, one item per edited kit file, changed test, guidance file to review and
   edit to a kit example plugin or file edited or added in a published plugin, plus one item for
   the own files at a former kit path, if any. The rewriter adds about one item per own import of
   something 1.x moved (a rehearsal: 57 estimated, 18 import items on top).
3. `plant <app> --apply --install`: the branch `replant/<version>` in a new worktree, the 1.x tree
   in the app's names. `pnpm kit:verify` in the worktree then lists no edited file.
4. `carry <worktree>` then `--apply`: the mechanical carries, one commit per seam (a seam with
   nothing to write is recorded in the next seam's commit).
5. From here, `next <worktree>` says what is left: `guidance`, `tests`, `rewrite`, then
   `plugins`, each run as a plan first. `rewrite --apply` leaves its writes uncommitted: `next`
   shows them as the item `phase:rewrite`; read the diff, then close it. `plugins` takes the same
   `--plugin-source` clones as `inventory` (none when no plugin was installed from a plugin
   repository: `next` says which need one), and commits one plugin at a time, each a package: a
   published one by `plugin add` of its release for 1.x (the app's edits become items, re-made
   on the package), the app's own by `plugin convert` (a 0.x plugin's manifest in the app is
   `apps/web/src/plugins/<id>/plugin.json`). For each published plugin the app edited,
   read the plan's line "the copy changed N of its M file(s)": when the app has clearly diverged
   (most of it rewritten, its behaviour the app's), carry it as the app's own with `--own <id>`;
   otherwise keep the default. Tell the person which and why; the choice is recorded per plugin.
   After its commits the step runs `plugin check`, Biome with the gate's flags and a
   `db:generate` probe; when the packages are not installed yet, it opens the item
   `plugins:install`: run `pnpm install` in the worktree, close the item (it commits
   `pnpm-lock.yaml`), then `plugins <worktree> --check`. What fails becomes `plugin-*` items.

## The loop

```
next <worktree> --all                       every open item, one row each, grouped by kind;
                                            the database item in a section of its own (when
                                            it says first: before any kit-code batch)
next <worktree> --kind <kind> --all         one kind: id, paths, what it is, the proposed close,
                                            where its texts are on disk
  … decide each; make the changes; prove them …
done <worktree> --batch <decisions.json>    [{ "id", "note", "rung"?, "nothing"?,
                                            "tests-failing"?, "also"?, "files"? }, …]

next <worktree> [--id <id>] [--full]        one item, marked doing, with everything it needs
done <worktree> <id> --note "<the intent, in one line>" [--rung <rung>] [--also <id>]… [--files <path>]… [--scope <path>]…
done <worktree> <id> --made-in <commit> --note "<…>" [--rung <rung>]   its change is in an earlier commit
```

**Commits only for changes.** A close that changes no file (`--nothing`, an obsolete close, a rule's
close, `--made-in`) makes no commit: it is a record in `.upgrade/replant-<version>/closed.json`,
and the next commit the loop makes (a close with a change, a set-aside, `finish`'s report) carries
it, a `Replant-Item` and a `Replant-Closed` line each. `status`, `next`, `refresh`, `done` and
`finish` read the records as done; `next --id <id> --reopen` takes one back. A batch is one commit
for every decision that changed files. Expect a branch of tens of commits, not one per item.

**Closed by rule.** Before it prints anything, `next` closes what the item and the worktree
decide alone, with no commit (a record each), and prints each with its reason: a dependency range the app moved
within its major while 1.x kept its own, an import item whose file is gone or no longer holds the
import, the `.dev.vars` leftover of an app that has none. Read the lines it prints; one that should
have been worked is taken back with `next --id <id> --reopen`. `finish`'s report lists them.

**A kind at a time.** `next --kind <k> --all` is the cheap view: read an item's full texts (the
paths in its row, or `next --id <id>`) only when its row does not settle it. Write the decisions
to a file outside the worktree and run `done --batch`: each decision is checked as one `done`
checks it, every changed file must belong to exactly one decision (its item's paths, or the
paths it names in `"files"`, which any decision may give, a folder ending in `/` covering the files
under it when it is inside the item's own paths or a package's, `packages/<name>/`; two items sharing a file are one decision with `"also"`, and a `"nothing": true` decision
claims no file another decision changed), Biome and the kit tests run once, and any failure commits nothing and names the
items. The decisions that changed files are one commit, a `Replant-Item` per item and each
item's note and rung in its `Replant-Closed` line; those that changed nothing ride in it. Mechanical kinds (carry
leftovers, imports, plugin edits to docs) go in large batches; judgement items one at a time or a
few together, each with its own note.

`next` (one item) prints the item's files, the app's old diff (one over 60 lines by its hunks and
path: `--full` prints it), the 1.x file, the proposal or the three texts, the ladder with each
rung's evidence and exact commands, the acceptance, and the `done` line.
`done` refuses unless something changed (or `--nothing` with the reason in the note), an edit to
kit code names its rung, Biome passes on the changed files, and the kit tests the change touches
pass (a package's own tests when the item edits it, the roles suites for a role cell, the route conformance suite for a scaffold route;
the test database must be up). It regenerates the units' `public-functions.json`, then commits with
`Replant-Item: <id>`; with no file changed, it records the close instead (above). A close takes
only its own files: another open item's changed files are left as they are, unlinted, untested
and uncommitted, so parallel work does not block it (a phase, `phase:rewrite`, takes every
change: the items it opened are reviews of files it wrote); `--scope <path>` narrows it further, for
work in files no item names. A change already committed (by hand, or with another item's
close): `done <id> --made-in <commit>` runs the item's checks on that commit's files and records
it citing the commit. A kit test that fails because of another open item's change: close with
`--tests-failing "<that item, and why>"`, which the report lists (in a batch, on one decision: it
covers every decision that test is attributed to). A change that deletes a file closes the open
import items of that file with it. Per-kind steps and the evidence each rung
needs: [loop.md](loop.md). The 1.x seams an edit may move to: [seams.md](seams.md).

**The ladder**, for an edit to kit code that is a package in 1.0. Take the first rung that holds:

1. **obsolete**: 1.x already does it. Show the 1.x lines; change nothing (`--nothing`).
2. **seam**: 1.x has a place for it ([seams.md](seams.md)). Use it; the package stays as released.
3. **move**: the edit only added the app's own code to a kit file. Move it to an app file and
   point the imports at it.
4. **edit**: make the edit to the package file directly. No record: `pnpm kit:verify` lists the
   file, and every later `pnpm kit:upgrade` merges the release's changes into it. An edit so wide it
   reshapes a package is the owner's call: close with `--owner "<question>"`.

## A plugin package with many items: one sub-agent

When one of the app's own plugin packages (`packages/plugin-<id>/`, converted by `plugins`) has
many open items (`next --all` groups them; about eight or more), hand that package to ONE
sub-agent while the main loop **pauses**: start it, wait for it, then go on. The main loop only
orchestrates: it briefs, reads the report, and takes what was left. Never two at once,
and never the main loop alongside it (the worktree's tree lock refuses a second writer anyway).
Its brief, in full:

- it works only on the items whose paths are under `packages/plugin-<id>/`, and writes no file
  outside that folder;
- it follows these rules and loop.md: never weakens a test, never pushes, the acceptance for each
  item (`pnpm plugin check <id>`, the package's tests);
- it closes its own items with `done` or `done --batch`, sequentially;
- an item whose fix needs a file outside the package it leaves open, and says which and why;
- it reports: the items it closed (id and rung), the items it left and why, every exported
  signature of the package it changed, and the commands it ran with their results.

**A replay needs no sub-agent; new judgement does.** The sub-agent is for decisions nobody has
made yet. When a busy package's items replay decisions already made (an earlier rehearsal's
patches and notes, applied and closed as one large batch, rule 1), the main loop does the replay
itself, with no sub-agent, however many items the package has. What the replay leaves open on that
package (items it did not cover, or that came out differently this time) is new judgement: if it
is still about eight or more items, hand those, and only those, to one sub-agent after the batch;
fewer, work them in the main loop.

When it returns, read its report, run `status`, and take the items it left with `next`. A
signature it changed cascades: the app's other plugin packages that import this one fail their
`plugin check` until they follow. The sub-agent leaves them alone; the main loop runs plain
`pnpm plugin check` over the whole tree once it returns, before the next package (each
importer's own errors are a `plugin-check` item `done` opened).

## When to ask the owner

Close the item with `done <worktree> <id> --owner "<question>"` (nothing uncommitted) and `next`
moves on. Ask when: an edit would reshape a whole package; a destructive statement in the generated
migration needs a reason; two of the app's intents conflict; an edit's purpose cannot be read from
its diff, its commit or its tests. One question, answerable with a choice. An item you cannot do
now but needs no owner: `--deferred "<reason>"`. Once answered, or once it can be done,
`next --id <id>` takes it back (open again, so a single `done` or a batch closes it).

**Blocked** (a command fails in a way no item explains, the tool, the kit or this skill looks
wrong, or you would have to guess a command): stop, and patch nothing around it. Report the exact
command, its output, the ways out with the one you recommend, and what is uncommitted (`git
status`), so the person can fix the cause and you resume where you stopped.

## Resume

A new session: `status <worktree>`, then `next <worktree>`. An item left `doing` is shown again
with its uncommitted diff: finish it, or undo only its paths. Changes that belong to no item are
refused until undone. `next --id <id>` takes another item while the one `doing` has nothing
uncommitted (it goes back to todo); while it has, `next --id` shows the other item to read and
takes nothing. A follow-up fix to an item already done (a test it broke,
found later): `next --id <id> --reopen`, the fix (uncommitted changes made first are fine), then
`done` again, which closes it in a commit of its own. The app's main moved meanwhile: `refresh <worktree> --apply`,
and its commits become items. The kit's 1.0.0 was cut again since the plant (the
owner says so; only before 1.0.0 ships): not `refresh`, but the worktree's own `pnpm kit:upgrade
--to 1.0.0` after `rm -rf .upgrade`, one commit (`docs/REPLANT.md`, "The kit's 1.0.0 cut again").
An upgrader that answers "Already on 1.0.0" predates that: run the new release's, as that section
shows.

## Finish

`next` says when no item is open. Then `finish <worktree>` (the plan), and `finish <worktree>
--apply`: install, `pnpm kit:verify`, `pnpm gate` on the worktree's own test database, then the
report `docs/app/replant-<version>.md` committed, and this skill removed (read the rest of this
section before you run it). Relay what it prints: the
items set aside or left for the owner, the test database's name, and the person's next steps (the
review, the database step on a branch of production, staging, the hand-over `git merge -s ours`).
Run none of those yourself.

**Then add what you improvised** (rule 8) to the report as a section of its own, `## Improvised`,
one line per gap (what was missing, what you did), and commit it: `finish` writes the report
whole, so add it after.

**Then the smoke check**, in the worktree, on its own local database. The gate does not run the
app; this does. Copy `apps/web/.dev.vars.example` to `apps/web/.dev.vars` (unless the carry put
one there) with `DEV_WORKERS_AI=off`, a free `DEV_PORT` and `APP_URL` on that port; then `pnpm
dev:db:up`, `pnpm db:migrate`, `pnpm seed --demo` and `pnpm dev` (one process: the Worker runs
inside Vite on `DEV_PORT`). Scale it to risk (rule 12): the pages whose code the replant moved or
edited, and what no test covers, not every route. For each role the seed prints (owner, admin,
member), dev-login (`/login?as=<email>`) and check:

- those pages render (no error boundary, no blank page);
- no API call answers 4xx or 5xx while those pages load;
- the plugins' pages are styled (their classes reach the stylesheet);
- a member gets 403 on an admin write.

A plugin or page behind a feature flag the seed leaves off: turn it on with `pnpm seed --demo
--feature <key>` (repeatable; the seeded tenant's override), or through `/admin/feature-flags`
as a **global** admin. Writing a flag (`PATCH /api/admin/feature-flags/<key>`) needs the platform
flag: the tenant's owner and admin get 403. The seed creates one global admin and prints it
(`user  admin@<devAccountDomain>  global admin`, the domain from `apps/web/src/brand.ts`; not
`admin@example.test`, which is the tenant's admin); on a deployment it is an address in
`BOOTSTRAP_ADMIN_EMAILS`. A flag marked `environmentGated` also needs its key in
`FEATURES_ENABLED` in `.dev.vars`.

A headless Playwright script over the installed Chrome (`channel: 'chrome'`, a fresh context, no
shared profile) does this; write it outside the worktree and never commit it. Report each failure
as a finding for the person; stop the stack with `pnpm dev:stop`. After the hand-over the app's own checkout needs `pnpm install`, and
its own pre-replant test database dropped by name (its policies still name the old role, which a
server where the worktree's test database made `rocketflare_app` never renames).
