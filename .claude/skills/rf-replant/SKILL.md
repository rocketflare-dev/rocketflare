---
name: rf-replant
description: Replants a 0.x app onto kit 1.x. Builds a fresh 1.x tree on its own branch and worktree, carries over the app's own code, settings and migrations, then re-makes every edit the app had made to kit files, item by item. Use when a 0.x app's upgrade refuses a 1.x release, or someone asks to replant, cross to 1.x, or resume a replant.
argument-hint: "<path to the 0.x app>"
---

# /rf-replant: a 0.x app onto 1.x

`docs/REPLANT.md` is the person's guide: have them read it first. Every command is
`node <kit>/scripts/replant.mjs <command>`, where `<kit>` is the kit checkout at the release
(`status` prints it; `--help` on each command lists its flags).

- **Phases 0–3** run in the kit checkout. The app is `$ARGUMENTS`.
- **The item loop** runs in the replant worktree (`<app>-replant`), in a session opened there, so the
  app's 1.x guard and rules apply. `plant` places this skill there; `finish` removes it.

Read [loop.md](loop.md) before the first item, and [seams.md](seams.md) when an edit may have a 1.x
seam.

## Rules, at every step

1. **Never push, open a PR or deploy.**
2. **Never touch the app's own checkout** (files, branches, `.dev.vars`) or any database but the
   worktree's own local or test one. The live database is the person's.
3. **Never weaken or delete a test to make it pass.** A failing test is evidence: find whose item it
   is and carry its intent. The only deletions allowed are in loop.md, "Deleting a test".
