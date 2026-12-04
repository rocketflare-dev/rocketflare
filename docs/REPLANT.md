# Replanting a 0.x app onto 1.0

Kit 1.0 is not reached by `kit:upgrade`. Its kit code lives in sealed packages, and a 0.x app's
tree has the same code spread through `apps/web/src`, often edited. Merging the two would mean
resolving every one of those edits against moved files. The replant does the opposite: it plants
a fresh 1.0 tree in the app's names, carries the app's own work onto it, and re-makes each edit
the app made to kit code, one at a time, with the rule that decides where it belongs. You can read
this guide before cloning anything.

## What it is, and what it never touches

- **Its own branch, in its own worktree.** `plant` makes the branch `replant/1.0.0` from the app's
  `main` in a new worktree beside the app (`<app>-replant`). Everything happens there, one commit
  per step, each with a `Replant-*` trailer, so a stopped replant resumes from the branch alone.
- **Never touched:** the app's checkout, its branches, its untracked files, and every database
  but the worktree's own local or test one. Nothing is pushed. The undo is printed at every step
  (remove the worktree and the branch).
- **Run from a checkout of the kit at 1.0.0** (the workbench), with `node scripts/replant.mjs`
  and Claude Code's `/rf-replant`, which drives the steps and the item loop. The workbench is only
  read and run from; the app's work happens in the worktree.

## What it costs

The cost is set by how much kit code the app edited, and `inventory` measures it before anything
is written: every tracked file is classed as identical to the kit, the app's own, regenerated, a
mechanical carry, or an edit to kit code. Only the edits (and the changed kit tests and guidance)
are worked by hand, one item each.

| The app edited | Items | What to expect |
| --- | --- | --- |
| Nothing of the kit | 1–3 (the database, `.dev.vars`) | under an hour: the phases are scripted |
| A few files | about one per edited file | a few hours; the rehearsal copy (below) had 12 |
| Tens of files, the kit's services | tens | days; several patches, and questions for the owner |
| A kit file rewritten (an agent runtime, a nav) | one item, but a large one | the owner decides between a patch and eject |

Measured on a scratch copy of 0.51.4 with eight hand edits (one per rung, a scaffold route and
its test), one own domain, own text in a `CLAUDE.md`, and one commit on `main` during the replant:
check, inventory (5 s), plant with its install (15 s), the twelve carries, guidance, tests and the
rewrite took under a minute of machine time. The loop had 12 items, each a few minutes of an
agent's work; `finish` (install, `kit:verify`, the gate) took 46 s. The gate found one thing the
loop had not: a helper moved out of a kit file must live inside the domain that imports it.

## The order of the work

1. **Check** (`check <app>`): the app is on 0.51.0 or later, clean, its provenance whole. Each
   refusal says how to fix it. Writes nothing.
2. **Inventory** (`inventory <app>`): the table of classes and the item estimate. Writes only in
   the workbench.
3. **Plant** (`plant <app> --apply --install`): the branch, the worktree, the 1.0 tree renamed to
   the app's names and installed. `pnpm kit:verify` is clean from here on.
4. **Carry** (`carry <worktree> --apply`): the mechanical carries, a commit each: migrations,
   tomls, `.dev.vars.example`, config, brand, theme, runtime names, hooks, CI, the app's units,
   the provenance file, and the app's own files.
5. **Guidance, tests, rewrite**: the app's own text in its 1.0 homes; its tests sorted (unchanged
   kit tests dropped, changed ones by their 1.0 home, its own carried); the imports of its own
   code rewritten onto 1.0's modules.
6. **The item loop** (`next`, then `done`): one item at a time, in a fixed order: what the carries
   left, the imports with the edits they depend on, scaffold edits (with a three-way proposal),
   edits to sealed code, tests, guidance, the app's later commits, the database. An edit to sealed
   code goes down a ladder, and stops at the first rung that holds: **obsolete** (1.0 does it),
   **seam** (1.0 has a place for it), **move** (it only added the app's own code), **copy-out**
   (one public module, the app's from then on), **patch** (a recorded diff the upgrades re-apply),
   **eject** (the package becomes the app's; only the owner decides that).
7. **Finish** (`finish <worktree> --apply`): install, `pnpm kit:verify`, `pnpm gate` on the
   worktree's test database, the report (`docs/app/replant-1.0.0.md`) committed. Then the person:
   the review, the database rehearsal, a staging deploy, the owner's sign-off, the hand-over.

## The database

The replant changes no data. 1.0's schema changes against 0.51 are additive (columns, an index),
and the app's database role is renamed from `<app>_app` to `rocketflare_app` by the replanted
app's own `db:migrate`.

- **In the worktree:** `pnpm db:generate --name replant`, then `db-check` on the result. It
  refuses any statement that is not additive until a person writes why it is intended, in a file
  committed beside the migration.
- **On the live system, by a person, later:** rehearse first on a copy of production (a Neon
  branch, or a restored dump): a parity snapshot before, `pnpm db:migrate`, a snapshot after, and
  the compare (row counts, tenant counts, policies, grants, role attributes; exit 0 only when all
  are equal). Then staging, then production. `finish` prints these commands for the app; the full
  runbook is `docs/replant/database.md` in the workbench.
- **Rollback:** `ALTER ROLE rocketflare_app RENAME TO <app>_app;` as the migration owner, then
  redeploy the 0.x Worker. The 0.x Worker keeps working against the migrated database meanwhile.
- **Limits:** the columns 1.0 added stay after a rollback (the 0.x code ignores them), and the
  app then takes no new 0.x migrations until it replants again. A role belongs to the server, so
  on a self-hosted server shared by several apps the rename acts on all of them at once. An app in
  `TENANT_SCOPE_MODE=enforce` follows the order in `docs/RLS.md` "After a replant".

## Plugins

A plugin installed in the 0.x app (its tree under `apps/web/src/plugins/`) is to be carried as
the app's own code in the old plugin shape, and moved to a published 1.0 plugin later. **That
carry is the replant's plugin step, which is still being built (slice R8 of the plan) and is not
on this checkout:** until it is, replant only an app whose plugins are the kit's examples.

## Which apps can replant

- **0.51.0 or later.** An app below takes the newest 0.x release with its own upgrader first
  (`pnpm kit:upgrade --to <newest 0.x> --apply`), then replants. A pin below 0.51.0 is not
  supported: the carries are written against 0.51's layout.
- **Its provenance file whole** (the kit version and commit it was made from), and the kit
  repository reachable at that commit.
- An app's own upgrader prints the exact commands when asked for 1.0.0
  (`pnpm kit:upgrade --to 1.0.0`), with this app's paths filled in.

## Not verified yet

Said plainly, so nobody relies on it:

- **A real app.** The replant has run on scratch copies only: the rehearsal copy above, and the
  fixtures of its tests. The first pilot on a real app is the next step.
- **The live database step**: the role rename and its rollback are proved on a local Postgres 17
  (and the `neon` driver through its local proxy), not on Neon itself, where the migration owner
  is not a superuser; never on a copy of production data, and never in `enforce` mode under load.
- **Plugins** (above), and an app whose `main` moves during the replant beyond `refresh`'s items.
- **The staging deploy** of a replanted app.
- **A workbench other than macOS.** The scripts were run on macOS only.
