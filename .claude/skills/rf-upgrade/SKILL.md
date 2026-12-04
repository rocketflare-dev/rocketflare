---
name: rf-upgrade
description: Port later Rocketflare kit releases into this app — on 1.x, plans and applies a release (sealed packages replaced, patches re-applied, untouched scaffold replaced) and walks the report; on 0.x, translates the kit's diff into your names, skips parts you deleted, and walks the manual decisions. Use when someone asks to upgrade Rocketflare, pull in kit improvements, or check what is new in the kit.
argument-hint: "[--to <version>]"
---

# /rf-upgrade — bring the kit's later work into this app

This app was copied from the kit and detached, so there is no upstream to merge. What there is:
`.rocketflare.json` (where the copy came from, and which replaceable surfaces it still has) and
the kit's release notes (what each release did and how to port it). `pnpm kit:upgrade` turns those
into a translated, filtered patch. You apply it, resolve the rejects, and make the calls it
deliberately refuses to make.

**Where the notes are:** `.upgrade/work/<version>/notes/X.Y.Z.md` (and embedded in that dir's
`plan.md`) — the path the report's `Release notes` lines print. **Not** this app's
`docs/upgrades/`: a note newer than the copy is not there until `--apply` writes it, so reading it
from there before the apply fails with "file does not exist".

**The rule that matters most:** a surface this app deleted is never recreated. The script drops
those files before you see them. If you find yourself typing out a file the plan called
`skipped-surface-absent`, stop — you are about to break someone's app.

**Often you arrive here from the update check.** In a copy, a `SessionStart` hook
(`packages/kit-tools/bin/update-check.mjs`) tells Claude once per session when `kit.repo` has a newer release
than `kit.version`, with each release's one-line summary. That message is a pointer, not a plan: start at
step 1 as usual. Silence it with `ROCKETFLARE_UPDATE_CHECK=0`; force a re-check by deleting
`.claude/kit-update-check.json` (it caches the answer for a day).

## 1. Check the ground

```
git status --short && node -e "const m=require('./.rocketflare.json');console.log(m.kit.name,m.kit.version,m.kit.commit??'(no commit)')"
pnpm plugin list
```

