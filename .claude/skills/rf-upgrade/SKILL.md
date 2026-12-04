---
name: rf-upgrade
description: Take a later Rocketflare kit release into this app — plans it with `pnpm kit:upgrade` (sealed packages replaced, patches re-applied, untouched scaffold replaced, everything the app changed left alone with the kit's diff), walks the report and its refusals with the person, applies it, and carries the diffs over by hand. Use when someone asks to upgrade Rocketflare, pull in kit improvements, check what is new in the kit, or acts on the update check's message.
argument-hint: "[--to <version>]"
---

# /rf-upgrade — take a later kit release

The app has two kinds of kit code (`docs/CONCEPTS.md` §13). **Sealed packages**
(`packages/kit-*`) are the kit's: an upgrade replaces them whole. The **scaffold** is the app's: an
upgrade replaces a scaffold file only while the app has not changed it, and otherwise leaves it
alone and writes the kit's diff beside a report. **Nothing is ever merged.** Your job: plan, read
the report with the person, apply, and carry the diffs over by hand where they want them.

**Often you arrive here from the update check.** A `SessionStart` hook
(`packages/kit-tools/bin/update-check.mjs`) tells Claude once per session that `kit.repo` has a
newer release, with each release's one-line summary. It is a pointer, not a plan: start at step 1.
`ROCKETFLARE_UPDATE_CHECK=0` silences it; deleting `.claude/kit-update-check.json` forces a
re-check (it caches a day).

## 1. Check the ground

```
git status --short
node -e "const m=require('./.rocketflare.json');console.log(m.kit.version, m.kit.commit, Object.keys(m.ownership??{}).join(' ')||'(owns nothing)')"
pnpm kit:verify
pnpm plugin list
```

Expect a clean tree, the kit version, what the app owns, `kit:verify: clean`, and the installed
plugins. Tell the person all four before planning.

- **Below 1.0.0** (`kit.version` 0.x): stop. A 0.x app does not upgrade to 1.0: it **replants**
  (a new 1.0 app, the old app's own code carried in). The replant is not shipped yet. The app's own
  `pnpm kit:upgrade --to 1.0.0` refuses the crossing whatever the flags, and with no `--to` offers
  the newest 0.x release, which it may still take. Tell the person this plainly, and point them to
  §18 "Replant: how an existing copy crosses" of the kit's `docs/plans/hybrid-kit-1-0.md`. Do not
  try to port 1.0 by hand.
- **No `.rocketflare.lock.json`**: the app was not born from a 1.x release, and `kit:upgrade`
  refuses. Same answer as 0.x.
- **A dirty tree**: ask them to commit or stash first. The undo of an upgrade is git, so
  `kit:upgrade` refuses a dirty tree, even to plan.
- **`kit:verify` exits 1**: a sealed file differs and the app has not recorded why. Read its report
  with the person: undo the edit, or record it with `pnpm kit:own` (`docs/CONCEPTS.md` §13.3).
  `kit:upgrade` refuses until it is clean.
- **Plugins** have their own repositories and releases: each is a separate
  `pnpm plugin upgrade <id>` after this (step 6). The vendored reference plugin `example-feature`
  is scaffold and moves with the kit.

## 2. Plan

```
pnpm kit:upgrade $ARGUMENTS
```

With no `--to` it plans the newest release. It writes only under `.upgrade/` (git-ignored): the
kit's mirror, both releases' trees, the diffs, and the report, `.upgrade/<version>/report.md` (and
`report.json`, the same in a fixed shape). Exit 0 is a plan, 1 a refusal, 2 a usage error.

**A refusal** prints the reason and the ways out, and writes nothing to the app:

| Refusal | What to do |
| --- | --- |
| the git tree is not clean | commit or stash (`git stash -u`), run again |
| `.upgrade/` is not ignored by git | add it to `.gitignore`, commit, run again |
| `.rocketflare.lock.json` is missing, or the app is below 1.0.0 | not a 1.x app: step 1 |
| `ownership` or `overrides` is malformed | fix the record it names (`docs/CONCEPTS.md` §13.3); never guess |
| kit-tools is ejected | the app owns its upgrader. `pnpm kit:own kit-tools release --apply` gives it back if it is still the release's; otherwise upgrade by hand from the porting notes |
| a sealed package differs from its release | undo it, or record it with `pnpm kit:own` |
| `kit.repo` is not set; the target is not a release, or is older | fix `kit.repo`; pick a release from the list it prints |
| a release does not match its own `release.json`, or holds a path it may not write | stop and tell the person: the download is not what the release says it is |
| **the patch `patches/<package>.patch` does not apply** | the report names each hunk that matches nowhere. Three ways out; ask the person which: (1) `pnpm kit:own <package> release --apply` (the package is the release's again), upgrade, then make the edit again and `pnpm kit:own <package> patch --save --apply`; (2) `pnpm kit:own <package> eject --reason "…" --apply` (the package becomes the app's and the upgrade leaves it alone); (3) stay on this release. Never edit a `.patch` file by hand |
| the release removes a package the app owns a piece of | release or move the piece first, as the reason says |

**Read the plan's report with the person.** Say in a few lines: which release, how many files it
writes, and what is left for them. The sections that matter most:

- **Sealed packages replaced** and **Patches re-applied** (a hunk that moved is fine: the patch
  is saved again against the new release).
- **Scaffold files replaced / added / removed**: files the app never changed. Nothing to do.
- **Scaffold files the app changed (left alone)**, **the app's own since birth**, **the app
  deleted**, **Ejected packages** and **Copied-out files whose original changed**: each names a
  diff under `.upgrade/<version>/diffs/`. These are the person's decisions (step 4).
- **New files skipped**: they belong to an example or a feature the app removed, or to an example
  new in the release. Examples reach a fresh app only: never add one by hand unless asked.
- **Dependencies**, **Database**, **Export changes** (public names the release added, removed or
  changed: look for the removed and changed ones in the app's code), and **What a person must
  do**: each release's porting-note steps, in order.

If several releases are in range, ask whether to go all the way or one at a time. One at a time,
each committed, is easier to review.

## 3. Apply

```
pnpm kit:upgrade --to <version> --apply
```

It checks the tree is still clean, writes every file, then runs `pnpm install`, the generators,
`drizzle-kit generate` (a migration file when a table changed; it never connects to a database),
`kit:verify --save`, the test tiers and `pnpm gate`, stopping at the first failure. `--no-gate`
stops before the gate. It never commits.

**When a command fails**, the report's "Where it got to" names it, with a "To finish" line. Fix
the cause (usually the app's own code against a changed public name), then run what it says.
**To abandon the upgrade:** `git checkout -- . && git clean -fd && pnpm install`. Nothing outside
the tree but the ignored `.upgrade/` was written.

## 4. Carry over what the app wants

Open each diff the report names with the person. `porting.md` beside this file has the detail for
migrations, the wrangler tomls, `.dev.vars.example`, `package.json` and the unit lists: read it
before touching any of them.

- **A scaffold file the app changed**: the kit's change between the two releases, in the app's
  names. Carry over what applies, by hand. Never copy the kit's whole file over the app's.
- **A copied-out file whose original changed**: the same, into the app's copy.
- **An ejected package**: the kit's diff of the package. Port what the app wants; the package is
  the app's.
- **A file the app deleted**: usually nothing; say what the kit changed in case it matters.
- **A kit guidance file the app changed** (a `KIT.md`, a kit rule or skill, a kit document): left
  alone like any changed scaffold file. Better: move the app's own text into the app's file beside
  it (`CLAUDE.md`, `.claude/rules/app/`, `docs/app/`) and restore the kit's file from the release
  tree, `.upgrade/<version>/tree/`, so the next upgrade replaces it.
- **`package.json`, the wrangler tomls, `.dev.vars.example`**: scaffold too. A new binding goes in
  both tomls with its `<PLACEHOLDER>`, never a resource id (`pnpm provision cloudflare <env>`
  fills it). A dependency the report lists goes into the `package.json` it names.
- **The unit lists** (`src/kit.ts`, `src/app.ts` and its twins, the plugin barrels): never written
  by the upgrade. If a porting note adds a kit unit, add the line by hand.

Then the porting notes' steps ("What a person must do"), top to bottom: each step is
self-contained.

**Database.** Read the generated `apps/web/migrations/*_kit-<version>.sql` with the person, then:

```
pnpm db:generate --check     # a scratch database: the journal applies cleanly
pnpm db:migrate              # role, migrations, the kit's SQL supplements, grants
```

Never edit a migration the upgrade did not write, and never touch `apps/web/migrations/meta/`.

## 5. The gate and the commit

If `--no-gate` was used, or anything changed in step 4: `pnpm gate`. A failing
`roles-table.test.ts` means the release changed a default cell the app's matrix inherits: run
`pnpm web roles:table`, read the diff of `docs/roles-table.md` with the person (`docs/ROLES.md`),
and commit it with the upgrade.

Commit once per release: `Upgrade Rocketflare to <version>`. The upgrade already wrote
`.rocketflare.json` (`kit`, `history`) and `.rocketflare.lock.json`: commit them with the rest.

## 6. Then each plugin, separately

A plugin is not part of this upgrade. Once the kit's release is committed and green, hand off to
`/rf-plugin`, once per installed plugin:

```
pnpm plugin upgrade <id>             # the plan
pnpm plugin upgrade <id> --apply
```

The vendored `example-feature` answers "upgrade it with `pnpm kit:upgrade`" and does nothing.
Finish with `pnpm plugin check`, and read its `warn:` lines, not only its exit code.

## 7. Hand back

End the turn with `AskUserQuestion`: **run it** (`pnpm dev`), **upgrade the plugins** (step 6),
**the next release** if more are in range, **review the diff** together, or **stop**.

## Rules

- **Never carry a diff over without the person.** A changed scaffold file is theirs; the diff is a
  suggestion.
- **Never edit a sealed package, `release.json`, the lock or a `.patch` file by hand.** Use
  `pnpm kit:own`; the guard refuses the rest.
- **Never edit `kit` or `history` in `.rocketflare.json`.** The upgrade writes them.
- **Never copy a kit migration.** `drizzle-kit generate` wrote the app's.
- **Never write a resource id into a wrangler toml.**
- **Never add an example's files the report skipped**, unless the person asks for that example.
- **Never squash several releases into one commit.**
- `rm -rf .upgrade` is always safe: it is a cache.
