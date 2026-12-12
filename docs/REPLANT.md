# Replanting a 0.x app onto 1.x

Kit 1.x is not reached by `kit:upgrade`. Its kit code lives in packages, and a 0.x app's
tree has the same code spread through `apps/web/src`, often edited. Merging the two would mean
resolving every one of those edits against moved files. The replant does the opposite: it plants
a fresh 1.x tree in the app's names, carries the app's own work onto it, and re-makes each edit
the app made to kit code, one at a time, with the rule that decides where it belongs. You can read
this guide before cloning anything.

## What it is, and what it never touches

- **Its own branch, in its own worktree.** `plant` makes the branch `replant/<release>` (`replant/1.2.1`) from the app's
  `main` in a new worktree beside the app (`<app>-replant`). Everything happens there, one commit
  per step that changes files, each with a `Replant-*` trailer, so a stopped replant resumes from
  the branch alone. An item closed with nothing to change makes no commit: it is recorded beside
  the state (`closed.json`) until the next commit carries its trailer, so a replant of hundreds of
  items is a branch of tens of commits.
- **Never touched:** the app's checkout, its branches, its untracked files, and every database
  but the worktree's own local or test one. Nothing is pushed. The undo is printed at every step
  (remove the worktree and the branch).
- **Run from a checkout of the kit at the release the app replants onto** (the workbench), with `node scripts/replant.mjs`
  and Claude Code's `/rf-replant`, which drives the steps and the item loop. The workbench is only
  read and run from; the app's work happens in the worktree.

## What it costs

The cost is set by how much kit code the app edited, and `inventory` measures it before anything
is written: every tracked file is classed as identical to the kit, the app's own, regenerated, a
mechanical carry, or an edit to kit code. Only the edits (and the changed kit tests and guidance)
are worked by hand, one item each. A kit file whose changed lines are all comments counts as
identical; an own file at a path an earlier kit release had (left by an old upgrade) is still
carried, but counted apart and offered for dropping; each file the app edited or added in a
published plugin is an item too, re-made on that plugin's package.

| The app edited | Items | What to expect |
| --- | --- | --- |
| Nothing of the kit | 1–3 (the database, `.dev.vars`) | under an hour: the phases are scripted |
| A few files | about one per edited file | a few hours; the first rehearsal copy (below) had 12 |
| Tens of files, the kit's services | tens | a day or more; the second rehearsal copy had 79 |
| A kit file rewritten (an agent runtime, a nav) | one item, but a large one | the owner decides whether to carry it as an edit |

Measured on a scratch copy of 0.51.4 with eight hand edits (one per rung, a scaffold route and
its test), one own domain, own text in a `CLAUDE.md`, and one commit on `main` during the replant:
check, inventory (5 s), plant with its install (15 s), the twelve carries, guidance, tests and the
rewrite took under a minute of machine time. The loop had 12 items, each a few minutes of an
agent's work; `finish` (install, `kit:verify`, the gate) took 46 s. The gate found one thing the
loop had not: a helper moved out of a kit file must live inside the domain that imports it.