4. **Every change belongs to an item.** Close mechanical items together (`done --batch`), and
   judgement items (an edit to kit code, a test reconcile, a `plugin-convert-left`) alone or a few
   together, each with its own note. A replay of decisions already made (a rehearsal's patches) may be
   one large batch.
5. **Edit a kit package (`packages/kit-*`) only as the ladder's last rung.** Change app code that does
   not fit to the 1.x shape rather than add kit surface for it. Only where 1.x truly cannot do what the
   app needs is it a **kit gap**: make the edit in the package, name the gap in the note, and report it.
6. **Never hand-edit a generated file** (the plugin barrels, `public-functions.json`, the migration
   journal, a plugin's `release.json`, `pnpm-lock.yaml`): run the command that writes it, which the
   guard's refusal names. If no command writes what you need, that is **Blocked** (below).
7. **Check the way the gate checks**: `pnpm typecheck`, Biome with the gate's flags, the whole suite.
   Scale hand checks to risk: what no test covers, or what moved. Never crawl every route.
8. **A kit budget or default never fails the app** (`docs/CONCEPTS.md` §13.6): a kit check that does is
   a kit gap to fix in the kit, never a raised number or a restyled app. Where a kit rule's letter costs
   real work for no gain, take the pragmatic fix and record the exception in the note and the code.
9. **Record what you improvised** (a guessed command, a workaround): in the item's note, and in a list
   kept outside the worktree for the report.
10. Stop only at an item boundary: close or set aside the item in hand, then say
    `stopped after <id>; <n> open; next: <id>`.

When `apps/web/.env.test` takes the test port from a variable (`${TEST_DB_PORT:-<default>}`), set it in
every shell before `done`, `pnpm test`, the gate or `finish`, because the default may be another app's
server: `export TEST_DB_PORT=<port> && [ "$TEST_DB_PORT" = <port> ] || exit 1`.

## Phases 0–3: a plan shown, then applied

Run each without `--apply`, show the person the plan, and apply on their yes:

1. `check <app>`: every precondition. Fix nothing in the app yourself; relay the way out it names.
   When the app's work is not on `main`, give `--main <branch>` to all three of `check`, `inventory`
   and `plant`.
2. `inventory <app> --plugin-source <clone>`, one clone per plugin repository the app installed from
   (`pnpm plugin list` names them; the clone's `origin` must be that URL). Without it an edit to a
   plugin is missed. If the app's own plugins read as published and "not compared", add the app
   repository's URL as a fetch-only remote, or carry each with `plugins --own <id>`. Show the summary
   table and its "Agent items (estimate)" row.
3. `plant <app> --apply --install`: the branch `replant/<version>` in a new worktree. `pnpm kit:verify`
   there lists no edited file.
4. `carry <worktree>`, then `--apply`: one commit per seam.
5. `next <worktree>` names what is left: `guidance`, `tests`, `rewrite`, then `plugins`, each a plan
   first. `rewrite --apply` leaves its writes uncommitted as the item `phase:rewrite`: read the diff,
   then close it.

`plugins` takes the same `--plugin-source` clones. The app's own plugins (manifest at
`apps/web/src/plugins/<id>/plugin.json`) are converted to packages. For each published plugin, read "the
copy changed N of its M file(s)": when the app has clearly diverged, carry it with `--own <id>`;
otherwise keep the default, which re-makes the app's edits on the release. Tell the person which and
why. If it opens `plugins:install`, run `pnpm install` in the worktree, close that item, then
`plugins <worktree> --check`.

## The loop

```
next <worktree> --all                       every open item, one row each, by kind
next <worktree> --kind <kind> --all         one kind: id, paths, proposed close, texts on disk
done <worktree> --batch <decisions.json>    [{ "id", "note", "rung"?, "nothing"?,
                                            "tests-failing"?, "also"?, "files"? }, …]

next <worktree> [--id <id>] [--full]        one item, marked doing, with everything it needs
done <worktree> <id> --note "<the intent, in one line>" [--rung <rung>] [--also <id>]… [--files <path>]… [--scope <path>]…
done <worktree> <id> --made-in <commit> --note "<…>" [--rung <rung>]   the change is in an earlier commit
```

1. Take a kind at a time. Decide from the rows; open an item in full only when its row does not settle
   it. Work the database item first when `next` says so.
2. Read the items `next` closed by rule. Take one back with `next --id <id> --reopen` when it should
   have been worked.
3. Make the changes, run the acceptance `next` printed, then `done`. It lints, runs the kit tests the
   change touches and commits only the item's files. A close that changes no file makes no commit; the
   next commit carries its record.

**The ladder**, for an edit to kit code that is now a package. Take the first rung that holds; the
evidence each needs is in loop.md:

1. **obsolete**: 1.x already does it. Show the 1.x lines; change nothing (`--nothing`).
2. **seam**: 1.x has a place for it (seams.md). Use it.
3. **move**: the edit only added the app's own code to a kit file. Move it to an app file.
4. **edit**: edit the package file. One so wide it reshapes the package is the owner's call.

## A plugin package with many items: one sub-agent

When one of the app's own plugin packages has about eight or more open items that need new judgement,
hand that package to ONE sub-agent while the main loop **pauses**. Never two at once, never the main
loop alongside it. A batch that replays decisions already made stays in the main loop; hand over only
what the replay leaves open. The brief, in full:

- it works only on the items whose paths are under `packages/plugin-<id>/`, and writes no file
  outside that folder;
- it follows this skill's rules and loop.md, with each item's acceptance (`pnpm plugin check <id>`, the
  package's tests);
- it closes its own items with `done` or `done --batch`, sequentially;
- an item whose fix needs a file outside the package it leaves open, and says which and why;
- it reports the items closed (id and rung), the items left and why, every exported signature it
  changed, and the commands it ran with their results.

Then run `status` and take the items it left. Run plain `pnpm plugin check` over the whole tree once it
returns, before the next package: a changed signature breaks the packages that import it.

## When to ask the owner

`done <worktree> <id> --owner "<question>"`, with nothing uncommitted: one question, answerable with a
choice, naming the evidence. Ask when an edit would reshape a whole package, a destructive statement in
the generated migration needs a reason, two of the app's intents conflict, or an edit's purpose cannot
be read from its diff, commit or tests. An item that must wait but needs no owner:
`--deferred "<reason>"`. `next --id <id>` takes either back.

**Blocked** (a command fails in a way no item explains, the tool or this skill looks wrong, or you would
have to guess a command): stop and patch nothing around it. Report the exact command, its output, the
ways out with the one you recommend, and `git status`.

## Resume

`status <worktree>`, then `next <worktree>`. An item left `doing` is shown with its uncommitted diff:
finish it, or undo only its paths.

- A follow-up fix to a closed item: `next --id <id> --reopen`, the fix, then `done`.
- The app's main moved: `refresh <worktree> --apply`; its commits become items.

## Finish

Read this section before you start it: `finish` removes the skill from the worktree.

1. `finish <worktree>` (the plan), then `finish <worktree> --apply`: install, `pnpm kit:verify`,
   `pnpm gate`, and the report `docs/app/replant-<version>.md`, committed.
2. Relay what it prints: the items set aside or left for the owner, the test database's name, and the
   person's next steps (review, the database step on a branch of production, staging, the hand-over
   merge). **Run none of those yourself.**
3. Add your improvised list to the report as `## Improvised`, one line per gap, and commit it.
4. Smoke-check the app in the worktree, on its own local database. Copy
   `apps/web/.dev.vars.example` to `apps/web/.dev.vars` unless the carry put one there, with
   `DEV_WORKERS_AI=off`, a free `DEV_PORT` and `APP_URL` on that port; then `pnpm dev:db:up`,
   `pnpm db:migrate`, `pnpm seed --demo`, `pnpm dev`. Sign in at `/login?as=<email>` for each role the
   seed prints, and open the pages whose code moved or that no test covers:
   - they render, with no 4xx or 5xx from the API;
   - the plugins' pages are styled;
   - a member gets 403 on an admin write.

   Turn on a flag the seed leaves off with `pnpm seed --demo --feature <key>`; an `environmentGated`
   flag also needs its key in `FEATURES_ENABLED` in `.dev.vars`. A headless Playwright script
   (`channel: 'chrome'`, a fresh context) does this: keep it outside the worktree. Report each failure
   to the person, and stop the stack with `pnpm dev:stop`.
5. Tell the person that after the hand-over the app's own checkout needs `pnpm install`, and its old test
   database dropped by name: its policies name the 0.x role.