Expect a clean tree, a kit name, version and commit, and either `No plugins installed.` or one line
per installed plugin. **Say which plugins are installed before you plan** — a plugin has its own
repository and its own release chain, the kit diff never touches a byte one owns, and each is a
separate `pnpm plugin upgrade` AFTER this (step 6) — except a **vendored** one (`example-feature`,
`source.repo` the kit's own with no subdirectory), whose files this upgrade ports like core. A dirty
tree is fine for the plan (step 2); before `--apply` ask them to commit or stash — the upgrade
should be one reviewable diff, and `--apply` refuses a dirty tree. **No `.rocketflare.json`:** this copy predates the
upgrade path. Find the commit it started from and stamp it, then continue:

```
git log --format=%B -1 $(git rev-list --max-parents=0 HEAD)   # look for a `Kit commit:` trailer
pnpm kit:upgrade --adopt <commit-or-tag>
```

No trailer either? Ask which kit version they copied and use that tag. Do not guess.

**A copy below 0.44.0 goes to 0.44.1 first.** Before 0.44.0 the copy's own upgrader plans every
jump, with no 3-way merge, an older name map and the vendored plugin skipped, and nothing from the
target release can change that. If `kit.version` is older than 0.44.0 (or
`grep -c UPGRADE_ROOT_ENV scripts/upgrade.mjs` prints 0), run
`pnpm kit:upgrade --to 0.44.1 --apply`, finish and commit that release as usual, and only then
plan the later ones. From 0.44.1 on, the target's upgrader takes over, and the next jump repairs
what the old one left (the vendored plugin, the kit's website links). Check this BEFORE the first
plan: an old upgrader plans the far jump without complaint, and the stop is otherwise only in a
later release's note. In the 0.44.1 hop, look for the kit's own URLs rewritten into the app's
domain in live code as well as docs — `PLUGIN_CATALOGUE_URL` in `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` is
the usual one — and put them back (`rocketflare.dev/...`); the next hop repairs any you miss. A
current upgrader refuses a jump across the stop with `error: a copy on X goes to 0.44.1 first`.

**A copy on 0.x never upgrades to 1.0.0 or later: it replants** (`/rf-replant`; until that skill
ships, §18 "Replant: how an existing copy crosses" of the kit's `docs/plans/hybrid-kit-1-0.md`).
`kit:upgrade` refuses the crossing (`error: X is reached by replanting`), `--force` included,
and with no `--to` it plans the newest 0.x release instead. Do not try to port 1.0 note by note;
take the 0.x fixes, and tell the person a replant is a separate piece of work they start.

**A copy on 1.0 or later** (`kit.version` 1.x, a `.rocketflare.lock.json` at the root): follow
"On 1.x" below and skip steps 2–5, which describe the 0.x upgrader. Steps 6 and 7 apply to both.

## On 1.x: plan, apply, read the report

The 1.x upgrader never merges. It replaces each sealed package with the release's, re-applies
the app's patches, replaces a scaffold file only when the app has not changed it since birth (or
the last upgrade), and leaves everything else alone with the kit's diff for you to read.

```
pnpm kit:upgrade [--to X.Y.Z]                  # the plan: writes only .upgrade/
```

Read `.upgrade/<version>/report.md` with the person: one section per class, each naming files.
A refusal exits 1, says why and names the ways out; nothing in the app was written. The common
ones: a dirty tree (commit first), `kit:verify` not clean (record the difference with
`pnpm kit:own`, or undo it), and **a patch that does not apply** to the new release: the report
names the patch and its hunks. Do not edit `patches/*.patch` by hand: release the package
(`pnpm kit:own <package> release --apply`), upgrade, then re-make the change and
`pnpm kit:own <package> patch --save --apply`; or eject it. Ask the person which.

```
pnpm kit:upgrade --to X.Y.Z --apply            # writes, then install, generators, migration, verify, gate
```

Then, from the report:

1. **Scaffold files the app changed**, **the app deleted**, **the app's own since birth**,
   **copied-out files whose original changed**, **ejected packages**: each has a diff under
   `.upgrade/<version>/diffs/`. Read each with the person and carry over what applies, by hand.
   Never copy the kit's whole file over the app's.
2. **What a person must do**: each porting note's steps, in order.
3. **Database**: read the generated `apps/web/migrations/*_kit-<version>.sql`, then
   `pnpm db:generate --check` and `pnpm db:migrate`. Never edit a migration the kit did not write.
4. **Where it got to**: when a command failed, fix the cause and run the "To finish" line. To
   abandon it: `git checkout -- . && git clean -fd && pnpm install`.
5. Commit the upgrade as one commit, `Upgrade Rocketflare to X.Y.Z`. The upgrader never commits.

`.upgrade/` is a cache; `rm -rf .upgrade` is safe between runs. Release tags are not signed: the
report names the release's commit, which the person can compare with the published one.

## 2. Plan

```
pnpm kit:upgrade $ARGUMENTS
```

Expect six `✔ n/6` lines and a report. A line `upgrader <version>'s, not this copy's` after
`1/6` is normal: the target release's own upgrader (extracted into `.upgrade/tool/`) is planning
the jump, so every upgrader fix up to that release applies, and it carries on from `2/6`.
`note: …predates the hand-over` means the target's upgrader is older than the hand-over (before
0.44.0): this copy's plans it, and an upgrader bug fixed in between can still show in the plan.
Read `.upgrade/work/<version>/plan.md` — it embeds every
release note in range, and each is also at the `.upgrade/work/<version>/notes/X.Y.Z.md` path the
report prints. Then tell them, in
three or four lines: which versions they are crossing, what each release note says it did, how many
files apply cleanly, and what has been skipped **and why**. A large `skipped-locally-deleted` or
`skipped-surface-absent` count is the normal, healthy case for an app that followed
`docs/ADAPTING.md` §2 — say so rather than reporting it as a problem.

Two plugin things can appear here — one a class, one an annotation — and neither is a problem to
route around:

- **`skipped-plugin-owned`** (a class) — files an installed plugin owns. The script drops them because the
  plugin's own repository is what moves them, so the count is health, exactly like the other skips.
  The report names the plugins and says to run `pnpm plugin upgrade <id>` after this. A vendored
  plugin is never in this class: its files are `modified` / `added` like core.
- **`touches-plugin-registry`** (an annotation on an otherwise ordinary `modified` file, listed as
  `<path> — <plugin ids>`) — the kit changed a file an installed plugin also writes a line into. The six barrels are shared, so the kit CAN move ground under a plugin. **Apply the kit
  change, then check the plugin's line survived it** (`pnpm plugin check` is the fastest proof).
- **`local-edit`** (an annotation, listed as `<path> — <kind>: <reason>`) — the kit changed a file
  this copy recorded a reason for in `.rocketflare.json` `localEdits` (the 0.x line's record; the
  guard asks for one when a session changes kit core). **Show the user that reason beside the hunk** before deciding it:
  it is why their line differs, and usually decides whether theirs or the kit's wins. For a
  `kind: "fix"` entry, check whether this release carries the same fix (the note, the kit's
  hunk): if it does, take the kit side and **delete the entry**; if it does not, keep both.

Agent guidance has one owner per file (`docs/CONCEPTS.md` §13), and two classes say so:

- **`replaced`** — a kit-owned guidance file (`KIT.md`, `.claude/rules/kit/`, an `rf-*` skill, a
  kit document such as `docs/CONCEPTS.md`): written whole from the target release, never patched,
  so it never rejects. Any text this copy had written into it is moved first — to the `CLAUDE.md`
  beside a `KIT.md`, `.claude/rules/app/<name>.md`, or `docs/app/<name>` — and the report says so
  (`moved N block(s) … from X to Y`). Text that resembles a kit line but differs lands there inside
  an HTML comment: read it with the user, keep what is still true as the app's own sentence above
  it, and delete the comment.
- **`guidance-split`** — the release that splits guidance: a `CLAUDE.md` becomes the app's file
  (`@KIT.md` plus this copy's own text), and a rule at its old path moves to `.claude/rules/kit/`,
  its own text to `.claude/rules/app/`. Everything written is under `.upgrade/work/<version>/guidance/`
  and the copy's files as they were under `guidance-was/`, to compare before committing.

An app-owned guidance file (`CLAUDE.md`, `.claude/rules/app/`, `docs/app/`) is
`skipped-app-owned`: the kit never changes it, even when its stub changed.

Four more things can appear, and each is the upgrader doing its job:

- **a vendored-plugin file with `base: <version>`** in `plan.json` (reason "still the kit's
  <version>") — an older upgrader skipped it, so it is ported from the release it really is to the
  target, and a plugin file the kit added or deleted since is planned the same way;
- **`repaired <path> — <domain>/<page> → rocketflare.dev/<page>`** after `--apply` — a link to the
  kit's website (plugin catalogue, installer, security page) that an older name map rewrote into
  this app's domain, put back;
- **`formatted`** after `--apply` — the copy's Biome over what the run wrote, because the app's
  names change line lengths and import order;
- **a look file as `manual`** (`theme-tokens.css`, `theme.css`, `index.html`, `main.tsx`, and
  `index.css` on the release that split the stylesheet, reason
  "this app has its own look") — the copy's look differs from the kit's, so nothing restyles it hunk
  by hunk. Its `merged/` copy already keeps the tokens, `[data-theme]` blocks, `theme-color` and
  font imports as the app has them and takes only the non-look hunks; the `own-look` lines in the
  report name the tokens the release added, derived from the app's palette into the merged
  copies (or, failing contrast, left out — then `pnpm design:docs --add-missing-tokens` after
  fixing the app's own pair). Check the merged copy still has the app's palette before taking it;
  the kit's look is adopted only by `pnpm design:docs --adopt-default-look`, and only if the user asks.

A `WARNING: this copy's scripts/upgrade.mjs still predates the hand-over` after `--apply` means
its patch did not land: take the kit's file as the warning says before committing, or every later
upgrade plans without the hand-over.

And one hard stop: **exit 6 — an installed plugin does not support the target kit version.** Its
`requires.kit` range excludes it, and nothing is written. (A **vendored** plugin — `source.repo` is
this kit's own repository — is exempt: the same release cut both, so its range describes the kit it
shipped inside rather than a compatibility claim.) Do not reach for `--force` first. Put the
three honest answers to the user and let them choose:

1. **stay** on this kit version until the plugin ships a release that supports the next one;
2. **`pnpm plugin remove <id>`** first — it takes that plugin's tables with it, so `--archive` is
   the conversation to have before, not after;
3. **`pnpm kit:upgrade --force`** with eyes open — the plugin is then running against a kit its
   author never tested it on, and whatever breaks is yours to fix.

If more than one release is in range, ask whether to go all the way or stop at one. Going one
release at a time, committing each, is easier to review and easier to abandon.

## 3. Apply, one release at a time

```
pnpm kit:upgrade --to <version> --apply
```

Exit 0 means everything landed, **staged**: `--apply` `git add`s every file it wrote, so `git diff --cached` is the upgrade and the gate's `git ls-files` scanners
see the new files. Add `--apply-deletes` only when the user agrees to drop the files the kit
deleted (listed in the plan) — it `git rm`s them; without it they stay and the report says so.
A file whose patch no longer applies is merged 3-way first (the old and new kit versions into
the copy's file); a clean merge is applied and staged, and the report lists it as `merged`. Most
rejects were only import order a formatter moved, and never reach you now.
`--apply` never records the new version in `.rocketflare.json`, exit 0 or not: the manual files
and the notes' steps below come first, and **`pnpm kit:upgrade --to <version> --continue`** is
always the last step of a release.
**Exit 4 means some hunks rejected or conflicted** — that is work remaining, not
a failure. For each
`*.rej` beside a file: read the reject, read the file, apply the intent by hand, delete the `.rej`.
With `--3way` a conflicting file gets `<<<<<<<` / `>>>>>>>` blocks in place instead of a `.rej`:
resolve each block. For a `manual` file (`package.json`, the tomls, `.dev.vars.example`) the
plan's `merged/<path>` is a 3-way merge to start from — read it, never copy it over blind.
A reject means the adopter's copy has diverged there; their version usually wins on anything they
changed on purpose. When the last one is gone and the manual rows and decisions are done,
**`pnpm kit:upgrade --to <version> --continue`** records the version, commit and history (it
refuses while a `*.rej` or a conflict marker remains, and refuses a plan that no longer starts
from what `.rocketflare.json` records — except a stamp an older upgrader's apply already wrote for
this same plan, which it finishes instead). A file with
rejects is left unstaged: `git add` each one you resolve. Never re-run
`--apply` to finish: the tree is dirty, and the patch no longer applies to files it already patched.

**Work each release note's `## How to apply`** (read it from `.upgrade/work/<version>/notes/`)
**as a numbered list of self-contained steps**, top
to bottom — a step never depends on a sentence elsewhere in the note, so do exactly what it says
and do not go hunting for a referent. `## Conflicts to expect` is `path → what changed → what to
do`, and `## Verify` is what you run at the end.

**Crossing 0.45.0 with a look of their own** (its note's step 25: keep your token values, add the
new token names). Do not write the ~17 tokens per theme by hand. Once the release that carries
`--add-missing-tokens` is applied, run `pnpm design:docs --add-missing-tokens --kit-ref <version>`
(the release just applied: before `--continue`, `.rocketflare.json` still records the old one): it writes every
token of the look their blocks lack, derived from their palette and held to the contrast floors,
changes none they have, and prints an `added …` line per token — show them those lines. Before
that release is applied, their own `packages/kit-tools/bin/design-docs.mjs` is the older one; run the kit's
script on the copy instead, from a checkout of the kit at that release (the upgrade's mirror gives
one: `git clone -q --branch <version> .upgrade/kit.git <tmp>/kit`), then
`node <tmp>/kit/packages/kit-tools/bin/design-docs.mjs --root . --from <tmp>/kit --add-missing-tokens`. Never
run it without `--root`: it would work on the kit checkout, and refuses to. Exit 1 means a
pair failing against a token of theirs already (`pnpm design:docs --contrast` lists them): ask
before you change one. If they took the default look instead (`--adopt-default-look`), act on
each `warning: … does not load` line it prints: add the `main.tsx` import and run the
`pnpm --filter ./apps/web add …` it names, or the app renders in the fallback face.

Then the manual rows the report lists. `porting.md` beside this file has the per-area detail:
migrations, the wrangler tomls, `.dev.vars.example`, `package.json`, registries. **Read it before
touching any of them** — each has a way to get it wrong that is silent.

**A `Manual decision — <id>` block** is a release's app-side step: the copy's own code must answer
something the kit now requires. Walk it after the apply, before the gate:

```
pnpm kit:upgrade --decide tool-egress        # writes .upgrade/decisions/tool-egress.json
```

For `tool-egress`, ask the person ONE plain question per tool, with the proposal and the line it
rests on beside it: *"Can this tool send your data outside your organisation (to another
service, email, webhook, or the internet)?"* A proposal is a reading of the handler, not an
answer: "no proposal" means the read could not tell (a queue, a package it cannot see into), so
ask without suggesting one, and never fill in `false` to get past it. Set each `answer` in the
JSON to what they said, show them the whole list once, and on their one confirmation run
`pnpm kit:upgrade --decide tool-egress --apply` — it writes `egress:` into every tool and formats
the files. (On a terminal, the person can run `--decide tool-egress` themselves: it asks the same
questions and confirms once.)

The decision asks only about app-owned code. A plugin with a repository of its own is listed
apart ("Also without an `egress` answer, in plugins with a repository of their own"), because the
gate fails on its tools too: upgrade it (`pnpm plugin upgrade <id>`) to a release that answers
them. If the plugin is the person's own and no release answers them yet, ask whether to answer
here, then run `--decide tool-egress --plugin <id>` and remind them to carry the answers into the
plugin's repository. A plan (no `--apply`) leaves out tools in files the patch changes; only the
read after `--apply` is the list to answer.

The decision reads handler tools only. Since `egress` became a required field of the `Tool` type
itself, a TERMINAL tool (no handler) written as a plain `Tool` object, and any `Tool` literal in
the copy's tests, fails `pnpm typecheck` instead: add `egress: false` to a terminal tool (nothing
runs, so nothing can leave), and answer a test fixture from what its fake handler pretends to do.

## 4. Migrations, if the report named any

Never copy the kit's SQL. The schema change is already in the patch:

```
pnpm db:generate          # writes YOUR migration, at YOUR index
pnpm db:migrate
```

Then diff your generated file against `.upgrade/work/<version>/reference/apps/web/migrations/` and
hand-port anything drizzle cannot derive from schema: data backfills, `CREATE EXTENSION`, triggers,
`ALTER … USING`. The reason is in `porting.md` and it is the sharpest trap here.

## 5. The gate

```
pnpm install && pnpm gate
```

Expect exit 0. A failing `tests/config/roles-table.test.ts` means the release changed a default
cell your matrix inherits: run `pnpm web roles:table`, read the diff of `docs/roles-table.md` (a
subject the kit added reaches every role, a narrowed or added one too: replace the cell in
`apps/web/src/kit.ts` if it should not, `docs/ROLES.md`), and commit it with the upgrade. Then
commit — one commit per kit release, message `Upgrade to kit <version>`, so the
next upgrade can be read against it.

## 6. Then upgrade each plugin — separately, and after the kit

A plugin is not part of this diff and never was. Once the kit's release is committed and green,
hand off to **`/rf-plugin`** (or do it directly) once per installed plugin:

```
pnpm plugin upgrade <id>            # the plan — read it, as with the kit
pnpm plugin upgrade <id> --apply
```

Three things carry over from this skill unchanged: **exit 4 means rejects remain**, and the script
deliberately withholds the new version stamp until they are resolved — then
`pnpm plugin upgrade <id> --to <version> --continue` finishes it; **a migration is never
copied** — `pnpm db:generate --name plugin-<id>-<version>` writes yours; and **a vendored plugin**
(one whose `source.repo` is the kit's own repository) answers *"upgrade it with `pnpm kit:upgrade`"*
and does nothing, because the kit release you just applied is what moved it. Two things that are
new: the plugin's `requires` is **refreshed** from the manifest at the version being installed
rather than frozen at first install (and checked BEFORE the patch applies), and the `coreEdits`
lines an older release wrote into kit files are **reverted** (a release declaring any is refused:
its dev wiring is the manifest's `dev` block, which the kit reads).

Finish with `pnpm plugin check`, and **read its `warn:` lines rather than only its exit code**. A
plugin that declares no `requires.pluginApi` — which is every plugin released before that field
existed — is warned rather than failed on the newer rules, so a clean exit on one of those says
less than it looks. `requires.pluginApi` is the version of the plugin CONTRACT
(`docs/plugin-api.md`), a whole number, and is a different question from `requires.kit`: a kit
release may move the kit without moving the surface a plugin compiles against, which is exactly why
the two are not one field. If a kit upgrade raised `PLUGIN_API.current`, the plugins that declare
the old number still install — only a rise in `minSupported` stops them, and the release note says
so when that happens.

## 7. Hand back

End the turn with `AskUserQuestion`, not a paragraph — the same as `/rf-adapt` does. The choices
after an upgrade are: **run it** (`pnpm dev`), **upgrade the plugins** (step 6, via `/rf-plugin`),
**do the next release** if more are in range, **review the diff** together, or **stop**.

## Rules

- **Never recreate a file under an absent surface.** Not by hand, not "for completeness", not
  because a test references it.
- **Never copy a kit migration**, and never touch `apps/web/migrations/meta/`.
- **Never write a resource id into a wrangler toml.** A new binding goes in with its
  `<PLACEHOLDER>`; `pnpm provision cloudflare <env>` fills it.
- **Never apply the kit's deletions** without asking — the adopter may have built on that file.
- **Never hand-write a file a plugin owns**, and never resolve a `touches-plugin-registry` row by
  deleting the plugin's barrel line. `pnpm plugin` owns those six files.
- **Never `--force` past exit 6 without the user saying so**, in those words. It runs a plugin
  against a kit version its author never tested it on.
- **Never squash the releases into one commit.** The per-release commit is what makes the next
  upgrade legible.
- **Never edit `kit` or `history` in `.rocketflare.json` by hand.** The script writes them, last —
  on `--continue`, once the rejects are resolved — and they are what the next
  upgrade starts from (a version is changed by hand only through `--adopt`). The rest of the file
  is this app's own configuration, which `kit:upgrade` never ports, so edit it by hand exactly when
  a porting note's step says to: `surfaces` (a new surface, or new paths on one), `manual`,
  `neverPort`, `kitOnlyScripts`, `guard`, `defaultPlugins`. And, on the 0.x line, `localEdits`: drop
  a `fix` entry the release made redundant, and update the reason of any entry whose hunk you
  re-decided (from 1.0 `ownership` replaces it, written only by `pnpm kit:own`). Keep it
  valid JSON (`pnpm lint:fix` formats it) and stage it with the upgrade.
- `rm -rf .upgrade` is always safe — it is a cache.