A second rehearsal took a heavier scratch copy: cut at 0.50.0 and brought to 0.51.4 by its own
upgrader, two own domains with tables, routes, pages, jobs, an agent and a tool, 47 edited kit
files across every class (brand and theme, both tomls, permissions, nav, routes and pages, kit
services, three behaviour changes, two restyled components, a column on a kit table), eight
changed kit tests, 15,000 characters of own guidance, and three plugins (two published, one
edited; one the app's own). The scripted phases took about six minutes; the loop had 79 items
(42 closed with a change, 31 settled by another item's change or with nothing to do) and about
twenty minutes of an agent's work, most of it turning the app's shipments code into a domain;
`finish` ran the gate five times before it passed (90 s each), each failure a kit test the loop
had not run (since then, `done` runs the kit tests each item brings into the gate; not yet
measured on a rehearsal). The database step on a restored copy of the seeded database: the migration was
additive, the role renamed, every row and policy equal, isolation held as `rocketflare_app`, and
the rollback brought back a working 0.51.4.

## The order of the work

1. **Check** (`check <app>`): the app is on 0.51.0 or later, clean, its provenance whole. Each
   refusal says how to fix it. Writes nothing.
2. **Inventory** (`inventory <app>`): the table of classes and the item estimate. Writes only in
   the workbench. Like `check` and `plant`, it reads the app's `main` (`--main <branch>` for
   another), whatever branch the app checkout has out.
3. **Plant** (`plant <app> --apply --install`): the branch, the worktree, the 1.x tree renamed to
   the app's names and installed. `pnpm kit:verify` lists no edited file at this point.
4. **Carry** (`carry <worktree> --apply`): the mechanical carries, a commit each (a carry with
   nothing to write is recorded in the next one's commit instead of an empty one): migrations,
   tomls (every one of the app's `[vars]` values and its crons; a cron 1.x's toml declares that
   the app moved is put back, as an item), `.dev.vars.example` and the app's test ports, config,
   the app's release number and `CHANGELOG.md` (which 1.x's rename would restart), a `LICENSE` or
   `SECURITY.md` the app changed (the kit's MIT notice kept in `LICENSES/kit-MIT.txt`), brand, theme,
   runtime names, hooks, CI, the app's units, the provenance file, and the app's own files.
5. **Guidance, tests, rewrite, plugins**: the app's own text in its 1.x homes; its tests sorted
   (unchanged kit tests dropped, changed ones by their 1.x home, its own carried; a changed 0.x kit
   test becomes an item, and the loop deletes it at rung obsolete once the app's own assertions in
   it have moved to an app test; an app-written test is deleted only when a kit package test holds
   the exact case or it guards nothing, each deletion listed in the report and the PR); the imports of
   its own code rewritten onto 1.x's modules (an own file in a kit folder 1.x emptied, or kept
   fewer than one in ten of the files of, moves under `apps/web/src/<slug>/` or its one domain);
   its installed plugins carried as packages, one commit each (below). The guidance step writes the
   plugins' own guidance first, as the app had it; the plugins step gives it the kit's names back.
6. **The item loop** (`next`, then `done`): the items in a fixed order, a kind at a time
   (`next --kind <kind> --all` lists them one row each; `done --batch` closes many in one commit,
   after one Biome run and one run of the kit tests they touch). A close that changes no file
   commits nothing: it is a record the next commit carries. A close takes only its own files, so
   work on another item beside it does not block it (`--scope <path>` narrows it further; a phase
   such as `phase:rewrite` takes every change, the files its own items review among them), and
   `done --made-in <commit>` closes an item whose change an earlier commit already holds. `next`
   first closes, with no commit, and prints, what the item and the worktree decide alone: a dependency range the app moved
   within its major while 1.x kept its own, an import whose file is gone or no longer holds it, the
   `.dev.vars` of an app that has none; the report lists them. The order: what the carries
   left, the files at a former kit path to drop, the database (last instead when an item edits a kit table: until then kit tests that
   read a 1.x column fail on the carried 0.x schema), the imports with the edits they depend on,
   scaffold edits (with a three-way proposal), edits to kit package code, tests, guidance, the
   app's later commits. An edit to kit package code goes down a ladder, and stops at the first rung that
   holds: **obsolete** (1.x does it),
   **seam** (1.x has a place for it), **move** (it only added the app's own code), **edit** (a direct
   edit to the package file, which every later upgrade merges). Such judgement items are worked one at
   a time, or a few together with a note each. `done` commits an item only once Biome and the kit tests its change
   touches pass (the tests of a package the item edits, the roles suites for a role cell, the route
   conformance suite for a scaffold route), and keeps the units' `public-functions.json`
   current. A kit edit the app recorded in `localEdits` is one item, with the recorded reason.
7. **Finish** (`finish <worktree> --apply`): install, `pnpm kit:verify`, `pnpm gate` on the
   worktree's test database, the report (`docs/app/replant-<release>.md`) committed. Then the person:
   the review, the database rehearsal, a staging deploy, the owner's sign-off, the hand-over.

`done` and `finish` print the test database's host and port before they run the app's tests. An
app whose `apps/web/.env.test` takes the port from a variable (`localhost:${TEST_DB_PORT:-5435}`)
must have it set in the shell: unset, the run would reach the committed default, which on the
machine running the replant may be another app's server, so both refuse, and nothing runs.
`--allow-default-port` takes the default on purpose.

### The kit's 1.0.0 cut again before the hand-over

Before 1.0.0 ships, the kit may cut it again at a later commit after a replant planted the old
one. `refresh` does not take it (it carries the 0.x app's own new commits); the replanted worktree
takes it as an upgrade of the same version, one commit of its own, before the hand-over:

```
rm -rf .upgrade                                  # in the worktree: the mirror holds the old tag
pnpm kit:upgrade --to 1.0.0 [--repo <kit>]       # the plan: "1.0.0 (commit A) → 1.0.0 cut again (commit B)"
pnpm kit:upgrade --to 1.0.0 [--repo <kit>] --apply
```

The kit repository must still hold the commit the worktree took (a branch on it): the upgrade
compares the two 1.0.0 trees, replaces what the app has not changed and reads 1.0.0's note in
full. A worktree planted from a 1.0.0 cut before this existed answers "Already on 1.0.0": run the
release's own upgrader on it instead, from a checkout of the kit at the new tag:

```
rm -rf .upgrade
KIT_UPGRADE_ROOT="$PWD" node <kit checkout at 1.0.0>/packages/kit-tools/bin/upgrade.mjs --to 1.0.0 --repo <kit>
```

then the same with `--apply`. Only before 1.0.0 ships: a released tag never moves, and an upgrade
refuses one that has.

## The database

The replant changes no data. 1.x's schema changes against 0.51 are additive (columns, tables, indexes:
1.2 adds the email outbox), and the app's database role is renamed from `<app>_app` to `rocketflare_app` by the replanted
app's own `db:migrate`.

- **In the worktree:** `pnpm db:generate --name replant`, then `db-check` on the result. It
  refuses any statement that is not additive until a person writes why it is intended, in a file
  committed beside the migration. Read the SQL whole first: a table that only changed its name
  is a rename (its rows kept), and a column a later data migration reads is dropped there, after
  the fill (`docs/replant/database.md`, "Reading the generated migration").
- **On the live system, by a person, later:** rehearse first on a copy of production (a Neon
  branch, or a restored dump): a parity snapshot before, `pnpm db:migrate`, a snapshot after, and
  the compare (row counts, tenant counts, policies, grants, role attributes; exit 0 only when all
  are equal). A table the migration renamed to a plugin's name, its rows kept, compares as one
  table: explained in the migration's `.explained.json` (read with `--added-by`), or given as
  `--rename old=new`. Then staging, then production. `finish` prints these commands for the app; the full
  runbook is `docs/replant/database.md` in the workbench.
- **Rollback:** `ALTER ROLE rocketflare_app RENAME TO <app>_app;` as the migration owner, then
  redeploy the 0.x Worker. The 0.x Worker keeps working against the migrated database meanwhile.
- **Limits:** the columns 1.x added stay after a rollback (the 0.x code ignores them), and the
  app then takes no new 0.x migrations until it replants again. A role belongs to the server, so
  on a self-hosted server shared by several apps the rename acts on all of them at once. An app in
  `TENANT_SCOPE_MODE=enforce` follows the order in `docs/RLS.md` "After a replant".

## Plugins

1.x has one plugin shape, the package (`packages/plugin-<id>/` on `@rocketflare/kit-sdk`), so
every 0.x plugin, copied into the tree, leaves the replant as a package. `plugins <worktree>
--plugin-source <clone>` carries each one after the rewrite, one commit each, with 1.x's own
plugin command:

- **A published plugin** becomes its package release: the newest one whose `kit` range admits
  1.x, installed by `pnpm plugin add` from the clone. Each file the app edited or added is an item
  with its diff and its home in the package; the agent re-makes it there as a direct edit, which
  `pnpm plugin upgrade` merges from then on (no record), or in the scaffold the add laid out,
  which is the app's.
- **A published plugin the app clearly diverged from** (most of it rewritten) becomes the app's
  own plugin instead: `--own <id>` carries its tree as the app had it and converts it. The plan
  prints, for each, how much the app changed; the agent judges, says why, and the choice is
  recorded on the plugin's item, in its commit and in the replant report. Its repository's
  releases no longer reach it; a later `pnpm plugin export` can publish it.
- **The app's own plugin** is carried as the app wrote it, its imports rewritten, then converted
  by `pnpm plugin convert`; what convert cannot settle is an item each.
- **The kit's reference plugin** is 1.x's package already; the app's edits to it are items.

A published plugin with no package release for 1.x (or no clone given) is not carried: an item
names both ways out, the clone or `--own`. Give the same clones to `inventory`, one per plugin
repository (each clone's `origin` the repository's URL): without one, a plugin's files are not
compared and an edit the app made to them is missed.

## Which apps can replant

- **0.51.0 or later.** An app below takes the newest 0.x release with its own upgrader first
  (`pnpm kit:upgrade --to <newest 0.x> --apply`), then replants. A pin below 0.51.0 is not
  supported: the carries are written against 0.51's layout.
- **Its provenance file whole** (the kit version and commit it was made from), and the kit
  repository reachable at that commit.
- An app's own upgrader prints the exact commands when asked for any 1.x release
  (`pnpm kit:upgrade --to 1.2.1`), with this app's paths filled in.

## Not verified yet

Said plainly, so nobody relies on it:

- **Real apps, so far.** Two real apps have replanted: a heavily edited one onto 1.0.0 (hundreds of
  items, six of its own plugins converted to packages), and one that edited almost nothing onto
  1.2.0 (twelve items, `finish` green on its first run, every page and role equal to its 0.x self).
  Each found defects the rehearsals had not (a stale local `main`, an own `LICENSE` replaced, a
  parity compare that could not pass on a release that adds a table); each is fixed with a test.
  A real app with published plugins carried as packages has not replanted yet.
- **The live database step**: the role rename and its rollback are proved on a local Postgres 17
  (and the `neon` driver through its local proxy), and on a restored copy of a seeded database;
  not on Neon itself, where the migration owner is not a superuser; never on a copy of real
  production data, and never in `enforce` mode under load.
- **An app in `TENANT_SCOPE_MODE=enforce`**: both rehearsals ran in `off`.
- **A published plugin carried as its package with the app's edits re-made**, then upgraded by
  `pnpm plugin upgrade`: proved by fixtures and a scratch copy, not by a rehearsal of a real app.
- **The staging deploy** of a replanted app, and its deploy workflow's migrate.
- **The app's other checkouts and CI after the hand-over**: the rehearsals checked the app's own
  checkout only (it needs `pnpm install`, and its pre-replant test database dropped by name).
- **A workbench other than macOS.** The scripts were run on macOS only.
