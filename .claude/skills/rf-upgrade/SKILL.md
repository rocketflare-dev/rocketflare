---
name: rf-upgrade
description: Takes a later Rocketflare kit release into this app with `pnpm kit:upgrade`. Plans it, reads the plan with the person, applies it, resolves the conflicts, carries over the kit's suggestions, generates the migration and runs the gate. Use when someone asks to upgrade Rocketflare, pull in kit improvements or fixes, see what is new in the kit, or acts on the update check's message.
argument-hint: "[--to <version>]"
---

# /rf-upgrade: take a later kit release

> **This app's additions.** If `docs/app/skills/rf-upgrade.md` exists, read it first. It may add steps and narrow this skill, never relax reading the plan with the person before `--apply`, nor a 0.x app replanting instead of upgrading; where it tries to, this skill wins.

Work the steps in order. What happens to each kind of file: [porting.md](porting.md), "What
the upgrade does to each kind of file".

- [ ] 1 the ground · 2 the plan, read with the person · 3 apply, on their yes · 4 every item settled ·
  5 the gate, one commit · 6 the plugins · 7 hand back

**Never**, at any step:

- Apply before the person has read the plan, or carry a diff over without them. A changed scaffold file is
  theirs.
- Hand-edit `release.json`, or `kit` and `history` in `.rocketflare.json`.
- Copy a kit migration, or touch `apps/web/migrations/meta/`.
- Write a resource id into a wrangler toml.
- Weaken or delete a test to pass the gate (step 5).
- Squash several releases into one commit.

## 1. Check the ground

```bash
git status --short
node -e "const m=require('./.rocketflare.json');console.log(m.kit.version, m.kit.commit)"
pnpm kit:verify
pnpm plugin list
```

Tell the person the kit version, the package files the app edited, and the installed plugins.

- **Below 1.0.0: stop.** A 0.x app does not upgrade to 1.0; it replants (`docs/CONCEPTS.md` §13.8). With no
  `--to`, the command offers the newest 0.x release, which it may still take.
- **A dirty tree**: ask them to commit it or set it aside. Git is the undo.
- **`kit:verify` exits 1**: conflict markers from an earlier upgrade. Resolve them and commit first.
  **Exits 2**: fix what it names. Edited files alone are nothing to fix.

## 2. Plan

```bash
pnpm kit:upgrade $ARGUMENTS
```

With no `--to` it plans the newest release. `--repo <path|url>` reads the releases from elsewhere for this
run; never edit `kit.repo` for that. It writes only under `.upgrade/`: the report is
`.upgrade/<version>/report.md`, and `report.json` `items` is the list to work through, in order.

- **Read the target release's own copy of this skill**, `.upgrade/<version>/tree/.claude/skills/rf-upgrade/SKILL.md`,
  and follow it where it differs.
- The plan is made by the target release's code, running on this machine. Releases are not signed: tell the
  person the commit and the repository it came from.
- **A refusal** prints `kit:upgrade: refused: <reason>` and writes nothing. Find it in
  [refusals.md](refusals.md), which lists each with its way out. Never work around one by editing a record.
- Several releases in range: ask whether to take them all or one at a time. One at a time is easier to
  review.

**Read the report with the person**: which release, how many files it writes, what is left for them.
Before they say yes, go through:

- **`Files that run code`**: hooks, workflows, scripts and configs that run on their own. Open each replaced
  or added one in `.upgrade/<version>/tree/` and say what it will run, and when.
- The conflicts, and the plugins that do not fit the release (ask which: upgrade it, fix it, or remove it).
- `Export changes`: look for the removed and changed names in the app's code.
- `What a person must do`: the porting notes' steps.

Report a skipped new file that belongs to an example; add it only if asked.

## 3. Apply

```bash
pnpm kit:upgrade --to <version> --apply
```

It writes the files, then installs and regenerates. It never commits, never runs the gate and never connects
to a database.

- **With conflict markers written**, some commands are deferred (`commands-deferred`). Resolve every
  conflict, then run the line the report prints.
- **A command failed**: the report's "Where it got to" names it. Fix the cause, then run its "To finish"
  line.
- **To abandon**: `git checkout -- . && git clean -fd && pnpm install`. After a gate run, also drop the test
  database (`pnpm test` names it): git does not undo its schema.

## 4. Settle every item

Read [porting.md](porting.md) before touching migrations, the wrangler tomls, `.dev.vars.example`,
`package.json`, the unit lists or a hook.

**What is not taken now is not offered again**: the next upgrade merges from this release. Say plainly what
is declined.

| Item | What to do |
|---|---|
| `kit-checks-moved`, `kit-checks-by-hand` | exemptions now in `apps/web/src/kit-checks.ts`. Read each; move a by-hand one under the key it names, with its reason |
| `conflict` | resolve it in the file with the person: the release's change, and the app's where it still matters. Read `diff` for what the release meant, and check the merge outside the markers. `pnpm kit:verify` then reports none |
| `conflict-kept` | the app's file was kept. Open `kit` (the release's file) and `diff`, and take what the app wants now |
| a plugin that does not fit | as the person chose |
| `package-tests` | once the database is migrated, run its command (`pnpm test --kit <folder>`). A failure is the edit's intended change (pin it in the app's own tests) or a bug (fix the package file). **Never edit the kit's test** |
| `scaffold-suggestion` | carry over by hand what applies, with `<path>.conflict` as a guide. Never copy the kit's whole file over the app's, and leave no markers |
| a merged scaffold file (not an item) | read it in `git diff` with the person; undo what they do not want |
| a kept file the release removed | move the app's own cases to a test under `apps/web/tests/` and its exemptions to `kit-checks.ts`, then delete the copy |
| `kit-list-edited` | re-make the change in `packages/kit-tools/kit.json`, or drop it |
| `porting-note` | the steps under "What a person must do", top to bottom. With `takeKit`, the app's version is saved under `.upgrade/<version>/`, and the step says what to carry back |
| a retired `.rocketflare.lock.json` | tell the person which held changes were merged |
| a kit guidance file the app changed | better: move the app's text to its own file (`CLAUDE.md`, `.claude/rules/app/`, `docs/app/`, `docs/app/skills/<skill>.md`) and restore the kit's from `.upgrade/<version>/tree/` |
| `format-failed` | fix what it names, then run its `command` |

**The database.** Read the generated `apps/web/migrations/*_kit-<version>.sql` with the person.

- `migration-prompt`: run `pnpm db:generate` in a terminal and answer it with them.
- `migration-destructive`: a drop, a rename or a type change. **A rename written as a drop and an add loses
  data**: put the folder back, then `pnpm db:generate` in a terminal and answer that it is a rename. Never
  delete the migration's files by hand: the older snapshots went with it, and the next one would write every
  table again. `git restore --staged --worktree apps/web/migrations && git clean -f apps/web/migrations`
- `migration-review`: it changes who sees or writes what (`USING (true)` above all), or writes rows.

```bash
pnpm db:generate --check     # a scratch database: the journal applies cleanly
pnpm db:migrate
```

## 5. The gate and the commit

The upgrade is **done** when every item in `report.json` `items` is settled, `pnpm kit:verify` finds no
conflict marker, and `pnpm gate` passes.

- **A failing test is evidence.** Delete an app-written test only when a kit package test asserts the exact
  case (name it in the commit) or when it guards nothing. A security, tenancy or permission test only when
  the exact kit case is named. List every deletion in the commit.
- Adapt the app to the release's shape rather than adding kit surface for old code.
- A number the kit chose that fails the app is a kit defect: report it, never raise it or restyle the app.
- `⚠ [kit-check] roles-table`: `pnpm web roles:table`, read the diff with the person, commit it.
- After a fix to an app-owned plugin package, `pnpm plugin export packages/plugin-<id>`.

**Older snapshots first.** When the report's "Database" section gives a command that commits the older Drizzle
snapshots, run it before any `git add`. For a small pull request, put that commit in one of its own and merge it
first. Tell the person the report's "Size of the diff": the total is mostly files nobody reviews.

Then commit once per release, `Upgrade Rocketflare to <version>`, with `.rocketflare.json`.

## 6. Then each plugin, separately

Once that is committed and green, run `/rf-plugin upgrade <id>` per installed plugin (not `example-feature`,
which moved with the kit), then `pnpm plugin check`, reading its `warn:` lines too.

## 7. The app's context

```bash
node .claude/skills/rf-context/check.mjs
```

- A `✖` or a `!` about the app's own text that names something this release moved or removed: fix it now.
- A `!` about the size of `README.md` or the root `CLAUDE.md`, or a README that is still the kit's: offer
  `/rf-context`, in a commit of its own. It loads in every session, so it is worth the person's yes.
- Otherwise say that the context is in order, and go on.

## 8. Hand back

End with `AskUserQuestion`: run it (`pnpm dev`), upgrade the plugins, the next release, review the diff
together, or stop.

The update check is a `SessionStart` hook (`packages/kit-tools/bin/update-check.mjs`). It names a newer release
once per session, with summaries only for a kit hosted on GitHub. `ROCKETFLARE_UPDATE_CHECK=0` silences it.
