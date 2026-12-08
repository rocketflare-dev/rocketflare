# Rocketflare 1.0, Phase B4: `/rf-replant`, the crossing of a 0.x app to 1.0

The design for B4 of `hybrid-kit-1-0.md` (§18 "Phase B", "Replant: how an existing copy
crosses"). A 0.x copy cannot upgrade to 1.0: `kit:upgrade --to 1.0.0` refuses and points at a
replant guide (`scripts/upgrade.mjs` over `scripts/lib/replant.mjs`). The replant builds a fresh
1.0 tree on a new branch of the copy's own repository and carries the app's own work across.
This document settles how. Written 2026-12-04 from `kit/1.0-phase-b` at `f2dc2809`
(worktree branch `kit/b4-design`). Nothing in the kit or in any copy was changed to write it.

**The evidence.** Nine real copies on the maintainer's machine, read-only. They are called A to I
here, in a fixed order of this document's own (the B2 design also used A to I; the two orders are
not promised to agree). No copy, owner, business concept, domain, table or person is named. Counts
of 100 or more are rounded to the nearest 10 and tracked-file totals to the nearest 50; counts from
20 to 99 to the nearest 5; smaller counts are exact. Each copy's checked-out branch is an unmerged
upgrade of its `main` to kit 0.51.4; its `main` is on an older pin (0.1x to 0.3x). The inventory is
taken on the 0.51.4 branches unless a row says "main".

**Words** (as in the B2 design): *sealed package*, *scaffold*, *copy-out*, *patch*, *eject*. New
here:
- *Workbench*: a kit checkout at the 1.0.0 tag, from which the replant's scripts run.
- *Replant branch*: `replant/1.0.0` in the copy's repository, in its own git worktree.
- *Item*: one unit of replant work (an edited kit file, an own file with an unresolved import, a
  guidance block, a plugin), with an id, a state and, once done, a commit.
- *Pin*: the kit release (`.rocketflare.json` `kit.commit`, else `kit.version`) a copy was last
  upgraded to.

**Method.** One throwaway classifier and four throwaway analysis scripts under `/tmp/b4-scratch`,
deleted after the counts were taken. Their rules are in Part 1 in full. Every count below names the
script that produced it. Read-only on the copies: `git ls-tree`, `git cat-file --batch`,
`git show`, `git rev-list`, `git log` only.

---

## Part 0. Decisions for the owner

**Settled on 2026-12-04:** the owner agreed the recommendation in every row (R1 to R15; for R14 the seams to build for 1.0.0 are nav badges, user-menu items, response headers, the knowledge document filter and the richer side nav model). Read each
Recommendation cell as the decision.

Each decision can be answered in one line. All are measured unless marked *judged*.

| # | Decision | Options | What was measured | Recommendation |
|---|---|---|---|---|
| **R1** | From which pin can a copy replant? | (a) any 0.x pin directly; (b) only 0.52.x; (c) any pin whose migrations equal 0.52.3's, which is 0.51.0 and later | The classifier ran at every copy's old `main` pin (0.1x–0.3x) as well as at 0.51.4: it works at any pin, since it needs only the kit's tree at the pin. But from the old pins, edited kit files with no 1.0 home rose from 0–8 to 1–18 per copy, and own-code imports of modules that no longer exist rose about threefold (copy C: 60 → 200; D: 40 → 120; A: 17 → 59). 0.51.0's migrations are byte-for-byte 0.52.3's (46 files); 0.36.1 has 27, 0.15.0 has 17, and four of the missing kit migrations carry data backfills (`UPDATE … FROM`) that `db:generate` cannot reproduce. All nine copies already have a 0.51.4 branch. | **(c) 0.51.0 or later, directly.** No hop to 0.52.x. Below 0.51.0 the replant refuses and names the old upgrader's hop. A copy with an open 0.51.x upgrade branch merges it first. |
| **R2** | Where does the replant tooling live? | (a) the kit repository, run from a workbench against the copy's path; (b) fetched into the copy's `.upgrade/` with the release; (c) a skill installed into the copy first | A 0.52 copy's upgrader extracts only `scripts/upgrade.mjs` and `scripts/lib/*` of the target, and translates them into the copy's names (`replant.mjs`'s header), which would corrupt the kit names a replant must read. The inventory needs the kit's history (the tree at the pin, every release's guidance, the rename map to 1.0) and kit-only data (`kit-layout.mjs`, `test-homes.json`, the codemod, the ledgers): an app born from 1.0 never carries them. | **(a).** Scripts in the kit repository (`scripts/replant/`, kitOnly); the deterministic phases run from the workbench. The agent loop runs in a Claude session opened in the replant worktree, under the app's own 1.0 guard, with the `rf-replant` skill placed there uncommitted for the duration (Part 7.2). |
| **R3** | What the refusal in a 0.x copy prints | (a) the current "not shipped" pointer; (b) the exact commands, with the kit repository read at run time from the copy's provenance file | `replant.mjs` must carry no kit name (the copy translates it); `.rocketflare.json` `kit.repo` is never translated, and `readProvenance` already finds the file by shape. Copies from 0.44.0 on hand every `--to 1.0.0` to the target's refuser, so a new text reaches them. | **(b).** Text in Part 8.2. Changing `REPLANT_GUIDE` in both places is the whole change. |
| **R4** | Edited scaffold files: how are they re-applied? | (a) presented as a diff for the agent; (b) three-way merge written in place; (c) three-way merge written as a proposal, applied per item after a test | Of the 18–165 edited code files per copy, 10–40 have a kit side that did not change between the pin and 1.0, or changed by at most 10 lines (mostly import paths) (`drift.mjs`). The rest changed by up to hundreds of lines (Phase A thinned routes and split modules). | **(c).** The 1.x upgrader has no merge because it runs over many apps with nobody reading each file; the replant is a supervised one-off, one item at a time, each followed by a test. An unchanged kit side means the copy's file is taken whole (no merge). A clean merge is a proposal the agent checks; a conflicting one is re-applied by hand from the old diff. |
| **R5** | Edits to sealed package code | The ladder: obsolete → seam → move the app's own symbols out → copy-out → patch → eject | 2–80 sealed code edits per copy; two in every copy are rename artefacts with a 1.0 seam (runtime names). Own code imports 15–110 distinct names per copy that 1.0 does not make public: many are the app's own symbols added inside kit modules, the rest kit internals (`names.mjs`). | **The ladder, in that order, one item at a time** (Part 3.3). A patch is made by the agent against 1.0's bytes with the old diff in hand; it is mechanical only when the kit side changed in imports alone. `kit:own … eject` only by the owner's say. |
| **R6** | The RLS role (open question 14) | (a) the role phase renames `<snake>_app` to `rocketflare_app` when only the old one exists; (b) a one-off SQL step run by hand; (c) the role name becomes app configuration | All nine copies run `TENANT_SCOPE_MODE=off` in both environments, so nothing connects as the role. Their migrations name `<snake>_app` in 50–165 policy statements each. The name is a constant in kit-core (`APP_ROLE`) read at import time by every tenant table's policy and by kit-tools' role and generate steps. | **(a)**, triggered only by a new `.rocketflare.json` key `replanted.legacyRole`, never dropping a role, doing nothing when both exist. A rename keeps the role's OID, so policies and grants follow it, and it is undone by the reverse rename. Full design in Part 4.3. |
| **R7** | The copy's seed salt and test-database stamp | (a) accept the kit's fixed spellings; (b) make them app configuration | They affect only a developer's demo data and the copy's local test databases. | **(a).** The replant prunes the old test databases with the old tooling before it starts, and tells the person their dev database's demo rows will be seeded again (or reset it). |
| **R8** | Destructive statements in the replant's generated migration | (a) refuse until each is explained; (b) warn | One copy added a column to a sealed kit table; a generated migration from 1.0's schema would drop it and its data. | **(a).** The replant parses the generated SQL; any `DROP TABLE`, `DROP COLUMN`, type change or dropped constraint stops the run with the decision for each (carry the definition as the app's own or a patch, or confirm the removal). |
| **R9** | Plugins with no 1.0 major (app-owned, from another private repository, or a kit plugin not yet moved) | (a) block the replant; (b) carry the old three-tree plugin as an app-owned, unsealed plugin | 1.0.0 keeps the 82 deprecated stubs (B2 Part 7) that let a 0.52-shaped plugin build; `example-feature` still lives in the old shape on this branch. Plugin files per copy: 0 to about 1,140, mostly app-owned. | **(b), if B3 confirms the old shape keeps loading through 1.x** (Part 5.2); otherwise (a) for that copy. Kit plugins move to their new majors with `plugin add`; the copy's edits to them are items. |
| **R10** | Where the copy's own code goes when its kit folder became a package's | (a) one app domain `<slug>` for registrations, files kept at their old sub-path; (b) split into domains now; (c) no domain: keep everything where it was | No copy has a domain (all predate them or never adopted them). Own code files in folders the 1.0 move emptied: about 65 (A), 220 (C), 145 (D), 3 (H), 1 (I), none elsewhere (`extra.mjs`). | **(a).** Own files keep their sub-path, moved under `apps/web/src/<slug>/` only where their folder became a package's; whatever the copy registered by editing a kit registry (jobs, crons, tools, prompts, event handlers) moves into one domain `<slug>`. Own tables stay in the app's schema barrel (a domain's table prefix would mean renaming tables), and own agents stay in the scaffold `registry.ts` (their keys must not gain a domain prefix). Splitting into domains is after the replant, by choice. |
| **R11** | Kit tests the copy changed | (a) keep all as app tests; (b) by home: with the patch when the package is patched, kept when app-homed, else dropped and reported | 1–85 per copy; of those homed in a package (about 60 in C and D), most import package internals that an app test cannot reach (`test-homes.json`). | **(b).** |
| **R12** | Pilot | (a) the lightest copy alone; (b) the lightest, then the lightest with plugins and own code | E and G carry no own code and no plugin beyond `example-feature`; B adds an app-owned plugin, a kit plugin, own code in kit folders and the other database driver. | **(b): E, then B.** E proves the mechanics, the database step and staging without waiting for B3; B proves plugins and the import rewriter. Part 9. |
| **R13** | How the replant branch replaces `main` | (a) merge `main` into the branch; (b) re-inventory `main`'s new commits as items, then `git merge -s ours main` and fast-forward `main` | A whole-tree replacement conflicts with any later commit on `main`; copies C and I have hundreds of commits and work in flight. | **(b).** Nothing is pushed without the owner's go-ahead; the branch replaces `main` only after a staging deploy has been checked. |
| **R14** | Missing seams found by the inventory (Part 9.3) | Fix before 1.0.0, or after | Twelve candidates, from one to five copies each. | **The owner picks.** Three are cheap and touch the public API that 1.0.0 freezes: nav badges and user-menu items from units, response headers from config, and a source filter on knowledge search. |
| **R15** | `.rocketflare.json` gains `replanted` | (a) yes, fixed in 1.0.0; (b) no record | R6 needs a trigger that an app born from 1.0 never has; the report needs a record of the crossing. | **(a)** `{ "from": "0.51.4", "at": "<date>", "legacyRole": "<snake>_app" }`. Add it to B2 Part 6 item 3 before 1.0.0. |

---

## Part 1. The inventory, measured

### 1.1 The classifier and its rules

`classify.mjs <copy> <ref> <label>` (throwaway, deleted). For one copy at one ref:

1. **Inputs.** The copy's `.rocketflare.json` at `ref` gives the pin and the app's names. The
   kit's `scripts/lib/` at the pin is extracted from the kit repository (`git archive`), and its
   `rename-lib.mjs` (present in every release from 0.15.0) gives `deriveNames(slug, display,
   {domain})`, `applyReplacements` and `isExcluded`. The kit's tree at the pin, its `kitOnly`
   globs, and the copy's tree at `ref` are read with `git ls-tree -r`. Blobs come through one
   `git cat-file --batch` per side.
2. **Plugins first.** A file matched by the `paths` globs of a `kind: "plugin"` surface belongs to
   that plugin, and is compared with the plugin's upstream (step 8), not with the kit. The kit's own
   `example-feature` is compared with the kit.
3. **Own.** A copy file with no kit file at the same path at the pin, or whose kit path is
   `kitOnly`, is the copy's own.
4. **Identical, four tests in order** (the logic of 0.52.3's `upgrade-drift.mjs`, plus one):
   - *translated*: the kit's bytes through `applyReplacements` (skipped when `isExcluded`) equal
     the copy's;
   - *formatted*: both sides through the same Biome (the workbench's, `check --write
     --stdin-file-path`, the 1.0 `biome.json` with its linter off) are equal. One formatter for
     both sides, so the copy's own Biome version does not matter;
   - *whitespace*: equal after removing all whitespace, `;` and `,`, and folding `"` to `'`;
   - binary files: byte equality.
5. **Edited.** Anything else at a kit path. The formatted diff is kept, with its added and removed
   line counts.
6. **Disposition of an edited file** (`summ2.mjs`), first match:
   - *generated*: `pnpm-lock.yaml`, `apps/web/migrations/**`, `public-functions.json`;
   - *machinery*: `.rocketflare.json`, `CHANGELOG.md`, `LICENSE`, `SECURITY.md`,
     `launch.kit.json`, `.claude/skills/rf-*/**`, `scripts/**`, `.claude/settings.json`,
     `docs/upgrades/**`, `.github/**`;
   - *guidance*: `CLAUDE.md`, `KIT.md`, `AGENTS.md`, `.claude/**`, `docs/**`, `SETUP.md`,
     `README.md`;
   - *test*: under a `tests/` folder or named `*.test.*`;
   - *code*: the rest.
7. **The 1.0 home of an edited file.** The kit's own move from the pin to this branch's head:
   `git diff -M40% --name-status <pin> HEAD` with no rename limit (0.9 s for 0.51.4). A file
   renamed or modified maps to its new path; a deleted file has no home. Then: under
   `packages/kit-*/` is *sealed:<package>*; anything else present is *scaffold*; none is *gone*.
   A path-pattern list tags the edits 1.0 has a seam for: brand files, theme files, permissions
   and role contracts, entity types, agent and nav registries, CLI runtime names, tomls and config
   (Part 3.4 lists them).
8. **Plugins' upstream.** The surface's `source.repo` and `source.commit`: the public plugins
   repository is read from its local clone, files at `<subdir>/<path>` (the three code trees map
   one to one), translated with the pin's rename; equality as in step 4. A plugin whose repository
   is the copy's own, or another private repository not on this machine, or has no commit, is
   reported by file count only.
9. **Guidance.** For each edited guidance `.md` file, kit-tools' own `separate(local, kitTexts)`
   (`packages/kit-tools/src/upgrade/guidance-split.mjs`) against the file at every kit release up
   to the pin, translated: the "matches an older kit release" mode. Characters in the app's blocks
   and in the "resembles a kit line" blocks are summed.

Four analysis scripts read the classifier's output: `summ2.mjs` (the table), `extra.mjs` (where own
code sits, agent-guidance size), `imports.mjs` and `names.mjs` (own code's imports of kit modules,
resolved to their 1.0 file, and each imported name looked up in `docs/ledger/*.json`), `drift.mjs`
(how much the kit side of each edited code file changed from the pin to 1.0).

**Calibration.** On every copy, 1,170 to 1,510 files are identical once translated, which shows
the pin's rename library reproduces the rename. 5 to 105 per copy are identical only after
formatting, so the normaliser is needed. Two edits show in all nine copies and are the rename's own
work, not the app's (the API-key prefix lengths in kit-core's key hashing and the CLI's config):
both are runtime names, which 1.0 takes from `APP_SLUG`.

### 1.2 The table (0.51.4 branches, `classify.mjs` + `summ2.mjs`)

| Copy | Tracked files | (a) identical | (b) own, all / code and tests | Plugin files (not the kit's) | (c) edited, all | of which generated or machinery | guidance | tests | code |
|---|---|---|---|---|---|---|---|---|---|
| A | 1,900 | 1,390 (73%) | 225 / 190 | 150 | 155 | 40 | 15 | 40 | 60 |
| B | 1,700 | 1,460 (86%) | 20 / 9 | 150 | 65 | 20 | 6 | 3 | 40 |
| C | 2,250 | 1,170 (52%) | 600 / 495 | 150 | 330 | 60 | 20 | 85 | 165 |
| D | 2,200 | 1,290 (59%) | 495 / 445 | 145 | 250 | 55 | 14 | 75 | 105 |
| E | 1,550 | 1,510 (97%) | 7 / 0 | 0 | 35 | 14 | 2 | 1 | 18 |
| F | 1,850 | 1,480 (80%) | 25 / 6 | 270 | 70 | 25 | 5 | 3 | 35 |
| G | 1,600 | 1,510 (95%) | 30 / 0 | 0 | 45 | 18 | 2 | 1 | 20 |
| H | 1,950 | 1,400 (73%) | 65 / 25 | 335 | 125 | 35 | 17 | 13 | 60 |
| I | 2,950 | 1,400 (47%) | 300 / 185 | 1,140 | 120 | 45 | 14 | 13 | 50 |

The edited **code** files by their 1.0 home (`summ2.mjs`), how many 1.0 has a seam for, and how
many have a kit side that 1.0 left unchanged or changed by at most 10 lines (`drift.mjs`):

| Copy | code edits | scaffold | sealed | gone | seam-tagged | kit side ≤ 10 lines changed | changed lines (formatted) | sealed, by package |
|---|---|---|---|---|---|---|---|---|
| A | 60 | 40 | 16 | 5 | 15 | 20 | 2,500 | ui 8, ai 2, core 2, tools 2, agents 1, cli 1 |
| B | 40 | 30 | 9 | 0 | 12 | 19 | 1,100 | tools 5, ai 1, core 1, sdk 1, cli 1 |
| C | 165 | 80 | 80 | 8 | 20 | 40 | 8,700 | core 27, ui 26, ai 7, agents 6, tools 5, cli 4, sdk 2, evals 1 |
| D | 105 | 50 | 50 | 6 | 17 | 30 | 4,000 | ui 15, ai 11, core 7, tools 7, evals 5, cli 3, agents 2 |
| E | 18 | 16 | 2 | 0 | 9 | 10 | 600 | core 1, cli 1 |
| F | 35 | 30 | 7 | 1 | 12 | 20 | 1,000 | tools 3, ui 2, core 1, cli 1 |
| G | 20 | 20 | 2 | 0 | 10 | 13 | 650 | core 1, cli 1 |
| H | 60 | 35 | 20 | 1 | 11 | 25 | 2,000 | ui 5, core 5, tools 4, evals 2, ai 2, sdk 2, cli 1 |
| I | 50 | 35 | 14 | 3 | 9 | 18 | 1,050 | core 7, ui 4, tools 2, cli 1 |

Every copy's "core 1, cli 1" are the two rename artefacts (§1.1): take them away and E and G edit
no sealed code at all. "tools" is provisioning and database tooling (B2 Q9 sealed it): seven copies
made the same fix to the Neon provisioning helper (organisation-scoped projects), which 1.0 already
has, so those items are *obsolete*.

The scaffold edits by area, summed over the nine: assembly files (`app.ts`, `app-ui.ts`,
`app-schema.ts`, `main.tsx`, `units/*`) 65, config (package files, tomls, Vite and TypeScript
configs) 65, contracts in `packages/shared` 50, UI outside pages 45, pages 25, CLI 20, routes 20,
other web files 20, the rest under 10 each.

**Own code** (`extra.mjs`, `imports.mjs`, `names.mjs`; own files and plugin files that import a kit
module):

| Copy | Own code in a folder the move emptied, or a new folder under one | Kit modules imported (distinct): public / non-public / gone in 1.0 | Imported names 1.0 does not make public (distinct): kit-internal / in no ledger |
|---|---|---|---|
| A | 65 | 53 / 6 / 5 | 37 / 15 |
| B | 0 | 9 / 4 / 0 | 0 / 20 |
| C | 220 | 65 / 16 / 9 | 41 / 55 |
| D | 145 | 66 / 19 / 7 | 40 / 70 |
| E | 0 | — | — |
| F | 0 | 5 / 3 / 0 | 0 / 17 |
| G | 0 | — | — |
| H | 3 | 20 / 6 / 1 | 2 / 25 |
| I | 1 | 14 / 3 / 2 | 4 / 11 |

"In no ledger" is mostly the app's own symbols that it added inside kit modules (its own query
keys, format helpers, prompt keys, chat tools, email templates, eval judges, shared UI components),
which the copy's own code then imports from the kit file. Those move out with the edit (ladder
rung 3, Part 3.3). "Kit-internal" is own code calling what 1.0 keeps internal: the job queue, the
agent runtime's step functions, storage helpers, prompt resolution, access scopes, the permission
middleware, model resolution, the UI's socket store. Most have a public form through the injected
context (`kit-sdk`'s `jobs`, `ai`, `agents`, `secrets`, `email`); Part 9.3 lists those that have none.

**Kit files a copy deleted**: 60–115 per copy. Of those, 29–32 are example files the copy never had
or removed, and most of the rest are kit migration files, which a copy does not keep under the
kit's names. The replant leaves out the examples the copy lacks (`pnpm examples remove`) and
ignores the migrations (Part 4).

**No copy removed a feature** (chat, knowledge or agents): every copy keeps the `feature-*`
surfaces. Three (C, D, H) removed two example surfaces each. No copy registers entity types
(`APP_ENTITY_TYPES` is empty in all nine), so the entity-type supplement of §18 is not needed for
any of them. Four (A, C, D, I) edit permission files (2–4 each, plus one role contract); one adds a
role by editing enums.

### 1.3 How much is mechanical

Per copy, the work splits into:
- **dropped**: identical kit files, 47–97% of the tree;
- **carried**: own files, plugins and migrations, with imports rewritten;
- **regenerated**: generated and machinery edits, which are not the app's intent;
- **written by a mechanical writer** for a 1.0 seam: tomls, brand, theme, runtime names, hooks;
- **an agent's item**: everything else.

Estimated agent items (code edits not seam-tagged and with a kit side changed by more than 10
lines, plus non-public imports, plus edited guidance blocks, plus kit plugin edits):

| Copy | Agent items (rough) | Mechanical share of the tree | Expected effort (judged) |
|---|---|---|---|
| E | about 5 | 99% | an hour |
| G | about 5 | 99% | an hour |
| B | about 25 | 97% | half a day |
| F | about 25 | 97% | half a day (more if two private-repository plugins need work) |
| I | about 50 | 96% | a day |
| H | about 55 | 95% | a day |
| A | about 90 | 90% | one to two days |
| D | about 190 | 85% | two to three days |
| C | about 260 | 80% | three to five days |

### 1.4 Old pins (`main`), for R1

The same classifier on each copy's `main` (pins 0.1x: B; 0.2x: A, C, D, H; 0.3x: E, F, G, I):

| Measure | at the old pin | at 0.51.4 |
|---|---|---|
| Edited code files with no 1.0 home ("gone") | A 8, B 2, C 18, D 14, E 1, F 2, G 1, H 4, I 2 | A 5, B 0, C 8, D 6, E 0, F 1, G 0, H 1, I 3 |
| Own-code import lines to a module gone in 1.0 | A 59, C 200, D 120, H 6, I 2 | A 17, C 60, D 39, H 1, I 2 |
| Kit migrations at the pin | 17–27 | 46 (equal to 0.52.3) |

The inventory itself works from any pin. What breaks from an old pin is everything downstream of
the inventory: about three times as many imports point at modules that no longer exist, the
copy's own code was written against an API several dozen releases older than the one its port
notes describe, and the database lacks kit migrations whose data steps (`0018` concurrency key,
`0027` chunk embedding model, `0040` run domain, `0041` usage domain) no generated migration
reproduces. Hence R1 (c).

---

## Part 2. Mechanics: the fresh tree and the branch

### 2.1 Phases

| # | Phase | Kind | Writes |
|---|---|---|---|
| 0 | **Preflight**: the copy's tree is clean; the pin is at least 0.51.0; no 0.x upgrade is mid-apply (`.upgrade/` state); the workbench is at 1.0.0 and its `release.json` verifies; `pnpm` and Node match | script | nothing |
| 1 | **Inventory** (Part 1's classifier, made a kit tool) → `inventory.json`, `inventory.md`, one item per row that needs work | script | the state folder only |
| 2 | **Fresh tree**: `git worktree add ../<copy>-replant -b replant/1.0.0 main` in the copy's repository; remove every tracked file; extract the 1.0.0 tree from the workbench's git (`extractTree`) and check it (`verifyReleaseTree`); run 1.0's rename with the copy's names (packages skipped; the lock is born); `pnpm examples remove` for examples the copy lacks; commit | script | the worktree, one commit |
| 3 | **Mechanical carries**, each a commit (Part 2.3) | script | the worktree |
| 4 | **The item loop**, one item at a time (Part 3.3, Part 7.2) | agent, skill | the worktree, one commit per item |
| 5 | **Database**: generate, check, migrate a copy of production (Part 4) | script and person | a migration file; a scratch database |
| 6 | **Acceptance** (Part 7.4) and the report | script and person | `docs/app/replant-1.0.0.md` |
| 7 | **Hand-over**: refresh against `main`, `git merge -s ours main`, the owner pushes | person | a merge commit |

### 2.2 Safety model

- **The copy's checkout is never written.** Every write is inside the replant worktree, through
  the 1.x upgrader's checks: `writeProblem` (no `..`, no symlink on the way, no file where a
  folder is needed, case-folding on macOS) and `ignoredWrites` (nothing written where git would
  not see it). The fresh tree comes through `extractTree` and `verifyReleaseTree`
  (`packages/kit-tools/src/upgrade/release-tree.mjs`): every path checked, every sealed file
  hashing as `release.json` lists, the manifest naming 1.0.0. The replant adds no write path of
  its own.
- **The repository is written in two places only**: the new branch with its worktree, and, at
  hand-over, a merge commit made by the person. `main` and every other branch are untouched. The
  branch is never pushed by the tooling.
- **Untracked local files** the app needs to run (`apps/web/.dev.vars`, `.env.*.local`) are copied
  into the worktree, never committed, with the one name that changes (`APP_DATABASE_URL`'s user,
  Part 4.3) rewritten.
- **Every phase can be run again.** Phases 0–3 are idempotent over a clean worktree; a re-run
  of phase 3 skips what is committed.

### 2.3 What phase 3 carries without an agent

| Carry | Rule |
|---|---|
| `apps/web/migrations/` | Whole, byte for byte, journal and snapshots included. The fresh tree's kit migrations are removed first. |
| Own files | At their path; under `apps/web/src/<slug>/` with the same sub-path when the folder became a package's (R10). Imports rewritten (Part 3.2). |
| Tomls | The copy's `wrangler.toml` and `wrangler.staging.toml`, then the 1.0 tomls' new keys added (bindings, crons and limits must match the 1.0 parity test). Vars the 1.0 config no longer reads are listed. |
| Brand | `apps/web/src/brand.ts` from the old copy: `name` (old `APP_NAME` in `useAppInfo.ts`), `tagline` (`login-panel.ts`), `devAccountDomain` (the `admin@` entry of `dev-accounts.ts`), `slug` (`app.slug`). The drawn mark to `ui/brand/BrandMark.tsx`, the login art to `ui/brand/LoginArt.tsx`, `.login-art*` rules to `ui/index.css`, `loginPanelArt` when not `rocket`. The public logo and favicon files. |
| Theme | The copy's token values into the 1.0 `theme-tokens.css` under the fixed names `rocketflare-light` / `rocketflare-dark`, and the same names in `theme.css`, `index.html` and every installed plugin's stylesheet (`grep -rn "<slug>-light\|<slug>-dark"`). |
| Runtime names | The CLI's `NAMES` literal from the old `ENV_PREFIX`, `CONFIG_DIR_NAME` and `bin`; nothing else (the API-key prefix and jobs queue come from `APP_SLUG`). |
| Hooks | `.claude/settings.json` from the 1.0 tree, with the copy's own non-kit hooks added back (it was `manual` in 0.x; one copy had deleted it). |
| Provenance | `.rocketflare.json` 1.0 format: `app`, `defaultPlugins`, `retiredSurfaces`, `history` kept; `ownership` from `localEdits` (`convertLocalEdits`); `replanted` added (R15); `neverPort`, `manual`, `core`, `kitOnly` dropped. |
| Guidance | Part 6. |
| Tests | Part 5.3. |

---

## Part 3. From an edited kit file to its 1.0 home

### 3.1 The path and symbol maps

Two maps, both computed in the workbench from git and kit data, never by hand:

- **Path map**: the kit's own history from the pin to 1.0.0 (`git diff -M` with no rename limit),
  checked against `movedPathOf` (`scripts/lib/kit-packages.mjs`, the layout) for the files the
  layout places. Where the two disagree (a split file that git matched to one half), the layout
  wins and the item is marked *split*.
- **Symbol map**: every name each 1.0 entry exports, with its tier, from `docs/ledger/*.json`
  (3,970 public rows). An import of `X` from an old kit module is rewritten to the 1.0 public
  entry that exports `X`. Paths move and files split; names survive more often than paths (measured: a
  third to two thirds of the distinct kit names a copy's own code imports are public names in 1.0,
  `names.mjs`; most of the rest are the app's own symbols written inside kit modules).

### 3.2 The import rewriter

The B1 codemod (`scripts/codemod/b1-lib.mjs`), extended for a copy:
1. **Scope reversal.** A 0.x copy's text says `@<slug>/shared/...`; 1.0 keeps
   `@rocketflare/shared` and `@rocketflare/kit-*` in every app. Rewritten back, as are the other
   fixed names the rename used to translate (`<slug>_app`, `<slug>-light`/`-dark`, the
   `<slug>.` span namespace, the `<UPPER>_GUARD` family of switches, the signed-state label, the
   eval target names): `rename-lib.mjs`'s `fixed` list read in reverse.
2. **Path then symbol.** An `@/` or relative import of a kit file is resolved at the pin, mapped
   by the path map, and named by package subpath when that file is a public entry. Otherwise each
   imported name is looked up in the symbol map. A name found only as kit-internal, or in no
   ledger, becomes an item.
3. **Test helpers.** `@testkit/*` imports of the 15 public helpers are kept; any other helper
   import becomes an item.

### 3.3 The item loop: the ladder for each edit

For each item, the skill shows the old diff (the kit's file at the pin, translated and formatted,
against the copy's), the 1.0 file or files it maps to, and any proposal phase 3 made. It then
climbs the ladder and stops at the first rung that fits:

1. **Obsolete.** 1.0 already does it: the fix is upstream (provisioning, CSRF with a dev cookie),
   or the edit only kept a kit test passing after an app change. The item is closed with the
   reason, in the report.
2. **A seam.** Roles become cells in `src/kit.ts` (`withCells`, `APP_ROLES`; §18 "Roles"), the
   brand and theme files, `ui/nav.ts`, the agent registry and `AGENT_PROMPTS`, and a unit's slots
   (routes, jobs, crons, tools, prompts, event handlers, knowledge sources). Most edits to kit
   registries are this.
3. **Move the app's own symbols out.** An edit that only added the app's own code inside a kit
   module (keys, helpers, templates, judges, components) becomes the app's own module, and its
   importers are rewritten. In the copies this is the commonest pattern inside sealed files.
4. **Copy-out** (`kit:own <pkg>/<file> copy-out`): a kit-ui component restyled or extended by the
   app. It loses upgrades of that file (the upgrader reports when its original changes).
5. **Patch** (`kit:own <pkg> patch --reason …`, edit, `--save`): a behaviour change to sealed
   code. `kind: fix` also gets an upstream issue draft in the report.
6. **Eject**: only when the owner says so (a package carrying many patches).

**How a patch is made, honestly.** A patch is a diff against 1.0's bytes. It can be derived
mechanically only when the kit side of the file changed in imports alone between the pin and 1.0:
then the rewriter applies to the copy's file, and the diff against 1.0's file is the patch. That
is 10–40 files per copy (Part 1.2's "kit side ≤ 10 lines"). For every other file, the agent
re-makes the edit on the 1.0 file with the old diff in hand. That is the real work of a replant,
and why the loop is one item at a time:
- read the old diff and the 1.0 file;
- state the intent in one line;
- choose the rung;
- make the change through `kit:own` for packages;
- run the narrowest test (the package's own tests when patched; the app test that covers it);
- commit with the item's trailer.

An item may be *deferred* with a reason or marked *needs the owner* (a role the 1.0 matrix cannot
hold, a destructive statement, a missing seam). It never blocks the items after it.

**Scaffold edits** (R4): an unchanged kit side means the copy's file is taken, imports rewritten.
Otherwise phase 3 writes a three-way proposal (`git merge-file`: base the pin's file, ours the
copy's, theirs 1.0's, all three rewritten and formatted alike) to
`.upgrade/replant-1.0.0/proposals/`, never into the tree. The agent takes a clean one after reading
it, or re-applies by hand where it conflicts.

### 3.4 The edit classes found, and their rule

| Class (seen in) | 1.0 home | Rule |
|---|---|---|
| API-key prefix lengths, CLI config names (all nine) | seam: runtime names | mechanical writer; item closed |
| Brand: app info, login panel, dev accounts, logo, auth card (nine; four edit the auth card beyond the brand) | seam: `brand.ts`, `ui/brand/**` | mechanical writer; the auth card's extra layout is an item (Part 9.3, 10) |
| Theme tokens, stylesheets, `index.html` (eight) | scaffold, fixed theme names | mechanical writer |
| Tomls, `.dev.vars.example`, config (nine) | scaffold | carried; new keys added |
| Assembly files, `packages/shared/src/app.ts` (nine) | scaffold | taken whole when the kit side is unchanged; else proposal |
| Permissions and role contracts (four) | seam: cells, `APP_ROLES` | item per §18 "Roles"; `checkMatrix` refusals need the owner |
| Agent and nav registries (four) | scaffold registry, `nav.ts` | item; nav needs Part 9.3, 1–2 |
| Routes and pages (six) | scaffold, thin since Phase A | proposal; an edit to logic now in a service follows the service's row |
| Kit services with the app's symbols added (prompts, tools, email, storage, query keys, format helpers: most of A, C, D, H) | sealed | rung 3 |
| Kit services with changed behaviour (agent runtime, retrieval, chat turn, model client, access, notifications, middleware: mostly C and D) | sealed | rungs 1, 2, 5; three are missing seams (Part 9.3) |
| Kit-ui components restyled (two, up to 26 files in one) | sealed kit-ui | rung 4; many in one copy suggests eject, the owner's call |
| Kit table definitions (two) | sealed schema | patch, which `db:generate` diffs against (§21 Q5), or the column carried as the app's own table; never a silent drop (R8) |
| Provisioning and database tooling (seven) | sealed kit-tools | mostly obsolete (fixed in 1.0); otherwise patch on kit-tools |
| Eval kit (three) | sealed kit-evals | rung 3 (judges are the app's) |
| `scripts/rename.mjs`, `CHANGELOG.md`, `LICENSE`, lock files, migration meta | machinery, generated | not carried |

---

## Part 4. The database

### 4.1 Migrations

- **`apps/web/migrations/` carries over whole** (journal, snapshots, every SQL file). Never
  rewritten: an applied migration's bytes are history.
- **One generated migration** for the difference: `pnpm db:generate` in the replant worktree
  against the composed 1.0 schema (kit packages + plugins + the app's own tables). For a copy at
  0.51 or later, the expected content is 1.0's own schema changes (as 1.0's kit migrations
  `0045`, `0047`, `0048` add: domain and visibility columns, run subject columns, actor columns;
  all additive, nullable or defaulted), plus one `ALTER POLICY … TO "rocketflare_app"` per policy
  (Part 4.3). The foreign key from usage rows to runs is the one known
  exception: the copy's snapshot declares it and 1.0's schema no longer does, so drizzle-kit writes
  a `DROP CONSTRAINT` for it. The kit replaced that statement with a guarded create in its own
  `0046`, and 1.0 owns the key as a SQL supplement that migrate runs itself. The replant does the
  same: a drop that a 1.0 supplement recreates is removed from the generated file and listed in
  the report. Every other drop is the destructive check's.
- **The destructive check** (R8): the generated file is parsed before anything runs. `DROP TABLE`,
  `DROP COLUMN`, `ALTER COLUMN … TYPE`, a dropped constraint or index, and a `drizzle-kit` rename
  prompt each stop the run with an item. A removed feature's tables (none in these copies) stay
  removed because `kit.ts` and the schema barrel leave the feature out, as §18 says. Plugin tables
  keep their prefixes, so they produce nothing unless a plugin's new major changed its schema (B3).
- **Agent keys** are checked against the 1.0 registry before `db:generate`: a stored run whose key
  no registry names is listed. Own agents stay in the scaffold registry with bare keys (R10).
- **Event handlers.** An app's handler id changes from `app:<name>` to `handler:<domain>:<name>`
  (§22); a delivery queued under the old id is acknowledged and not run. The runbook drains
  pending plugin events before the deploy. Not measured in the copies.

### 4.2 The order on a live system

The migration is expand-only once R8 holds: the 0.x Worker keeps working against the migrated
database (new columns are nullable or defaulted; the role rename is invisible in `off` mode). So:
1. **Rehearse on production data.** Neon: a branch from production (copy-on-write, minutes).
   Postgres behind Hyperdrive: a restored dump in a scratch database. Run 1.0's
   `pnpm db:migrate` (role → migrations → supplements → grants), then the row-count parity check:
   every table's row count before and after, equal, and every policy's role equal to
   `rocketflare_app`.
2. **Staging**: the copy's staging deploy of the replant branch migrates its staging database.
3. **Production**: migrate first (the deploy workflow's `db:migrate:ci` step), then the Worker.
   The 0.x Worker serves in between, unharmed.
4. **Rollback**: redeploy the 0.x Worker. The database stays: it is compatible. To undo the role
   rename as well: `ALTER ROLE rocketflare_app RENAME TO <snake>_app;` (Part 4.3).

### 4.3 The RLS role (open question 14)

**The facts.**
- 1.0 names the role in one constant, `APP_ROLE = 'rocketflare_app'`
  (`packages/kit-core/src/db/internal/rls.ts`).
- It is read by:
  - `tenantIsolation()` and `platformReadable()`, so by every tenant table's policy, a plugin's
    included;
  - `packages/kit-tools/src/database/db-roles.ts` (the role and grants phases);
  - `packages/kit-tools/bin/db-generate.ts` (a guard that creates the role before drizzle-kit
    runs);
  - five test files (`rls-coverage`, `schema-supplements`, `runtime-names`, `platform-knowledge`,
    `db-roles`).
- The rename keeps it verbatim (`rename-lib.mjs` `fixed`; `runtime-names-guard.test.ts`).
- A copy's database has `<snake>_app`, with 50–165 policy statements naming it in its migrations,
  and the grants the grants phase gave it.
- `db:migrate` runs the role phase before migrations, and the 1.0 role phase creates
  `rocketflare_app` when it is missing. That is why the planned supplement
  `ALTER ROLE <snake>_app RENAME TO rocketflare_app` fails: by then the role already exists.

**The options, weighed.**

| | (a) The role phase renames | (b) One-off SQL by hand | (c) The role is app configuration |
|---|---|---|---|
| What changes | `db-roles.ts`: one statement before "create role"; `bin/db-roles.ts` reads `replanted.legacyRole` | A runbook step; no code | `APP_ROLE` read from a registry every package's tables see at import time; `db-generate`, `db-roles`, the guard, five tests; the rename translates it again |
| Every database (production, staging, every Neon branch, dev, test) | Each one fixes itself on its next migrate | Someone must remember each one; a missed branch fails its next migrate | Nothing to rename |
| Sealed API | Unchanged | Unchanged | New public seam; the policy role becomes a value fixed at module evaluation, an ordering hazard for every table module |
| Lifts "one app per Postgres server" | No | No | Yes |
| Rollback | `ALTER ROLE … RENAME` back | The same | Not needed |

**Recommendation: (a).** It is small, idempotent and self-applying on every database. It keeps
1.0's one fixed name, and it can be undone. (c) solves a different problem (several apps on one
server) at the price of re-opening translation inside sealed packages, which 1.0 removed on
purpose. If shared servers become a need, it is a 1.x seam with its own design.

**What changes, exactly:**

1. `packages/kit-tools/src/database/db-roles.ts`:
   - `ApplyDbRolesOptions` gains `legacyRole?: string` (checked by `IDENTIFIER_RE`).
   - In the role phase, before `create role`, a statement labelled `rename legacy role`:

     ```sql
     DO $do$ BEGIN
       IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = <legacy_lit>)
          AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = <role_lit>) THEN
         ALTER ROLE <legacy_ident> RENAME TO <role_ident>;
       END IF;
     END $do$
     ```

     Its output line says which branch ran: renamed; nothing to rename; or both exist.
   - When both exist: no rename, and a warning that names the legacy role. The migration's
     `ALTER POLICY … TO rocketflare_app` statements move the policies, the grants phase grants the
     new role, and the old one is left for a person to drop (`DROP ROLE` is never run by tooling).
   - `APP_DATABASE_URL` naming the legacy role gets its own error: "the role is `rocketflare_app`
     since the replant: change the user in `APP_DATABASE_URL` (and the Hyperdrive or Worker
     secret that carries it)".
   - The existing login step then sets the password from `APP_DATABASE_URL`. That also covers
     Postgres clearing an MD5 password on rename (Neon uses SCRAM, which survives).
2. `packages/kit-tools/bin/db-roles.ts`: passes `legacyRole` from `.rocketflare.json`
   `replanted.legacyRole`. An app born from 1.0 has no `replanted` key, so the statement is never
   built for it.
3. `.rocketflare.json`: the `replanted` key (R15); `ownership.mjs`'s schema reader and the B2 Part
   6 list name it.
4. `packages/kit-tools/tests/api/db-roles.test.ts` gains five cases, on throwaway role names
   (`options.role` exists for this):
   - only the legacy role exists: renamed, a policy created `TO <legacy>` now reports the new
     role in `pg_policies`, its grants follow;
   - both exist: nothing renamed, the warning printed;
   - neither exists: created, as today;
   - a second run is a no-op;
   - `APP_DATABASE_URL` naming the legacy role: the new message.
   Under `postgres` and under `neon` through the local proxy.
5. Docs: `docs/RLS.md` and `docs/DEPLOY.md` gain "After a replant"; `.claude/rules/kit/database.md`
   names the key.

**Safety on a production database:**
- **Who runs it**: the deploy workflow's `db:migrate:ci`, as the migration owner. It runs on
  staging first, then on production, always after the rehearsal of Part 4.2.
- **Transaction**: the rename is one catalogue update, atomic in its `DO` block. Two concurrent
  migrates cannot both rename: the second sees the new role and does nothing.
- **Privilege**: on Postgres 16 and later, renaming needs `CREATEROLE` plus admin option on the
  role, which its creator holds. The migration owner created it (the 0.x role phase did). If
  someone else created it, the statement fails with 42501 and the message gives the SQL for a
  superuser.
- **The deployed app during the switch**: all nine copies run `TENANT_SCOPE_MODE=off`, so nothing
  connects as the role and the rename is invisible. A copy in `enforce` sets `off` first, which is
  reversible by config alone (`docs/RLS.md`). It then migrates, deploys 1.0 with the new user in
  `APP_DATABASE_URL`, and sets `enforce` again. The replant's preflight refuses an `enforce` copy
  until the runbook is acknowledged.
- **Neon branches**: roles belong to a branch. A branch made after the rename inherits it. An
  older branch fixes itself on its next 1.0 migrate.
- **Rollback**: `ALTER ROLE rocketflare_app RENAME TO <snake>_app`. The 0.x code's policies,
  grants and `APP_DATABASE_URL` all work again, because the role's OID never changed.

**Seed salt and test stamp** (R7). `packages/kit-tools/src/seed/seed.ts` salts demo ids with
`rocketflare-demo:`, and `packages/kit-tools/src/gate/test-db.mjs` stamps test databases
`rocketflare-test-checkout:`. In a 0.x copy both carry the slug. After the replant, a dev database
seeded with demo data gets a second set of demo rows if seeded again: the runbook says reset or
skip. The copy's old test databases become invisible to `test:db:prune`: phase 0 prunes them first
with the copy's own 0.x tooling.

---

## Part 5. Plugins and tests

### 5.1 Plugins in the copies (`classify.mjs` step 8)

| Copy | `example-feature` (edited files) | Public kit plugins (edited files beyond the install-written manifest) | App-owned or private-repository plugins (files) |
|---|---|---|---|
| A | yes (2) | 2 (about 5; 0) | none |
| B | yes (0) | 1 (0) | 1 from its own repository (35) |
| C | removed | 1 (0) | 1 own (55), 1 from another private repository (60) |
| D | yes (4) | 2 (about 7; 0) | none |
| E | yes (0) | none | none |
| F | yes (2) | 2 (about 1; 0) | 2 from another private repository (95; 25) |
| G | yes (0) | none | none |
| H | removed | none | 6 own (335 in all) |
| I | removed | 1 (about 2) | 2 own (115; 16), 2 from another private repository (860; 40) |

Only two public kit plugins are installed across the nine, at the newest 3.x majors. No copy
installs a commercial plugin. The private-repository plugins could not be compared with an
upstream, so they are carried as the copy has them.

### 5.2 What the replant does, and what it needs from B3

- **A public kit plugin with a 1.0 major**: the old trees are removed. Then `plugin add` at the
  new major, after the replant's own fresh tree, so the 1.0 tooling installs it. The copy's edits
  to the old plugin files are items, re-applied in the plugin's scaffolded domain (§18 "Replant
  and plugins", steps 1–3).
- **Any other plugin** (app-owned, private repository, or a kit plugin with no 1.0 major yet): its
  three trees are carried as the copy has them, names reversed by the rewriter (Part 3.2). It is
  recorded as an app-owned, unsealed plugin. It builds through 1.0's deprecated stubs, exactly as
  a published 0.52-era plugin does. Moving it to `packages/plugin-<id>` is later work, by choice.
- **`example-feature`**: kept if the copy had it, removed if it had removed it.

**Needed from B3**, in writing, before slice R8 (Part 10):
1. 1.0.0 and every 1.x release before the stubs' removal keep loading the three-tree shape
   (barrels, `plugin.json`, the stubs), so R9 (b) holds. If B3 cannot promise that, copies H and
   I (and F, C for their private-repository plugins) wait for their plugins' moves.
2. The new majors of the two public kit plugins these copies use, with each new major's schema
   diff against the old one (expected none: §18 "prefixes don't change").
3. A way to register a carried three-tree plugin in a 1.0 app without fetching it: `plugin list`
   and `plugin check` must know it, and `defaultPlugins` must not try to install it.
4. Whether `plugin add` in a 1.0 app still writes `apps/web/src/plugins/<id>/plugin.json` or
   `packages/plugin-<id>/plugin.json`, so the replant removes the right old files.

### 5.3 Tests (`summ2.mjs`, `test-homes.json`)

| Copy | Kit tests unchanged (dropped) | Kit tests changed: package-homed / app-homed | Own tests (carried) |
|---|---|---|---|
| A | 340 | 28 / 12 | 65 |
| B | 380 | 1 / 2 | 4 |
| C | 290 | 55 / 25 | 140 |
| D | 305 | 60 / 15 | 140 |
| E | 380 | 0 / 1 | 0 |
| F | 380 | 1 / 2 | 4 |
| G | 380 | 0 / 1 | 0 |
| H | 360 | 8 / 5 | 10 |
| I | 360 | 3 / 10 | 9 |

Rules (R11):
- Unchanged kit tests are dropped: they live in the packages.
- A changed, package-homed kit test goes into that package's patch when the replant patches the
  package (patched packages' tests run in the copy's gate, B2 Q6). Otherwise it is dropped, and
  the report names it with its diff: its edit kept a kit test passing after an app change, and the
  app's own test is where that intent belongs.
- A changed, app-homed test (conformance or scaffold) is kept as the app's, flagged in the report.
  The commonest case, the `ui-sources` fix that nine copies record in `localEdits`, is conformance:
  it stays.
- Own tests are carried, their imports rewritten (Part 3.2), and private test-kit helpers become
  items.
- The roles conformance suite and `pnpm web roles:table` run before the gate (§18 "Roles").

---

## Part 6. Guidance and docs (`classify.mjs` step 9, `extra.mjs`)

| Copy | Agent guidance files edited (+ own) | App text in them | Over 40,000 characters after the split | Other docs and skills: the app's text |
|---|---|---|---|---|
| A | 11 | about 20k | none | about 50k |
| B | 1 | 0 | none | about 60k |
| C | 15 (+3) | about 240k | one `CLAUDE.md` of a UI folder, about 120k | about 1.2M |
| D | 8 | about 20k | none | about 290k |
| E | 0 | 0 | none | about 55k |
| F | 0 | 0 | none | about 60k |
| G | 0 | 0 | none | about 60k |
| H | 9 | about 5k | none | about 80k |
| I | 7 | about 3k | none | about 255k |

"Agent guidance" is `CLAUDE.md`, `AGENTS.md`, `KIT.md` and `.claude/rules/**`. 150–165 kit
guidance files per copy are identical and dropped (the fresh tree brings them).

The rule is §18's "Guidance", unchanged. The replant calls `separate()` against every kit release
up to the pin, and writes the app's blocks:
- an old `CLAUDE.md`'s into the same folder's `CLAUDE.md`, below `@KIT.md`;
- an old rule's into `.claude/rules/app/<name>.md`, keeping its `paths:`;
- an old kit document's into `docs/app/<name>.md`;
- an edited `rf-*` skill's into `docs/app/kit-edits/`.

Blocks that resemble a kit line go into an HTML comment for review. Own docs, skills and rules are
carried whole. A file left over 40,000 characters is an item that lists its largest sections, to
split by folder. Only copy C has one. Guidance items are the agent's, but read-only for the gate.

---

## Part 7. Running it: state, resume, acceptance

### 7.1 Scripts and the skill

| Script (`scripts/replant/`, kitOnly) | Does |
|---|---|
| `replant.mjs check <copy>` | Phase 0 |
| `replant.mjs inventory <copy>` | Phase 1; prints Part 1's table for that copy |
| `replant.mjs plant <copy>` | Phases 2 and 3 |
| `replant.mjs status <worktree>` | The items by state; rebuilds the state from commit trailers if the file is gone |
| `replant.mjs next <worktree>` | The next item, with its old diff, its 1.0 file(s), its proposal and its rung hints |
| `replant.mjs refresh <worktree>` | `main`'s commits since the branch point, inventoried as new or re-opened items |
| `replant.mjs db <worktree> --check` | Phase 5's generate and destructive check; `--parity <url>` runs the row-count parity |
| `replant.mjs finish <worktree>` | Phase 6's checks; writes the report; removes the temporary skill |

Libraries it reuses rather than rewrites:
- `release-tree.mjs`: `extractTree`, `verifyReleaseTree`, `openKitMirror`;
- `upgrade-plan.mjs`: `writeProblem`, `onDiskPath`, `ignoredWrites`, `biomeFormatter`;
- `release-manifest.mjs`: `bornLock`, `readKitManifest`;
- `ownership.mjs`: `convertLocalEdits`, `writeKitManifestFile`;
- `own-lib.mjs`, through `pnpm kit:own`;
- `guidance-split.mjs`: `separate`, `appendSeparated`;
- the rename library, the B1 codemod, `kit-packages.mjs`, `kit-layout.mjs`, `test-homes.json`
  and the ledgers.

The drift normaliser comes back from `0.52.3:scripts/upgrade-drift.mjs` as a library function
(translate with the pin's rename, then format both sides with one Biome), not as a command.

The skill, `.claude/skills/rf-replant/` (kitOnly), follows `rf-upgrade`'s shape:
1. check the ground;
2. run the scripts;
3. show the person the inventory and agree the order;
4. the item loop;
5. the database step;
6. acceptance;
7. hand-over.

### 7.2 Where the agent works

Phases 0–3 run from the workbench. The loop runs in a Claude session opened **in the replant
worktree**, so the app's own 1.0 guard refuses direct edits to sealed packages and only
`kit:own` writes them. `replant.mjs plant` places the skill at
`<worktree>/.claude/skills/rf-replant/`, listed in the repository's `.git/info/exclude` so it is
never committed. The skill reads the workbench path from the state file. `finish` removes it. An
app born from 1.0 never sees the skill.

### 7.3 State and resume

- **State**: `<worktree>/.upgrade/replant-1.0.0/state.json` (git-ignored, as all of `.upgrade/`
  is): the workbench path, the copy's `main` at the branch point, the pin, the inventory's hash,
  and every item `{ id, kind, paths, rung?, state: todo|doing|done|deferred|owner, reason?,
  commit? }`.
- **Durable record**: every item's commit carries `Replant-Item: <id>`, so `status` rebuilds the
  state from `git log` if the file is lost, or on another machine with the branch.
- **Resume** means `status`, then `next`. An item left `doing` with uncommitted changes is shown
  with its `git diff`: the agent finishes it, or resets that item's paths only.
- **A moving `main`**: `refresh` inventories `main`'s new commits (diffs of 0.x files) as items:
  new own files to carry, re-opened edits. The final hand-over records `main`'s tip with
  `git merge -s ours`, so `main` fast-forwards to the replant (R13).
- **Sessions**: a busy copy is days of items. The skill ends a session at any item boundary, and
  says where it stopped in one line.

### 7.4 Acceptance, per copy

1. `pnpm gate` green in the worktree.
2. `pnpm kit:verify` exit 0: every sealed file as shipped or as its recorded patch.
3. The roles conformance suite and `roles:table`, compared with the old matrix by the person.
4. The database rehearsal of Part 4.2: no destructive statement; row counts equal; every policy
   on `rocketflare_app`.
5. A staging deploy of the branch, with a smoke list from the inventory: health, sign-in, every
   page of every own area and plugin, one agent run if the copy has agents, one upload if it has
   upload targets. This needs a push: the owner's go-ahead.
6. The report, `docs/app/replant-1.0.0.md`, committed in the app: counts by class, every patch
   and copy-out with its reason, every dropped edit with its reason, deferred items, missing seams
   met.
7. The owner's sign-off. Then the hand-over (R13).

---

## Part 8. What ships where

### 8.1 The kit repository

- `scripts/replant/` and `scripts/lib/replant-*.mjs`: the scripts and libraries (kitOnly). Their
  fixture tests live in `apps/web/tests/kit-only/replant-*.test.ts`.
- `.claude/skills/rf-replant/` (kitOnly): `SKILL.md` and `loop.md` (the ladder, the per-item
  steps).
- `docs/REPLANT.md` (kitOnly): the guide, the database runbook of Part 4 and the
  `enforce`-mode sequence. The workbench is where a person reads it.
- `kit-tools`: the role-phase change (Part 4.3), shipped in every 1.0 app because every replanted
  app runs it. It is inert without `replanted`.

### 8.2 The refuser's text

`REPLANT_GUIDE` (in `scripts/lib/replant.mjs` and kit-tools' upgrade library) becomes a function
of the provenance file, which the refuser already finds by shape. It must name no kit word
itself. Printed:

```
1.0.0 is reached by replanting, not by kit:upgrade. This app is on <version>.
<if version < 0.51.0>First take <newest 0.x> with this app's kit:upgrade (the replant starts from 0.51.0 or later).
Replant from a checkout of the kit at 1.0.0:
  git clone --branch 1.0.0 <kit.repo> <somewhere>
  cd <somewhere> && pnpm install
  node scripts/replant/replant.mjs check <this app's path>
Then open Claude Code there and run /rf-replant <this app's path>. Guide: docs/REPLANT.md in that checkout.
Nothing in this app is changed until you run `plant`, which works on a new branch in its own worktree.
```

`rf-upgrade`'s 0.x paragraph and the update check's 1.0.0 line say the same in one sentence each.

---

## Part 9. Order, pilot, and missing seams

### 9.1 Order by expected effort

**E, G, B, F, I, H, A, D, C.** E and G are nearly the kit with a brand. B and F add plugins and a
little own code. I and H are mostly plugins carried whole. A, D and C have hundreds of own files
written into kit folders and the most sealed edits.

### 9.2 The pilot

- **E first** (Neon, `example-feature` only, no own code). It needs nothing from B3. It is
  expected to prove:
  - the workbench flow, the fresh tree, the rename and the born lock;
  - the mechanical writers (brand, theme, runtime names, tomls, hooks);
  - the migrations carry and `db:generate`'s expected content;
  - the role rename on a Neon branch from production, and the staging deploy.

  It is expected to break: any 1.0 scaffold file whose parity tests disagree with a copy's
  carried toml, and the `ALTER POLICY` assumption (Part 11).
- **B second** (Hyperdrive and Postgres, one public kit plugin, one app-owned plugin, own code in
  kit folders). It needs B3's answers 1–4. It is expected to prove the import rewriter, scope
  reversal, the old-shape plugin carry and `plugin add` at a new major. It is expected to break
  the rewriter on own code that reached kit internals.
- The design's test (§18: "if an app's functionality cannot be lifted onto the blocks cleanly, the
  blocks are wrong") is really run by A, D and C, whose sealed edits are the evidence below. Their
  inventories should be turned into owner decisions on Part 9.3 before 1.0.0 freezes the API, not
  after their replants.

### 9.3 Where 1.0's blocks look to be missing a seam

Each from real edits; "copies" counts how many of the nine made one. These are the most useful
findings here: each can still be added before 1.0.0 freezes the public API.

1. **Nav badges from units** (three copies edit the badge hook). `NavBadgeKey` is a closed union
   of two kit keys (`packages/kit-ui/src/hooks/useNavBadges.ts`), so an app or domain cannot put
   its own live count on a nav item.
2. **A richer nav model** (five copies edit the side nav, one by about 350 lines):
   - rows that come from data (one per record);
   - section headings over runs of groups;
   - a group's primary action button;
   - an item active on extra path prefixes or not on some sub-paths;
   - badge tones beyond "warning".

   `NavConfig` holds static items and groups only.
3. **User-menu items** (two copies). `UserMenu` has a fixed list; a unit cannot add a link.
4. **Response headers** (three copies add a header, for example asking search engines not to
   index the app). `security-headers.ts` has no config or unit input outside a plugin's public
   mount.
5. **Knowledge search narrowed to an app-chosen document set** (two copies add a document-source
   filter to retrieval). Neither `searchDocuments` nor the search tool takes one.
6. **Agent-run exclusivity per app subject** (one copy adds a column to the runs table and keys
   the active-run slot on it). 1.0 added subject columns (migration `0047`) and keeps the
   caller's concurrency key: the pilot on that copy should show whether they cover it. If not,
   this is a seam on `startRun`.
7. **App columns on kit tables** (two copies). The only form is a patch on the owning package's
   schema. That is heavy for "one more column", and every upgrade re-checks it.
8. **Model request options** (one copy rewrites the OpenAI-compatible client heavily: provider
   routing and privacy flags, image parts; three edit the chat turn). No per-provider option seam
   in `ai_configs` or the model traits.
9. **Agent run steps from the app's own workflow** (one copy calls the runtime's step functions:
   claim, execute, finish, step realtime). 1.0 has no public step API. #306 schedules "Workflows
   that call agents as steps" after 1.0.
10. **The sign-in frame** (four copies edit the auth card, one with a different two-pane layout).
    1.0 gives `ui/brand/LoginArt.tsx` and `loginPanelArt`, but not the frame. Check in the pilot
    whether the art slot is enough.
11. **Realtime events in the app's own pages** (one copy imports the socket store and client).
    kit-ui exports only the provider and a status badge, no hook to subscribe to an event type.
12. **A driver-neutral unique-violation test by constraint** (one copy). `isUniqueViolation(err)`
    cannot say which index fired, and an app needs that to word its error.

Not seams but signals: seven copies patched the same provisioning helper (already fixed in 1.0),
and two restyled many kit-ui components. Sealed tooling will attract patches whenever a deployment
quirk appears; the B2 Q9 decision stands, but the report should collect these as upstream issues.

---

## Part 10. Slices

| # | Slice | Size | Risk | Depends on | Runs beside | Proved by | Kit only? |
|---|---|---|---|---|---|---|---|
| R1 | **Inventory as a tool**: Part 1's classifier with the normaliser reborn from 0.52.3 (translate with the pin's rename, one Biome), the older-release guidance mode, items with ids | M | low | — | R3, R5, R6 | Fixture: a kit with tags 0.51.0 and 1.0.0-like, a renamed copy with one file of each class (identical by translation, by formatting, edited scaffold, edited sealed, gone, own, plugin, guidance); counts asserted. A run over this branch's own `apps/` at 0.51.4 equals a hand count | yes |
| R2 | **Path and symbol maps, the import rewriter for copies**: git rename map checked against the layout; ledger symbol index; scope and fixed-name reversal; test-kit public helpers | M | medium | R1 | R3 | Fixture copy whose own code imports a moved file, a split file, an internal name and a name the app added to a kit module: three rewritten, two items | yes |
| R3 | **Fresh tree and branch**: worktree and branch, `extractTree` + `verifyReleaseTree`, rename, born lock, examples removed, the state file, commit trailers, `status` rebuilt from trailers, `refresh` | M | medium | — | R1, R2 | Fixture repository: plant, kill mid-way, resume; delete the state, rebuild; advance `main`, refresh; the copy's checkout byte-identical before and after | yes |
| R4 | **Mechanical carries**: migrations, tomls, brand, theme, runtime names, hooks, provenance with `replanted` and `localEdits` converted, `.dev.vars` | M | low | R3 | R5, R6 | Fixture copy at 0.51.x with a custom brand, theme and CLI names: the planted app's gate passes the brand, theme-name and runtime-name tests | yes |
| R5 | **Database**: the role phase's legacy rename (Part 4.3), its five tests under both drivers; the destructive check; the row-count parity script | M | **high** | — | R1–R4 | `db-roles` tests on Postgres 17 and the Neon proxy; a scratch database migrated by 0.51.4's tooling with data, then by 1.0's: parity equal, policies on the new role, the reverse rename restores 0.51.4's `db:migrate` | yes |
| R6 | **Guidance and tests sorting**: `separate` wiring, the 40k report, `test-homes` rules for a copy's changed kit tests | S | low | R1 | R2–R5 | Fixture with an edited `CLAUDE.md`, rule and skill; a changed package-homed test with and without a patch | yes |
| R7 | **The skill and the guide**: `rf-replant` (loop, ladder, proposals via `git merge-file`), `docs/REPLANT.md`, `REPLANT_GUIDE` text in both places, `rf-upgrade` and the update check | M | medium | R1–R4 | R5 | `upgrade-replant.test.ts` for the new text (no kit word; provenance-derived URL); `rf-agent-docs` check | yes |
| R8 | **Plugins**: carry the old shape as app-owned; `plugin add` at new majors; edits as items | M | medium | B3 answers 1–4, R3 | — | Fixture copy with a three-tree app-owned plugin and a kit plugin at an old major: gate green after the replant | yes, once B3 has a published new major |
| R9 | **Dress rehearsal**: a scratch copy renamed from 0.51.4, edited to mirror the measured classes (one or two per row of Part 3.4), with a seeded database; replanted end to end | L | medium | R1–R7 | R8 | Gate green, `kit:verify` 0, database parity, rollback by reverse rename; timings recorded | yes |
| R10 | **Seams for 1.0.0** the owner picks from Part 9.3 | S–M each | medium | owner | R1–R9 | Each with its own tests and a ledger change | yes |
| R11 | **Pilot E**: inventory read-only first (shown to the owner), then plant, loop, database rehearsal on a production-data branch, staging | M | medium | R1–R7, R9 | — | Part 7.4 in full | **no: the owner's go-ahead at the time; nothing pushed without it** |
| R12 | **Pilot B** | M | medium | R8, R11 | — | Part 7.4 | **no: as R11** |
| R13 | **The rest**, in Part 9.1's order, one copy at a time | L | medium | R12 | — | Part 7.4 each | **no: as R11** |

**Critical path:** R1 → R2 → R7 → R9 → R11. R3, R5 and R6 run beside R1 from the start; R8
waits for B3. With three agents, about five steps to the pilot.

**Can start without the owner:** R1 to R7 and R9 entirely, on fixtures and scratch copies made
from the kit's own tags. R10 needs the owner's pick. R11 to R13 touch real copies and their
databases. Each needs a go-ahead at the time it starts, and again before anything is pushed or
any production database is touched. A copy's inventory (`replant.mjs inventory`) is read-only and
may be shown to the owner before that.

**1.0.0 needs:** R5's role-phase change and the `replanted` key (they ship in kit-tools and in the
provenance format, which 1.0.0 fixes), R7's refuser text, and whatever R10 the owner takes. The
rest is kitOnly and can follow 1.0.0. A copy replants whenever its owner chooses.

---

## Part 11. What was not verified

- **No copy was built, tested or migrated.** Every count comes from git reads and text
  comparison. The "agent items" and effort estimates in Part 1.3 are judged from the counts.
- **The rename map's edges.** `git diff -M40%` can pair a split file with the wrong half, and can
  miss a heavily rewritten file (counted as "gone"). The layout check of Part 3.1 is designed, not
  run.
- **The normaliser's config** is the 1.0 `biome.json` with the linter off, used for both sides;
  a copy's own Biome rules were not used. A file Biome cannot parse falls back to its raw text.
- **Plugins from private repositories** (the copy's own or another) were not compared with an
  upstream; their edit counts are unknown. The edits to public kit plugins include one
  install-written manifest per plugin, subtracted by hand ("about").
- **Guidance split** used the pin's rename to translate every older release's text, so an
  older release with different naming rules may count a kit block as the app's (it overcounts the
  app's text, never under).
- **Own code locations** ("a folder the move emptied") were judged by whether the folder still has
  tracked files in 1.0, not by reading the files.
- **Symbol lookups** matched names only, not types: a public name with a changed signature counts
  as public.
- **The role rename** was not run: Postgres 16+'s admin-option rule for the creator, MD5 clearing,
  rename atomicity with concurrent migrates, and Neon's behaviour are from the Postgres and Neon
  documentation as remembered, to be proved by R5. That drizzle-kit emits `ALTER POLICY … TO` for
  a changed role, rather than dropping and recreating the policy, is assumed. R5 must check it,
  and the destructive check of Part 4.1 must allow a policy drop-and-create if that is what it
  does.
- **Event handler subscriber ids, agent keys against the registry, and stored entity links** were
  not counted in the copies.
- **The copies' state** is their local checkouts on 2026-12-04: each copy's 0.51.4 upgrade branch
  is unmerged, and one copy's `main` is one commit behind its remote.
- **The commercial plugins repository** was not needed: no copy installs one of its plugins.
- **Privacy check of this document**: it was searched for every copy's slug, display name,
  domain and repository name, for the names of the copies' plugins and for words seen in their
  diffs; none appears.

---

## As-built: the five seams of Part 9.3 (items 1–5)

Built on `kit/b3-seams`, before 1.0.0 freezes the public API. Each seam extends the unit
mechanism every unit already uses (`UiPlugin` / `defineDomainUi`, `ServerPlugin` /
`defineDomain`) and has an app form in a scaffold file, so domains, plugins and the app reach the
same seam. Everything is data: a unit's UI entry ships in the main bundle, so it declares a GET
path, a query key and a reader, and kit-ui does the fetching.

**1. Nav badges from units.** `navBadges: { '<id>:<name>': NavBadgeSource }` on a unit or
`createKitUi({ navBadges })`; an item names it in `badgeKey`, with `badgeTone`
(`warning` | `accent`, else the quiet count). `useNavBadges` runs one `useQueries` entry per
source, gated by its guard, reading `count(body)` or `pagination.total`; zero shows nothing. No
poll: the unit's `entity.changed` nudge invalidates the root. `createKitUi` refuses a key or root
outside the unit's id, a duplicate key and the kit's two keys (`NavSourceError`).

**2. User-menu items.** `userMenu: UserMenuLink[]` (`{ to, label, icon, guard? }`) on a unit or
`createKitUi({ userMenu })`: after Profile and Notifications, before Settings and Admin, the app's
first, each behind its guard and a unit's behind its domain gate.

**3. A richer side nav.** `NavGroup.section` (an `<h2>` heading over its group and the
unlabelled groups after it; it moves to the next unlabelled survivor when its own group is filtered
away, never onto a labelled group; hidden in the rail), `NavGroup.action`
(`NavGroupAction`: `to`, or `event` dispatched as a window `CustomEvent` after the mobile drawer
closes; a full-width primary button, an icon button with an accessible name in the rail),
`NavGroup.rows` (`NavRowsSource`: path, queryKey, `select` → `NavRow[]`, icon, `max` 5, `empty`,
`more`; each row is a nav item, before the static ones, active like any item), `NavItem.activeOn`
/ `notActiveOn` (honoured by `activeNavTarget`). Each group is a `role="group"` named by its label.
`composeNav` keeps every group field and merges only plain unlabelled groups. Backwards
compatible: every existing nav test passes unchanged. `pnpm design:lint`: 0 bans.

**4. Response headers.** `responseHeaders(units, APP_RESPONSE_HEADERS)`
(`kit-core/http/middleware/response-headers`), mounted as step 4b right after the security
headers; `ServerPlugin.responseHeaders` / `defineDomain` for a unit, `APP_RESPONSE_HEADERS` in
`apps/web/src/api/index.ts` for the app. Added only where the response lacks the name, never on a
101 or a public site's response. Refused when built, naming the header and its owner: the kit's
security headers (CSP and its report-only form, HSTS, `X-Frame-Options`,
`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), `Set-Cookie`,
`Cache-Control`, body and framing headers, `Location`, `Vary`, any `Access-Control-*`, a
malformed name, a CR/LF in a value, and a name two sources set. `NO_INDEX` is an
`optionalBoolean` in kit-core's slice (`false` in `wrangler.toml`, `true` in
`wrangler.staging.toml`, parity kept); `securityHeaders` sends `X-Robots-Tag: noindex, nofollow`
(`NO_INDEX_ROBOTS`) and it wins over a unit's value. **Which responses**: every response the
Worker produces (API, auth, MCP, errors from later middleware). Static assets and browser
navigations to the SPA shell are served by the asset layer before the Worker runs, so they get
neither; their headers belong in a `_headers` file in `apps/web/src/ui/public/`, and the docs say so. `robots.txt`
(`Disallow: /`) is unchanged: a crawler that obeys it never fetches a page to see a noindex.

**5. Knowledge search filter.** `KnowledgeFilter` = the HTTP `SearchFilters` (`sources`,
`contentTypes`, `createdFrom` / `createdTo`) plus `sourcePrefixes`, composed by
`documentFilterPredicate` into the one predicate ANDed with the tenant and visibility predicates
(`starts_with(documents.source, $p)`, ORed among prefixes): it can only remove hits, and it is the
same `WHERE` for the dense leg, the keyword leg and the reranked candidates. Server-side only (not
in `searchFiltersSchema`). `searchKnowledge(ctx, { filters })`; `knowledgeSearchTool(ctx, { name,
description, filters })` builds the kit's `search_knowledge` under the unit's name, bound to the
filter (the model's arguments cannot widen it; an empty answer does not list other documents). It
refuses the kit name, a name outside `^[a-z][a-z0-9_]{0,63}$` and a filter that narrows nothing.
The kit chat's tool is unchanged.

**In the examples.** `example-hr`: the `Examples` section heading, a pending-leave count on
Leave (`accent`), a "My leave" account-menu link, an `X-Example-Hr` response header, and
`example_hr_search_policies` (HR's policy source only). `example-sales`: a `Sales` group with a
"New lead" action and the latest leads as rows (5, "No leads yet", "All leads"); the page marks the
row's lead and focuses the form for the action. All inside the example surfaces.

**New public names** (and why each must exist):

| Name | Where | Why |
|---|---|---|
| `NavBadgeTone` | kit-ui `navigation/nav-config`, `ui-wiring` | the closed set of tones `badgeTone` takes |
| `NavGroupAction` | same | a group's primary action, link or event |
| `NavRow`, `NavRowsSource` | same | rows from data: what `select` returns, and the source |
| `NavBadgeSource` | same | a unit's or the app's count source (moved from the private hook) |
| `NavTarget` | same | `activeNavTarget` accepts items with `activeOn` / `notActiveOn` |
| `UserMenuLink` | kit-ui `plugin-slots`, `ui-wiring` | a user-menu entry |
| `NavSourceError` | kit-ui `kit-ui` | the start-time refusal, so a test can name it |
| `navBadges`, `userMenu` | `UiPlugin`, `KitUiInput`, `KitUi` | the slots |
| `NavItem.badgeTone/activeOn/notActiveOn`, `NavGroup.section/action/rows` | nav model | the model fields |
| `responseHeaders`, `ResponseHeadersUnit` | kit-core `http/middleware/response-headers` | the middleware and the shape it reads |
| `ServerPlugin.responseHeaders` | kit-sdk `plugin-types` | the unit slot |
| `NO_INDEX`, `NO_INDEX_ROBOTS` | kit-core config, `security-headers` | the config key and its one header value |
| `KnowledgeFilter` | kit-ai retrieval, kit-sdk `knowledge`, `@/plugins/api` | the filter as data |
| `knowledgeSearchTool`, `KnowledgeSearchToolOptions` | kit-sdk `knowledge`, `@/plugins/api` | a unit's narrowed search tool |
| `SearchKnowledgeInput.filters`, `searchKnowledgeTool` options `filters/name/description` | kit-sdk, kit-ai | the filter's inputs |

**Coverage of the nine copies' edits** (counts only; a copy counted "partly" still edits for
what is listed):

| Seam | Copies with the edit | Replaced completely | Partly | What remains |
|---|---|---|---|---|
| 1. Nav badges | 4 | 2 | 2 | one badge summing several queries; a unit word beside the count; tightening a kit badge's own guard |
| 2. User menu | 2 | 0 | 2 | hiding the kit's Settings / Admin links; the menu placed in the side nav |
| 3. Side nav | 5 | 2 | 3 | path-scoped footer cards; the user menu in the nav footer (inserted items, wholesale reordering and core guards are already the app's own `ui/nav.ts`) |
| 4. Response headers | 3 | 2 | 0 (1 not covered) | the third copy's change is to static-asset headers (`_headers`, the app's file) and the app-shell CSP with third-party origins, which this seam refuses on purpose |
| 5. Knowledge filter | 2 | 2 | 0 | none (one more copy's "search about one record" was already `documentId`) |

The per-copy split for seams 1 and 3 is judged from the survey's per-need tallies (which needs
each copy had), not from re-running each copy against the seams.

**Measured.** New tests: `packages/kit-ui/tests/ui/nav-model.test.tsx` (18),
`packages/kit-core/tests/config/response-headers.test.ts` (16),
`packages/kit-core/tests/api/no-index.test.ts` (1), `packages/kit-ai/tests/api/knowledge-filter.test.ts`
(2), `packages/kit-sdk/tests/api/knowledge-search-tool.test.ts` (1), and example tests
(`leave-nav` +1, `leads-nav` 2, `policies` +1, `example-hr` +1). Every new test runs well under
1 s (slowest about 110 ms).

**Not verified.** The knowledge filter's tests ran under the `postgres` driver only; the SQL is a
plain `starts_with` in the shared predicate, so the `neon` driver suite was not run for it
separately (the full gate runs the driver suite as usual). Reranking with a filter is covered by
construction (the reranker sees only filtered candidates), not by a test with a live reranker.
The nav seams were checked in jsdom, not in a browser (no screenshots of the rail or drawer).

**Privacy check.** Everything written on this branch was searched for the words seen in the
copies' edits (names, labels, routes, domains, organisations); none appears. Fixtures use neutral
names (`orders`).

---

## As built: R1, the inventory as a tool

Built on `kit/b4-r1`. Part 1's classifier is now `scripts/replant/inventory.mjs` (kitOnly), with
its library beside it: `classify.mjs` (the rules, pure), `normalise.mjs` (the drift normaliser
reborn from 0.52.3's `upgrade-drift.mjs`), `git-read.mjs` (the git reads), each typed by a
`.d.mts`. It runs as `node scripts/replant/inventory.mjs <copy> [--json] [--pin <ref>] [--to <ref>]
[--kit <dir>] [--out <dir>] [--plugin-source <dir>]…`; the replant command's `inventory`
subcommand calls its `main(argv)`. Tests: `apps/web/tests/kit-only/replant-inventory.test.ts` (15
tests, about 3.5 s, one fixture built per file). The how-to is `CONTRIBUTING.md`, "The replant
inventory".

**What it does.** Every tracked file of the copy at HEAD, and every kit file at the pin the copy no
longer has, gets one class and an id `<class>-<10 hex>` (sha256 of class and path), so an id is the
same on every run and survives commits that do not change the file's class:

| Class | Rule |
|---|---|
| `carry` | Always for `apps/web/migrations/**`, the two tomls, the provenance file and `CHANGELOG.md` (the app's own release history); for brand, theme, runtime-name and hooks files only when edited. Tagged with the seam (`migrations`, `tomls`, `provenance`, `release`, `brand`, `theme`, `runtime-names`, `hooks`) |
| `plugin` | A file under an installed plugin's surface `paths`. The kit's own (`example-feature`) is compared with the kit; another with its repository at the recorded commit when a local clone is given (`--plugin-source`, matched by its `origin` URL), else `not-compared` with the reason; an app-owned one (no source repository) is `own` |
| `own` | No kit file at the path at the pin, or a kit-only one; `kind` code, test, docs or config (assets count as code) |
| `identical` | `via` `bytes` (equal blob ids), `translated`, `formatted` or `whitespace`, tried in that order |
| `regenerated` | An edited generated file (`pnpm-lock.yaml`, `public-functions.json`, `worker-configuration.d.ts`, the plugin API docs, the ledgers) or machinery (`LICENSE`, `SECURITY.md`, `launch.kit.json`, `rf-*` skills, `scripts/**`, `docs/upgrades/**`, `.github/**`) |
| `guidance` | An edited guidance file, with `separate()`'s split against the file at every release tag up to the pin (and the pin's commit when no tag names it), each translated with the pin's rename; `appFile` is where the copy's blocks go (`appFileFor`) |
| `test` | An edited kit test, with its `test-homes.json` rows (two for a test cut in two) and the R11 disposition |
| `edited` | Every other edited kit file: `area` code or config, its 1.0 `home` (scaffold; sealed with package, module and tier from 1.0's `exports`; plugin package; or gone), the kit's own line change to it from the pin to 1.0, `reappliesWithoutJudgement` (home exists and kit change ≤ 10 lines, added plus removed), and seam tags (Part 3.4's list) |
| `deleted` | A kit file at the pin the copy lacks, kit-only files and the kit's provenance file excepted, with the surface its path falls in (`migrations` marked ignored) and `surfacesRemoved` for each surface whose anchor is gone |

The report: a table like Part 1's for a person, `--json` with every file's class, id, home and
evidence (both blob ids, both normalised texts' sha256, the comparison that decided, git's rename
score), and a written report (`inventory.md`, `inventory.json`, `diffs/<id>.diff` of each edited
file's normalised texts) under `--out`, by default the kit checkout's ignored
`.upgrade/replant/<slug>/`. A report path inside the copy, or a tracked path of the kit, is refused.

**Read-only.** The copy is read with `ls-tree`, `cat-file`, `rev-parse` and `status`, all with
`GIT_OPTIONAL_LOCKS=0` (a plain `git status` rewrites a racily clean index: the test caught exactly
that in its own helper). The test asserts HEAD, the status, the index's modification time and
every file's modification time are unchanged by each run. HEAD is read; changed, untracked and
unmerged paths are listed, never read. `*.rej` files, `.upgrade/decisions/` or unmerged paths mark
the copy mid-upgrade.

**The pin.** Found in the provenance file located by shape (`readProvenance`'s rule: a root
`.<name>.json` with a `kit` block and an `app` key), so a provenance file renamed with the app is
found (the fixture's is `.ivy.json`). `kit.commit`, else `kit.version`; a recorded commit this kit
does not have falls back to the version's tag with a note; neither is an error. Below 0.51.0 the
inventory runs and the report says the replant will refuse, and why. The pin's own `scripts/lib/`
is read with `git archive` into a temporary directory outside both checkouts and imported: the
translation is the pin's `applyReplacements` (or `renameKitManifest` for `launch.kit.json`), plus
the other steps the pin's rename takes where the pin's library has them (kit-only wiring stripped
from the two package files and the settings hooks, the root version restarted, the API-key handle
lengths set for the app's prefix). Formatting is one Biome run over a temporary tree, this
checkout's Biome and formatter settings, linter, VCS and file filters off, for both sides.

**Measured.**
- A scratch copy cloned from this branch at tag 0.51.4, renamed with that tag's own
  `scripts/rename.mjs --skip-install ivy Ivy`, formatted with `biome check --write .` (the step
  `--skip-install` leaves out), `kit.commit` recorded as `install.sh` would, then five hand edits
  committed: a scaffold page (`ui/pages/Home.tsx`), a sealed file whose kit side is unchanged to 1.0
  (`api/utils/core/mailbox.ts` → kit-core `./email/mailbox`), an own file, an own paragraph in
  `.claude/rules/api.md`, and a changed kit test (`tests/api/health.test.ts`, app-homed).
  `node scripts/replant/inventory.mjs /tmp/<scratch> --out /tmp/<report>`: 1,614 tracked files;
  1,480 identical (732 by bytes, 704 by translation, 44 only after formatting, 0 by the whitespace
  test); the five edits classed exactly as made; 96 carries (93 migrations, 2 tomls, the
  provenance file); 31 `example-feature` files identical; 2 regenerated (`CHANGELOG.md` and
  `SECURITY.md`, both rewritten by the rename itself). No other file is classed edited, so the
  normaliser found no false edit. 2.2 to 3.9 s a run over several runs. The same at tag 0.40.0
  (renamed `oak "Oak Works"`): 1,300 files, every one identical, carried or the same two
  regenerated, and the refusal printed. Both scratch copies deleted.
- Git's rename map (`-M40% -l0`, 0.51.4 to this branch) against the layout's prediction
  (`kit-packages.mjs` `movedPathOf` over the `KIT_PACKAGES` claim, and `test-homes.json` for tests),
  over every kit file at 0.51.4: 102 disagreements. **82 are trusted to the layout**, since its
  path exists in 1.0: 42 where git keeps the old path because a deprecated stub, a guidance stub or
  the app half of a split test still stands there, 37 rewritten or moved files git called deleted,
  3 split files git paired with the other half (`workflows/agent-run.ts`, `LogoMark.tsx`,
  `config/permissions.test.ts`). **20 are trusted to git**, since the layout names a path 1.0 does
  not have: the 12 files of `agents/tools/` that moved on from kit-agents to kit-ai after the
  layout was written (git found each at 64–97%), `LoginArt.tsx` (now the scaffold's
  `ui/brand/`), and 7 files git calls deleted that 1.0 really retired (entity types, the app
  handler list, the login panel, two CLI files, two `CLAUDE.md` files). The rule: the layout where
  its path exists, else git; a file with two homes is recorded as `split`.

**Where it differs from Part 1's text, and why.**
1. A fourth identity test comes first: equal blob ids are `bytes`, with no read at all.
2. The translation reproduces the rest of the pin's rename (above). Part 1.1 counted the two
   handle-length edits as rename artefacts in every copy; reproduced, they compare identical, and
   only a real edit of those files is reported (as a `runtime-names` carry).
3. Biome's `files.includes` is dropped from the normaliser's config, so both sides of every
   JS/TS/JSON/CSS file are formatted whatever its path (`.claude/`, migrations' JSON).
4. Part 1's disposition put migrations under generated and the provenance file and settings under
   machinery. Here they are `carry` (Part 2.3), as are edited brand, theme and runtime-name files
   (Part 3.4's "mechanical writer" rows). `AuthCard.tsx` stays `edited` with a `brand` tag, since
   its layout is an item (Part 3.4).
5. A changed kit test with no `test-homes.json` row is `unknown-home`; a test cut in two has both
   rows, and is kept when either half is app-homed.
6. An installed plugin's edited `plugin.json` is counted as `manifest`, not as an edit (Part 5.1
   subtracted it by hand). `example-feature` is class `plugin` with origin `kit`, compared with the
   kit, so it is not in the identical count.
7. The agent-item estimate counts code edits neither seam-tagged nor small on the kit side, guidance
   files with the app's blocks (one item a file, not a block), and edited files of plugins compared
   with an upstream. Own code's imports of kit internals (Part 1.3's third term) are R2's and are not
   counted. The mechanical share is one minus agent items over the copy's files.
8. Guidance carries `appFile` rather than a 1.0 home: git rarely pairs a split rule with its
   `.claude/rules/kit/` successor (`.claude/rules/api.md` reads as deleted), and the replant writes
   the copy's blocks to the app's file, not to the kit's.

**For the later slices.**
- R2 (the import rewriter): `home` per file (`path`, `source`, `split`, `tier`) and the
  `disagreements` list are the path map; `kitLayoutHome()` is the layout lookup. The layout is stale
  for `agents/tools/*` (it predicts kit-agents, 1.0 has them in kit-ai): fix the map or keep trusting
  git there.
- R3 (plant): ids are `<class>-<10 hex>`; a file whose class changes gets a new id. The `diffs/`
  are between the two NORMALISED texts (translated with the pin's rename and formatted), so a
  proposal or patch built from them starts from the normalised kit file, not the raw one.
  `report.kit.pin.commit` is the pin to cut proposals from.
- R6 (guidance and tests): `guidance.appBlocks` and `editedBlocks` come from `separate()`; R6
  writes them with `appendSeparated` to `appFile`.
- R8 (plugins): `origin: 'app'` is read from a surface with no `source.repo` (or `local`); a real
  app-owned plugin's record should be checked against that guess. `not-upstream` marks a host file
  the plugin's repository does not have at the recorded commit.

**Not verified.** No real copy was read (the rule for this slice). No copy that reached 0.51 through
several `kit:upgrade` hops, whose files carry each upgrader's formatting, was inventoried: the
scratch copies were renamed straight from a tag. No real external plugin was compared (the scratch
copies have none; the fixture's plugin repository covers the mechanism). A pin older than 0.40.0
was not run, though every release from 0.15.0 has the rename library it loads. The seven
git-deleted, layout-absent files were checked as retired by reading two of them (`entity-types`,
`app-handlers`), the rest by name.

---

## As-built: R3, the plant step and its state

**What exists.** `scripts/replant.mjs` (kitOnly) dispatches to `scripts/replant/<command>.mjs`,
each exporting `main(argv, io)` that returns the exit code: `check`, `plant`, `status`,
`refresh`, and `inventory` once R1's module lands (until then the dispatcher names the missing
file and exits 2). The entry is `scripts/replant.mjs`, not `scripts/replant/replant.mjs` as Part
7.1's table and Part 8.2's refuser text put it; R7 points the refuser at it. `plant` and
`refresh` print a plan unless given `--apply`.

- **check** runs every Phase 0 precondition and prints each with its way out: a git repository
  whose `main` holds the provenance file; a 0.x copy (not the kit, not on 1.0, not already
  `replanted`); the pin at 0.51.0 or later (below it: `kit:upgrade --to 0.52.3` first); names the
  1.0 rename takes; a clean checkout; no 0.x upgrade in flight (`.upgrade/work`, `*.rej`); a git
  identity; the branch and worktree free, or this replant's own (then: `status`, or `plant` to
  resume); the release present, its tag a commit, its tree free of escaping paths, case twins
  and links out, and every sealed package as its `release.json` lists. `plant --apply` runs the
  same checks before its first write.
- **plant** has three phases, each a commit on `replant/<version>` in a worktree beside the copy
  (`<copy>-replant`): `plant` (the release's tree written through `git read-tree --empty` and
  `git add`, the tree oid checked against the release's; the release's own rename run with the
  names from the copy's provenance file; the files the rename changed formatted with the
  workbench's Biome; the lock as born; `kit.commit` and `replanted` stamped), `install` (`pnpm
  install`, the plugin surface, `lint:fix`, the lock again; needs `--install` or an install done by
  hand) and `examples` (the release's `examples.mjs remove` for each example surface the copy's
  `main` does not carry). The install and examples need `node_modules`, which the plant commit
  cannot, so they are their own commits rather than one.
- **State**: `<worktree>/.upgrade/replant-<version>/state.json`, `format: 1`, written through a
  temporary file and a rename. Before the plant commit a resumed run clears the worktree (all but
  `.git` and `.upgrade`) and redoes the deterministic steps; after it, a resumed phase resets to
  `HEAD`. `REPLANT_KILL_AFTER=<step>` SIGKILLs the command after a step; the tests kill after each
  of branch, state, tree, rename, format, provenance, verify and commit and get the same tree.
- **Trailers**: `Replant-Release`, `Replant-Release-Commit`, `Replant-From`, `Replant-Base`,
  `Replant-Main`, `Replant-Phase` on each phase commit; `Replant-Item: <id>` for an item's commit.
  `status` rebuilds a missing state from them and corrects a stale one (the history wins).
- **refresh** lists `main`'s commits since the branch point that the branch has not merged: one
  item per path (`main:<sha12>:<path>`, kind `main-change`), one per merge whose resolution
  changed files (`main:<sha12>`, `main-merge`). It prints the hand-over, `git merge -s ours
  --no-edit main` in the worktree, and never runs it.
- **The record** written into `.rocketflare.json`, after `app`:
  `"replanted": { "from": "0.51.4", "at": "2026-12-04", "legacyRole": "my_app_app" }`
  (`at` is the plant day, `SOURCE_DATE_EPOCH` when set).

**Not built here.** The temporary skill placed at `<worktree>/.claude/skills/rf-replant/` with an
`.git/info/exclude` line (Part 7.2) waits for the skill; `next`, `db` and `finish` are later
slices. The colour is not passed to the rename (a 0.x provenance file does not record it); the
theme is carried as an item.

**Measured.** Fixture tests: `apps/web/tests/kit-only/replant-{check,plant,resume,state}.test.ts`
on `fixtures/replant-kit.ts` (a kit whose 1.0.0 runs the real rename), 35 tests, each 1 to 3.5 s
under a load average near 25. A real run: a copy made from tag 0.51.4 and renamed as that tag's
`kit.yml` does (`my-app`, "My App", `example.com`), against a clone of this branch tagged 1.0.0
with its manifest regenerated (2,885 files): `check` 2.5 s; the plan 2.5 s; `plant --apply` 6.8 s
(the plant commit; 2 files formatted after the rename); `plant --apply --install` 12.8 s (the
install commit, 3 files; no example to remove). In the worktree: `pnpm kit:verify` clean (1,625
files in 13 packages), `pnpm typecheck` green (13.9 s), `pnpm lint` green (482 files). `pnpm gate` there: verify, lint, typecheck green; the test step
failed two 5 s timeouts at a load average of 43 (each test 210 ms alone), then `pnpm gate test`
passed (34 s: 1,450 web tests, 236 api, 20 driver) and `pnpm gate build` passed. The copy's
refs, HEAD, index and every tracked file were byte-identical before and after.

---

## As built: R5, the database

Built on `kit/b4-r5`. What ships in 1.0.0 (kit-tools, reaches every app): the role phase's legacy
rename in `packages/kit-tools/src/database/db-roles.ts` (`legacyRole`, `legacyRoleFromManifest`;
`bin/db-roles.ts` passes it from `.rocketflare.json`), the `replanted` key's schema in
`packages/kit-tools/src/upgrade/release-manifest.mjs` (`KIT_APP_ROLE`, `legacyRoleProblem`,
`replantedProblems`, `readReplanted`; format stays 1; `upgrade-plan.mjs` keeps the key), and a fix
to `bin/db-generate.ts` (below). Kit-only: `scripts/replant/` (lexer, destructive check, carry,
parity), `docs/replant/database.md` (the runbook) and `apps/web/tests/kit-only/replant-database.test.ts`.
An app with no `replanted` key runs byte-for-byte the statements it ran before
(`packages/kit-tools/tests/api/fixtures/db-roles-statements.json`, recorded before the change).

**The assumptions, on Postgres 17** (each a test that stays in the suite:
`packages/kit-tools/tests/api/db-roles-legacy.test.ts`, under `postgres` and `neon` through the
local proxy):

| Assumption | Result |
|---|---|
| Grants, default privileges, sequence grants, schema usage, memberships and policies follow `ALTER ROLE … RENAME` | **Proved.** Same OID; every catalog row names the OID, so all of them follow, in every database on the server |
| MD5 vs SCRAM | **Proved.** Postgres clears an MD5 password on rename (a notice says so); a SCRAM one survives. The login step sets it again from `APP_DATABASE_URL` |
| Who may rename | **Proved.** Postgres 16+: `CREATEROLE` plus admin option on the role. The creator holds it (granted by the bootstrap superuser); anyone else gets 42501, which the role phase turns into the superuser's statement |
| Active sessions | **Proved, and refused.** The rename succeeds with a session connected as the role; that session carries on under the new name, and new logins with the old name fail. The role phase refuses while `pg_stat_activity` shows one |
| In a transaction with the migrations | **Disproved as framed.** `ALTER ROLE … RENAME` is transactional (rolled back with its transaction, shown), and runs inside the role phase's own transaction, before `create role`. The migrations are a separate process and transaction (drizzle runs all pending files in one, the supplements in another). A failed migration leaves the rename in place, which the next 1.0 migrate reads as "already" |
| Neon | **Not verifiable locally.** The proxy proves the `neon` driver path, not Neon's control plane. On Neon the owner is a `neon_superuser` member with `CREATEROLE`, not a superuser; that it may rename a role it created by SQL is expected from Postgres's rule, unmeasured. Roles are per branch |
| `enforce` | **Refusal built.** The kit never connects as the role (the app-role connection is "not wired yet"), so only an app that wired its own is exposed. The role phase refuses an old role that can log in until `APP_DATABASE_URL` names `rocketflare_app`, and gives the five-step order (off → credential → migrate → Worker credential → enforce) |
| drizzle-kit on a role-only policy change | **`ALTER POLICY … TO`, never drop-and-create**, measured: 51 statements on a 0.51.4 folder |

**Where the settled design was wrong or unsafe, and what was built instead.**

1. **"Migrations carry over, never rewritten" breaks every fresh database.** A carried folder's
   `CREATE POLICY … TO "<snake>_app"` fails with "role does not exist" wherever the database is
   made from nothing and only `rocketflare_app` exists: CI, a new environment, the test
   databases, `db:generate`'s scratch check (shown: the uncarried folder fails, the carried one
   builds). Built: `carryMigrations` rewrites the role identifier in the SQL files and in the
   snapshots' policy roles, refusing any other mention; the journal is untouched. Applied bytes
   change, but drizzle's migrator never compares stored hashes, so no database re-runs anything.
   Because the snapshots move too, `db:generate` emits no policy statement at all (instead of 51
   `ALTER POLICY`s, each an ACCESS EXCLUSIVE lock inside one migration transaction).
2. **`db:generate`'s scratch check left `rocketflare_app` behind** on a server that lacked it. In
   a replanted app that made every later migrate the "both exist" case: nothing renamed, policies
   on the old role. Found by the end-to-end run; fixed in kit-tools (it drops the role only if it
   made it, and only while nothing uses it). This ships in 1.0.0.
3. **"Both exist" no longer converges by itself.** With the carry, no migration moves the
   policies, so a database where both roles exist keeps them on the old one. In `off` that is
   invisible; in `enforce` the app role reads nothing (fail-closed). The role phase prints the
   counts and what to check. Not built: a statement moving them, which would be a second, silent
   path to the same state the rename reaches.
4. **The replant preflight's "acknowledge the runbook" for `enforce`** is replaced by catalog
   evidence in the role phase itself (LOGIN, live sessions, `APP_DATABASE_URL`), which also
   covers every later environment, not only the one the replant ran in.
5. **Tests** are a new file, `db-roles-legacy.test.ts` (33 tests), not five cases in
   `db-roles.test.ts`: they need a non-superuser owner and their own scratch database.

**The end-to-end, measured** (2026-12-04, two containers of my own: `pgvector/pgvector:pg17` and
the pinned local Neon proxy, because `rocketflare_app` already exists on the shared test server).
A clone of 0.51.4 renamed to a fixture app (`fixture_r5x_app`, 54 policy references in 46
migrations); the replant tree is this branch renamed the same way, its migrations replaced by the
0.51.4 folder and `replanted` added. Owner: a non-superuser with `CREATEROLE`.

| Step | `postgres` | `neon` (proxy) |
|---|---|---|
| (a) 0.51.4 `db:migrate` / `seed --demo` | 4.3 s / 3.0 s | 5.8 s / 3.9 s |
| `db:generate` without the carry | 51 `ALTER POLICY` + FK drop + 9 additive (4.3 s) | — |
| `carry-migrations --apply` | 1 624 references in 72 files, 0.3 s | (same tree) |
| `db:generate` after it | FK drop + 9 additive (= kit 0047 + 0048); scratch check passes, 6.4 s | — |
| `db-check` | exit 1 naming the FK drop; with `--remove-superseded` exit 0, 0.06 s | — |
| (b) 1.0 `db:migrate` | "renamed", 2.0 s; OID kept; FK recreated by the supplement | refused first (below), then "renamed", 2.4 s |
| (c) parity, `--role-map` | equal: 58 tables, 445 rows, 47 tenant tables, 51 policies, 672 grants, 6 default privileges | equal, same counts |
| (d) policies / isolation as `rocketflare_app` | all 51 on it; 73 checks, 0 failures, cross-tenant insert 42501 | the same |
| (e) reverse rename, 0.51.4 `db:migrate` | works (8.8 s); parity equal but for LOGIN set by the 1.0 run's password | works (2.5 s); parity equal |

The `neon` run met two real cases on its own: the role is server-wide, so the `postgres` run's
rename and undo had already acted on the second database's policies; and that run had given the
role a password, so the `neon` migrate refused ("it can log in…") until `APP_DATABASE_URL` named
`rocketflare_app`. The 1.0 tree's `rls-coverage.test.ts` also passed on a fresh database built
from the carried folder on that server.

**Not verified:** Neon's control plane (rename rights on a real branch, branch inheritance), a
real copy's database (no private data was used), a copy with more than 0.51's migrations or with
plugin tables beyond the examples, an app in `enforce` end to end, and Hyperdrive.

**For R3/R4:** R4 calls `carryMigrations(dir, legacyRole, { write: true })` after it copies
`migrations/`, and `removeSupersededDrops` plus the `db-check` after `db:generate`. R3 dispatches
`db-check`, `parity` and `carry-migrations` (`docs/replant/database.md`). R5 owns the `replanted`
schema; R3/R4 write it in that shape.

---

## As built: R2, the maps and the import rewriter

**What it is.** `node scripts/replant/rewrite.mjs <replant worktree> [--apply] [--json]`
(`scripts/replant/rewrite.mjs`, with `rewrite-lib.mjs` for the per-file work and `maps.mjs` for the
maps; `scripts/replant.mjs rewrite …` once R3 dispatches it). It reads the copy's own code at
`--from` (by default the branch the replant cut from), rewrites its imports for 1.0 and, with
`--apply`, writes them into the worktree only (every path checked against the worktree's real path;
the copy's main checkout and the kit checkout are refused). Items go to
`.upgrade/replant-1.0.0/rewrite.json` in the worktree. Tests:
`apps/web/tests/kit-only/replant-rewrite.test.ts`, on fixtures shared with R1's test
(`apps/web/tests/kit-only/fixtures/replant-fixture.ts`).

**The maps** (0.51.4 → this branch, built in about 5 s, cached under `.upgrade/replant/maps/` keyed by
pin, target and the code's own hash): 1336 paths, 824 modules; per name 5112 entry, 1006 internal,
1337 private, 318 gone, 2 renamed (`isAdminLevel` → `seesAllRows`, `dispatchScheduled` → `runCron`:
the only ledger deprecations with an equal hash; the others become `deprecated` items), 8 ambiguous,
3 external. A trimmed real record of each:

```json
{ "paths": {
    "apps/web/src/api/services/jobs.ts": { "homes": ["packages/kit-core/src/jobs/internal/producer.ts"],
      "kind": "sealed", "source": "layout", "tier": "kit-internal",
      "spec": "@rocketflare/kit-core/jobs/internal/producer" },
    "apps/web/src/db/schema/kit.ts": { "kind": "scaffold", "stub": "apps/web/src/db/schema/kit.ts",
      "spec": "@rocketflare/kit-sdk/schema-symbols", "whole": { "spec": "@rocketflare/kit-sdk/schema-symbols" } },
    "apps/web/tests/kit/integration.ts": { "homes": ["packages/kit-testkit/src/integration.ts"],
      "spec": "@testkit/integration" } },
  "symbols": {
    "apps/web/src/api/middleware/permissions.ts": { "isAdminLevel": { "to": "renamed",
      "spec": "@rocketflare/kit-sdk/auth", "name": "seesAllRows", "via": "declaration" } },
    "apps/cli/src/context.ts": { "CommandContext": { "to": "entry", "spec": "@rocketflare/kit-cli/context",
      "via": "home", "others": ["@rocketflare/kit-cli/plugins/api"] } },
    "apps/web/src/api/scheduled.ts": { "runPruneAgentTurns": { "to": "gone", "replacement": null } } } }
```

**Decisions made here.**
1. The stale `agents/tools` layout rows were fixed at the source of the comparison, not in the
   layout: `kitLayoutHome` now follows a pin path through git's renames up to the layout's base
   (the parent of the first commit adding `packages/kit-core/package.json`) before asking the
   layout, since the layout was written after Phase A moved `services/agents/tools` to
   `services/ai/tools`. R1's disagreements fell from 20 to 7; the 7 left are files 1.0 retired
   (`entity-types`, `app-handlers`, `login-panel`, the CLI's package info, `utils/brand`, two
   `CLAUDE.md`), which `GONE_MODULES` gives replacements for.
2. Homes are one function, `createHomes()` in `inventory.mjs`, read by the inventory and the maps.
3. The 83 deprecated stubs (files of only `export * from …`) are followed to their target; the
   non-stub scaffold barrels (`@/plugins/api`, `@/plugins/api/ui`, `peers`) are kept as written,
   which is what the maintainers kept.
4. Where a name has several entries: its own home, then an entry the app-facing barrels re-export,
   then the declaring file's entry, then the shortest; the rest are recorded as `others`.
5. A name 1.0 no longer exports but still declares is `private` (`unexported: true`), not `gone`.
6. A carried file is always rewritten from the copy's text, so a second run gives the same result
   and the same item ids; a file that differs on disk was edited since and is reported `edited`,
   never overwritten.
7. An own file moves under `apps/web/src/<slug>/` when the nearest folder above it that held kit
   files at the pin holds none in 1.0 (R10's rule); a path is never rewritten into 1.0's own file
   (a `collision` item).
8. Item kinds: `internal`, `private`, `gone`, `app-added-to-kit-module` (with `moveTo`),
   `ambiguous-split`, `mock-of-sealed` (with the test-kit helper where one exists),
   `unsafe-rename`, plus `deprecated`, `collision`, `unresolved`, `parse`.
9. `declarationsBySource` and `namedSpecifierText` moved from convert's `plan.mjs` into
   `packages/kit-tools/src/repository/specifiers.mjs` (private module) so convert and the rewriter
   share them.

**Step 6, measured.** example-hr and example-sales with their tests, taken from 0.51.4 in a scratch
copy renamed to `ivy`, rewritten into a scratch replant worktree of this branch (examples removed),
compared declaration by declaration with the maintainers' 1.0 files (29 files, 125 import
declarations, dynamic imports and `vi.mock` included):

| | declarations |
|---|---|
| third-party, untouched | 25 |
| kept as written, as 1.0 has them | 60 |
| scope given back only (`@ivy/shared/…` → `@rocketflare/shared/…`), as 1.0 has them | 28 |
| rewritten to another module, exactly as 1.0 has them | 11 |
| differ from 1.0 | 1 |
| items | 0 |

The one difference is not a mapping: 1.0's `example-hr/index.ts` no longer imports `toolCtx`
because 1.0 moved its use into `server/tools.ts`. Every other line-level difference in the files is
1.0 code the 0.51.4 examples did not have (the `lead-follow-up` agent, more icons, `useSearchParams`,
new test helpers). The 11 rewrites: `../plugins/api` → `@rocketflare/kit-cli/plugins/api` (2),
`../../db/schema/kit` → `@rocketflare/kit-sdk/schema-symbols` (2), `@/plugins/api/ui-wiring` →
`@rocketflare/kit-sdk/ui-wiring` (2), `@ivy/shared/ai/prompts` →
`@rocketflare/kit-contracts/ai/prompts`, `../pagination` → `@rocketflare/kit-contracts/pagination`
(2), `../plugins/types` → `@rocketflare/kit-contracts/plugins/types` (2). 29 kit names given back,
none of the app's. A second run: 29 unchanged, nothing written.

Typecheck of the scratch 1.0 tree with the rewritten examples in place: web 0 errors in the
example files, 1 elsewhere (`tests/kit-only/contract-builders.test.ts` expects the
`example-sales.lead-follow-up` agent, which 0.51.4's example-sales has not: a feature, not an
import); cli 0 errors.

Two side measures. example-feature (27 files) is a package in 1.0, so its files are not where the
1.0 ones are: 3 declarations exact, 14 differ (1.0 imports its contracts from
`@rocketflare/plugin-example-feature/contracts` and the kit-sdk entries directly, where the rewrite
keeps `@/plugins/api`), 95 in files 1.0 no longer has at that path; the rewriter skips installed
plugins' files in a real run, and R8 owns them. As a stress, the kit's own 315 api/ui/config tests
at 0.51.4 treated as own code: 1181 specifiers rewritten, 907 items (593 internal, 160 gone, 149
private, 3 mock-of-sealed, 1 ambiguous-split, 1 deprecated): kit tests reach kit internals, as
expected, and in a real copy they are not own code.

**For the later slices.**
- R3 dispatches `rewrite: () => import('./replant/rewrite.mjs').then(m => m.main(rest))` and runs
  rewrite after plant, with `--from` the branch it cut from (or the state file's `copy.main`).
- The agent loop works from `rewrite.json`: each item has `id`, `kind`, `file`, `line`,
  `specifier`, `names`, `detail` and `candidates` (or `moveTo`, `helper`). Ids are stable while
  the copy's text is; an item fixed by hand leaves its file `edited`, and a rerun does not undo it.
- `--also <path>` rewrites a worktree file in place (an edited scaffold file R3 or R5 carried).
- Plugin files and migrations are skipped (`skipped` in the plan): R8 and the migrations step.

**Not verified.** No real copy was rewritten (the rule for this slice). The step-6 copy was renamed
straight from a tag, so it has none of an upgraded copy's drift. Own code that imports kit
internals heavily was measured only through the kit's own tests (the stress above). The fixture
test covers `export *`, dynamic `import()`, `require()` and a namespace over a split module (an
`ambiguous-split` item, not a rewrite); the measure has none of them.

---

## As built: R6, guidance and tests sorting

Built on `kit/b4-r6`. Two commands, kit-only like the rest of `scripts/replant/`:
`node scripts/replant.mjs guidance <worktree> [--apply] [--json] [--inventory <file>]`
(`guidance.mjs` over `guidance-lib.mjs`) and `node scripts/replant.mjs tests <worktree> …`
(`tests-sort.mjs` over `tests-sort-lib.mjs`; the dispatcher's `MODULE_OF` maps the command name to
the file). What both share is `sort-context.mjs`: the worktree's state (through `status`'s
`loadWorktreeState`), the inventory's JSON (default `<workbench>/.upgrade/replant/<slug>/inventory.json`,
refused unless taken at the commit the replant branched from, `state.copy.base`), the kit's texts
at every release up to the pin translated with the pin's own rename (the inventory's
`loadPinRename` + `pinTranslator`), a path map from the pin to 1.0 (`renameMap` + `resolveHome` +
the workbench's layout: the inventory's rule), and the one write: each file judged against HEAD
and the plant commit (`unchanged` / `write` / `conflict`, never overwriting a file changed since the
plant), staged by path, one commit with a `Replant-Item` trailer per finished item, then
`mergeItems` + `writeState`. A worktree with uncommitted tracked changes is refused. A plan by
default; a second `--apply` writes and commits nothing. Copy texts are read by blob id from the
worktree's own object store: the copy's checkout is never read or written.

**Guidance homes** (`guidance-lib.mjs` header):

| Old file | The copy's own text goes to | Item |
|---|---|---|
| `<dir>/CLAUDE.md` (or a real `AGENTS.md`), `<dir>` in 1.0 and outside a sealed package | `<dir>/CLAUDE.md`: 1.0's stub kept (it opens with `@KIT.md` where a `KIT.md` sits beside it, or one is written), own blocks appended | done, or `guidance-review` when kit-like text is in a comment |
| the same, `<dir>` gone from 1.0 or inside a sealed package | `docs/app/guidance/<dir>/CLAUDE.parked.md` (renamed so nothing loads it and no check reads it as agent guidance) | `guidance-parked`, naming where the kit's files of `<dir>` went |
| `.claude/rules/<name>.md` | `.claude/rules/app/<name>.md`, the copy's front matter (`paths:`) first | `guidance-rule-paths` per glob matching nothing in 1.0 ∪ the copy's own files, with what it matched in the copy and where those files went |
| `docs/<rest>`, `SETUP.md`, `README.md`, other `.claude/` files | `appFileFor`: `docs/app/<rest>`, `docs/app/kit-edits/.claude/…` | as the first row |
| an edited `rf-*` skill file (class `regenerated` in the inventory) | `docs/app/kit-edits/.claude/skills/rf-<x>/<file>`; a non-markdown one as the inventory's diff, `<file>.diff` | `guidance-skill-edit` / `guidance-skill-diff` |
| own guidance (`own` under `.claude/`, `docs/`, or a CLAUDE.md anywhere); own and external plugins' guidance | the same path, whole (an own CLAUDE.md where 1.0 put a stub: appended below it) | done; own rules get the glob check |
| kit guidance the copy left alone / never had | nothing: the fresh tree brings it; counted, never reported as a deletion | — |

Own blocks get mechanical path rewriting: a 0.x kit file or folder whose files all moved by one
prefix gets its 1.0 path; any other 0.x kit path left in own text is a `guidance-stale-paths` item
(the doc-references guard is kit-only, so nothing catches it later). Globs are never rewritten. Text
`separate()` calls edited goes into one HTML comment, each block beside the kit block it shares the
most words with and the releases that held that block (`kit 0.27.0 to 0.51.4, 35 releases, 78% of
words shared`). Every auto-loaded file written is measured; one over 40,000 characters is a
`guidance-size` item with its five largest `#`/`##` sections and, for each, the folder its paths
name most as the proposed `<folder>/CLAUDE.md` (a proposal, never applied).

`appendSeparated` is not used: its comments say `kit:upgrade <release>` and it has no place for the
resembled kit line or its release. `renderAppFile` keeps its shape (a heading comment, "under the
kit's …" comments, one comment for the edited blocks) with the replant's wording. No kit-tools
file changed.

**Tests: the rule table** (`tests-sort-lib.mjs` header; first that holds decides):

| Case | What happens | Item |
|---|---|---|
| kit test (or helper, fixture under `tests/`) the copy left alone | dropped, counted | — |
| changed, no `test-homes` row | nothing written; three texts | `test-unknown-home` |
| changed, app home present in 1.0 (scaffold, conformance, example kept) | the copy's version written at the app path; three texts | `test-reconcile` |
| changed, app home absent (its example removed) | dropped, with the line | — |
| changed, kit-only home (the kit's default nav, Home, assembly) | dropped, with the line | — |
| changed, package home, a makeup pin (`MAKEUP_PINS`: the role matrix, nav and Home, the prompt and event registries; by 0.51 path, then by name) | dropped, with the seam that holds it in 1.0 | — |
| changed, package home, imports a file the inventory classes `edited` with a sealed home | nothing written; three texts | `test-with-edit`, `source.linked` = the edit's item ids |
| changed, package home, whole `describe`/`it`/`test` blocks whose title path the kit's file at the pin lacks (oxc-parser) | extracted to `<old dir>/<name>.app.test.<ext>`: imports pruned to what is used, top-level setup, enclosing kit `describe`s with only the added children, formatted by the workbench's Biome | done when nothing else changed, else `test-remainder` listing each other change (`changed:`, `removed:`, setup) with three texts |
| changed, package home, anything else | nothing written; three texts | `test-decide` |
| own test, fixture or mock (`own`, kind `test`) | carried to the same path (a sealed path: `test-conflict`) | done; `test-helpers` lists each import of a 0.x kit helper whose 1.0 home is kit-internal, private, a package's test or gone, with `TESTKIT_REPLACEMENTS` where the test kit README documents one (`internal/agent-runs` → `@testkit/fixtures/agent-runs`); public moves are left to the import rewriter |
| app-homed kit test the copy had deleted, back in the fresh tree | nothing deleted | `test-deleted-returns` |

"Three texts" are `.upgrade/replant-<v>/tests/<id>/kit-at-pin.<ext>` (in the copy's names),
`copy.<ext>` and `kit-at-<v>.<ext>`, beside the state, never committed. Makeup pins come before the
sealed-edit link: an edit of the matrix becomes cells, so its test goes with it.

**Measured.**
- Fixture test `apps/web/tests/kit-only/replant-sort.test.ts`: 15 tests, 7.7 s for the file (the
  `beforeAll` builds the kit and copy, takes the inventory, plants, plans and applies both: about 6
  s at a load average near 12; the idempotence test 2.8 s; the rest under 0.1 s). It asserts every
  written file exactly, the items in the state exactly, the trailers of each commit, plan mode
  writing nothing, a second run committing nothing, and `snapshot()` of the copy unchanged. The
  fixture kit gains an `extra` option (`replantKit({ old, next })`), unchanged by default; the
  other replant tests pass with it (97 tests; the two database files need `pnpm test`'s
  database and were not run here). It reads no live guidance, tests or plugin list: a host with
  other plugins installed runs it the same.
- A real run: this branch cloned to `/tmp`, given `kit.version`/`version` 1.0.0, its release
  manifest regenerated, committed and tagged `1.0.0`; a copy cloned at tag 0.51.4 and renamed with
  that tag's `scripts/rename.mjs --skip-install ivy Ivy`, Biome-formatted, `kit.commit` recorded,
  then one commit of edits: an own paragraph (naming a moved kit file, an own folder and a file that
  does not exist) and a changed list item in `apps/web/src/ui/CLAUDE.md`, an own section in
  `.claude/rules/api.md`, a changed title in `tests/api/health.test.ts` (app scaffold), an added
  `describe` in `tests/api/activity.test.ts` (kit-core host), an own `tests/api/invoices.test.ts`
  importing `../helpers/db` and `../helpers/sweeps`. Inventory 2.4 s; plant 6.5 s;
  `guidance --apply` 2.3 s: two files written, `apps/web/src/api/services/activity.ts` rewritten to
  `packages/kit-core/src/activity/activity.ts` in both, the changed list item in a comment beside
  the kit's (kit 0.27.0 to 0.51.4, 35 releases, 78%), one `guidance-review` item; `tests --apply`
  2.2 s: 385 unchanged kit test files dropped, `activity.app.test.ts` extracted (imports pruned to
  the three helpers it uses), `health.test.ts` carried with its three texts, one `test-helpers`
  item for `../helpers/sweeps` (now kit-internal, no documented replacement); `../helpers/db` not
  listed (public `fixtures/db`). Second runs: nothing to commit. State deleted: `status` rebuilt the
  three done items from the trailers, and a rerun of both commands restored the three todo items.
  In the worktree `@KIT.md` resolves (`apps/web/src/ui/KIT.md`), `rf-agent-docs`' check exits 0
  (68 warnings: three on the replant's files, the three own paths in the hand edits that exist in
  no tree; the rest kit text naming kit-only paths, and two line-count warnings), 60 auto-loaded
  files, none over 40,000 characters, the largest `apps/web/src/plugins/KIT.md` at 39,752 (kit
  text), 362,404 in all. The copy's HEAD, status, index and index mtime were unchanged. All scratch
  material deleted.

**Not verified.** No real copy (the slice's rule). The 40,000-character case and the parked
`CLAUDE.md` were proved on the fixture only (the scratch copy has neither). The extraction handles
`describe`/`it`/`test`/`suite` with `.each`/`.skip` chains and a literal or template title; blocks
built in loops or helper functions are not recognised and fall to `test-decide`. An extracted file
that calls `vi.mock` would also need the isolated project's list (the isolation conformance test
says so at the gate). A makeup pin is decided by path; a copy that pinned its makeup in another kit
test lands in `test-decide`. The rewriter rewrites only paths rooted at a top-level folder of the
pin's tree, never globs nor `src/`-relative short paths.

**For the later slices.**
- R2 (import rewriter): `tests` carries own tests and the extracted `*.app.test.*` files with
  their 0.x imports untouched; rewrite them after. Public test-kit moves are counted, not listed.
  When R2's path map lands, `sort-context.mjs`'s `pathMap` should read it instead of rebuilding.
- R4/R10: an own CLAUDE.md in a folder 1.0 moved is parked, not moved under
  `apps/web/src/<slug>/`; the agent moves it where R10 put the folder's own code.
- R7 (the skill, the agent loop): the items above are the agent's queue. `guidance-review` is
  read-only for the gate (a comment, not loaded); `test-with-edit` is done with the edit it links
  (`source.linked`); `test-reconcile`, `test-remainder`, `test-decide` and `test-unknown-home` start
  from the three texts beside the state; `guidance-size` carries the proposed split in
  `source.sections`. Mark an item done by committing with its `Replant-Item` trailer. Rerunning
  either command after the agent edited a file it wrote reports that file `conflict` and leaves it.
- The inventory's own report still prints `appFileFor`'s home for a `CLAUDE.md`
  (`docs/app/apps/web/src/ui/CLAUDE.md`); `guidance` uses the table above.

---

## As built: R4, the mechanical carries

**What exists.** `node scripts/replant.mjs carry <worktree> [--apply] [--only <seam>] [--json]`
(`scripts/replant/carry.mjs`, kitOnly), phase 3 after the plant. One module per seam beside it,
each a pure function of three texts (the app's 0.x file, the kit's at the pin in the app's names
through the pin's own rename, 1.0's as planted) returning the 1.0 text and its leftovers. The app
is read only through git at `state.copy.base`, from the replant worktree (which shares the copy's
objects): `takeInventory` gained a `ref` option for that, so the copy's checkout is never opened.
Every seam is computed in order (a later seam sees the earlier ones' writes) and every write is
checked (`writeProblem`, `ignoredWrites`, no sealed package) before the first write; one Biome run
per distinct path formats them. Each seam is one commit: `Replant-Phase: carry/<seam>`,
`Replant-Item: carry:<seam>` and the inventory `carry` ids it covered. What it could not do is a
state item `carry:<seam>:<key>`, kind `carry-leftover`, recorded before the commit (a run killed
after the commit loses none), with a `git merge-file` proposal under
`.upgrade/replant-<version>/proposals/` where one helps. A done seam is skipped; a seam killed
between its writes and its commit is reset to `HEAD` and redone (`REPLANT_KILL_AFTER=carry:<seam>`
or `carry:<seam>:written`). A seam with nothing to write still commits (empty), so the history
alone says it is done.

| Seam | Old (0.x) | New (1.0) | Carried | Items |
|---|---|---|---|---|
| migrations | `apps/web/migrations/` | the same | folder whole, 1.0's kit migrations removed, role references rewritten (`carryMigrations`) | always `generate` (`db:generate`, then `db-check --remove-superseded`); a refused rewrite |
| tomls | `wrangler{,.staging}.toml` | the same | keyed three-way merge: 1.0's text and comments, the app's values, added keys and `[[…]]` blocks (keyed by binding/name), 1.0's new keys kept (`NO_INDEX`, `EMAIL_SENDER`) | a key both changed (app's kept); a removed key 1.0 still has; `types` (regenerate `worker-configuration.d.ts`) |
| dev-vars | `.dev.vars.example` | the same | the same merge, dotenv | always `local-dev-vars` (the untracked `.dev.vars`, `APP_DATABASE_URL` user, 1.0's new keys) |
| config | edited config files with a scaffold home | the same | `package.json` deps/scripts added; a file the kit did not change since the pin taken whole | version changes, other keys; `install`; a proposal otherwise |
| brand | `useAppInfo.ts`, `login-panel.ts`, `dev-accounts.ts`, `LogoMark.tsx`, `LoginArt.tsx`, `.login-art*` in `index.css`, `public/{logo,favicon}.svg` | `src/brand.ts`, `ui/brand/{index.ts,BrandMark.tsx,LoginArt.tsx}`, `ui/index.css`, `public/` | values set in the parsed object (`oxc-parser`), the mark's body, the drawing, the rules | edits beyond a value (with the diff); `name-sources` (the name differs between `useAppInfo`, `config.ts`'s default and the tomls' `APP_NAME`); `tests` (scaffold tests pinning the bundled name/tagline); a planted slug not the app's |
| theme | `shared/theme-tokens.css`, `ui/index.css` token blocks, `index.html`, `theme-init.js` | `theme-tokens.css`, `ui/theme.css`, `ui/index.css`, same | declaration-level merge under `rocketflare-light/-dark`; the app's own rules appended to `index.css`; `index.html`/`theme-init.js` whole when the kit's side is unchanged | a rule 1.0 moved to kit-ui; other files naming `<slug>-light/-dark` |
| runtime-names | `apps/cli/src/config.ts`, `apps/cli/package.json` `bin`, `api/utils/core/hash.ts` | `apps/cli/src/cli.ts` `NAMES`, `apps/cli/package.json` | `envPrefix`, `configDir`, `bin` | an API-key prefix that differs; edits beyond the names |
| hooks | `.claude/settings.json` | the same (kit hooks on `packages/kit-tools/bin/{guard,update-check}.mjs`) | the app's own hooks (not the old kit-guard/update-check), other settings deep-merged | a hook whose `scripts/` target 1.0 lacks; a kit hook the app removed; a setting both changed |
| ci | `.github/workflows/*` | the same | a workflow the app edited and the kit did not | edited on both sides (both diffs), deleted by the app; an own workflow running a missing script |
| assembly | `app.ts`, `app-ui.ts`, `app-schema.ts`, `packages/shared/src/{app,units}.ts`, `apps/cli/src/app.ts` | the same | whole when the kit's side is unchanged; else added imports, `export *` and array entries | a proposal when the edit is more than registrations; an entry the app removed |
| provenance | `.rocketflare.json` | the same | names and `replanted` verified; `defaultPlugins`, `history`, `guard`; `localEdits` → `ownership` (`convertLocalEdits`, each path placed by the kit's moves) | each converted patch record (re-make the edit with `kit:own`); a removed optional feature; unknown keys |
| own | files the inventory classes `own` | the same paths | bytes and mode; a link only inside the tree | a path 1.0 uses (never overwritten); inside a sealed package |

**Measured.** Fixture tests (`apps/web/tests/kit-only/replant-carry{,-seams}.test.ts`, 25 tests on
`fixtures/replant-carry.ts`: 0.51.4's real texts of the files the carries read and this branch's
HEAD texts, both from git; the 0.x copy renamed with the pin's own rename library): plan 1.3 s,
apply 2.2 s, re-apply 0.2 s at a low load; 2–6 s each at a load average of 13–17; setup 5 s.
A real run: a clone of this branch tagged 1.0.0 with its manifest regenerated (2,945 files); a
copy from 0.51.4 renamed as that tag's `kit.yml` does (`my-app`), then edited by hand (name and
tagline, primary colour, a toml var and an R2 binding in both tomls, a `.dev.vars.example` key,
CLI env prefix, config folder and bin, an `orders` domain registered in `app.ts`, `app-schema.ts`
and `packages/shared/src/app.ts` with one table and its migration from 0.51.4's `db:generate`).
`check` 1.7 s; `plant --apply --install` 18.9 s; `carry` plan 3.2 s; `--apply` 3.7 s, 12 commits
(21 file writes: migrations 8 — 1.0's 0046–0048 removed, the app's 0046 written, 95 files carried
with 1,677 role references; tomls 2; dev-vars 1; brand 1; theme 1; runtime-names 2; assembly 3;
own 3), 5 items; again 0.17 s, nothing written. The copy's index, status and refs were identical
before and after. In the worktree: `pnpm install` green, `kit:verify` clean (1,628 files, 13
packages), `pnpm lint` green (485 files), typecheck one error, TS2307 on the own domain's
`@my-app/shared/orders/index` import (seen by `apps/web` and `apps/evals`), the import the rewrite
step fixes. `theme-names` passes; `wrangler-parity` fails only on that import and passes once it
is rewritten; `runtime-names` fails one test pinning the bundled name (`tests` item); kit-ui's
`theme-toggle` and `theme-fallback` pass; `brand-pins` fails 5 on the bundled tagline (`tests`
item). kit-tools' `brand-look` (sealed, not in an app's gate) fails 3: a single hand-set primary
at another hue breaks its one-hue palette rule.

**Not built.** The relocation of own files under `apps/web/src/<slug>/` (R10) and their import
rewrite (R2) run after; `db:generate` stays an item (it needs a database); plugin surfaces are
R8's. **Not verified:** a copy with plugins installed, edited guidance, a `[[…]]` block keyed by
position, a copy whose 0.x brand files were edited beyond their values, and any private copy.

## As built: R7, the item loop, the skill and the guide

**Built.** `scripts/replant/next.mjs`, `next-done.mjs` (`done`), `finish.mjs`, with
`next-lib.mjs` (intake, order, rendering helpers), `next-skill.mjs` (placing and removing the
skill) and `finish-lib.mjs` (the report); `.claude/skills/rf-replant/` (`SKILL.md`, `loop.md`,
`seams.md`) and `docs/REPLANT.md`, all `kitOnly`. `plant` places the skill once the tree is planted.
The 0.x refusal is `replantGuide()` in `scripts/lib/replant.mjs` and kit-tools' upgrade library
(`REPLANT_GUIDE` removed), from the provenance file; the update check's 1.0 line and the
`rf-upgrade` skill's 0.x paragraph say the same in one sentence each. Tests:
`apps/web/tests/kit-only/replant-loop.test.ts` (13, about 20 s) and new cases in
`upgrade-replant.test.ts` (38 in all, against the real 0.52.2 and 0.52.3 upgraders).

**Decisions.**

- `done` is its own command, not a flag of `next`: it is the one step that commits and runs
  checks; `next` stays a read that only marks an item `doing`.
- The inventory's `edited` files and the rewriter's `rewrite.json` are not in the state when the
  loop starts. `next` takes them in, keeping their ids (`edited-<hex>`, `<kind>-<hex>`), minus
  what a carry covered.
- The order, with its reasons, heads `next-lib.mjs`: steps not run (carry → guidance → tests →
  rewrite, whose uncommitted writes are the item `phase:rewrite`) → carry leftovers → imports,
  each after the sealed edit it depends on → scaffold edits (three-way proposal beside the state)
  → sealed edits by package order, then retired files → tests → guidance → `main`'s later commits
  → any other kind → `db:generate` last.
- Deferred and owner items are empty commits (`Replant-Deferred`, `Replant-Owner`, the reason in
  the body); `Replant-Rung` records the rung. The loop rebuilds from the branch alone.
- The skill reaches the worktree through `info/exclude` (git's per-repository ignore file, in the
  common git dir, never committed); the copy's own checkout has no such folder.
- The report is `docs/app/replant-<version>.md` (Part 7.4), with placeholders instead of this
  machine's paths; `finish` prints the real ones.

**The rehearsal** (a clone of this branch stamped 1.0.0; a copy from 0.51.4 renamed `acme`, eight
hand edits, an own `orders` domain with a helper in a folder 1.0 empties, own text in
`apps/web/src/ui/CLAUDE.md`; then a commit on the copy's `main` mid-loop). The refusal's commands
were run as printed (`git clone --branch 1.0.0 …`, `pnpm install`, `check`), and the workbench was
that clone. Measured: `check` 1.7 s, `inventory` 4.8 s, `plant --apply --install` 14.6 s, the
carries, guidance, tests and rewrite under 10 s each; 12 items; `finish` 46 s (the gate 42 s,
2,232 tests). From `check` to the last `done`, 223 s of wall clock, the agent's reading included.
Then, on the planted app: `kit:verify` clean, typecheck, lint and `pnpm gate` green (37 s, on its
own test database, dropped by name after). The hand-over commands, run on the scratch copy: its
`main` fast-forwarded to 1.0.0.

| Item | Rung | How |
| --- | --- | --- |
| `edited-450058a3ed` google provider | obsolete | 1.0 already sends the secret in the body |
| `edited-42b33d9b15` security headers | seam | `NO_INDEX = "true"` in `wrangler.toml` |
| `edited-896b9e9f56` + its import | move | `orderNumber` to an app file (then into the domain, below) |
| `edited-f9be2e2fa3` body limit | copy-out | `kit-core/src/http/middleware/body-limit.ts`, cap raised |
| `edited-24afa4253a` EmptyState | patch | kit-ui patched (private module: copy-out refused) |
| `edited-3a05c8cb75` health route | scaffold | the clean three-way proposal |
| `test-eeb75a26a1` health test | — | 1.0's test + `region` + the app's 2 MB cap |
| `main:…` count route | — | its commit applied as a patch in the worktree (`git apply --3way`) |
| `.dev.vars`, `db:generate` | — | nothing to copy; `0046_replant`, the FK drop taken out |

Eject was not exercised (the owner's); the owner path is in the tests.

**What failed or was unclear, and what changed.**

1. **The dispatcher ran nothing, exit 0**, when started through a symlinked path (macOS `/tmp`):
   it compared `argv[1]` with its own path as spelled. `scripts/replant.mjs`, `db-check.mjs`,
   `parity.mjs` and `carry-migrations.mjs` now compare real paths (`isEntry` in `common.mjs`).
2. **The rewriter never rewrote the own files** the own-files carry had just written raw (it took
   them for files edited since its last run), and a moved own file left its old copy behind.
   `rewrite.mjs` (R2's) now rewrites a file still holding the copy's bytes and removes the old
   path of a moved one.
3. **Order**: with the import of a moved name unresolved, every test file whose module graph
   reached it failed, so items before it could not be proved by a test. Imports and the sealed
   edits they depend on now come straight after the carry leftovers.
4. **The gate failed in `finish`** on the unit boundary: the moved helpers sat under
   `apps/web/src/acme/` and the `orders` domain imported them. `next` now names the importer's
   domain as the home when the importer is a domain's, and `loop.md` says why. **For R10/R2:** the
   rewriter's `moveTo` and the relocation of own files from emptied folders should do the same.
5. `next --id` refused while another item was `doing` with nothing written (a `main` item arrived
   after the database item was taken); it now puts that item back.
6. The scaffold step said to run `rewrite --also` always; only needed when the app's change
   touched imports. The `main` step read the copy's checkout; it now reads the worktree.
   `db:generate` needs no database (the text said `dev:db:up` first). `finish` checks the install
   left the tree clean, and lists commits that carry no item. The hand-over's `refresh` needed
   `--apply`.
7. **The inventory's "Agent items (estimate)" said 2; the loop had 12.** The skill tells the agent
   to state the sum of edited files, changed tests and guidance instead. R1 may want to fix the row.

**Not verified.** A real app; a copy with installed plugins (R8); eject; a conflicting scaffold
merge; an import kind other than `app-added-to-kit-module` in a real run; `finish` against a
failing install; the Claude Code session itself following the skill (the rehearsal ran the
commands as the skill prescribes, by hand). 0.52.3 copies refuse 1.0.0 with their own older text
(pointing at §18 of `docs/plans/hybrid-kit-1-0.md`): only 0.44–0.52.2 copies, and 0.52.3 aimed at a
branch, print the new one, so §18 should point at `docs/REPLANT.md`.

**For the dress rehearsal and the pilot.** Run from a workbench clone at the tag, with the copy on
a clean `main`. Expect the gate to find what the loop's per-item checks cannot (the unit boundary
here); budget a fix commit after `finish` refuses. Close items one at a time with their tests:
a sealed edit's proof is often a later test item, and `loop.md` says to name that link in the note.

---

## As built: R8, the copy's plugins

`node scripts/replant.mjs plugins <worktree> [--apply] [--check] [--json] [--plugin-source <dir>]…`
(`scripts/replant/plugins.mjs`, the decisions in `plugins-lib.mjs`). It runs after the carries,
the rewrite and the guidance, reads the copy through git at the branch point and the inventory's
classification of each plugin file, and writes only in the worktree.

| The copy's plugin | What the step does on the 1.0 tree | Items |
|---|---|---|
| The kit's reference plugin (`example-feature`) | Nothing: 1.0's package is the plant's (kept, or removed with the example when the copy had removed it) | `plugin-example-edit` for each copy edit, naming its 1.0 home |
| A published plugin, unedited | Its tree at the same paths; each file as 1.0's `plugin add` writes the release (the release text through 1.0's rename, read from the `--plugin-source` clone at the recorded commit), so `plugin upgrade` sees no edit; barrel lines by the plugin command's `addBarrelLine`; the surface record as the copy had it | `plugin-test-order` (deferred) when a server test needs the plugin API first |
| A published plugin, edited | The same, but an edited file keeps the copy's bytes with the names 0.x's rename gave the app given back (`@<slug>/…`, `<slug>-light`/`-dark`, the other fixed names) | `plugin-edit` (deferred) per file, its diff under `.upgrade/replant-<v>/plugins/<id>/` |
| A published plugin with no clone given | Its tree from the copy's bytes with the names given back | one `plugin-not-compared` |
| A published plugin later released as a package | The tree, as above; the move is left to 1.0's command | `plugin-package-major` (deferred) with `pnpm plugin upgrade <id> --to <v>` |
| The app's own plugin | Its tree through the import rewriter (`planRewrite({ plugins })`), the surface recorded `appOwned: true` | `plugin-rewrite` for what the rewriter could not place |

Origin is one rule, `pluginOrigin` in `classify.mjs`, read by the inventory too: the kit's when
the pin's manifest lists the id or its repository is the kit's; the app's own when `source.repo`
is absent, `local`, `.`, or one of the copy's own remotes (0.51's `plugin add` recorded an app's
own plugin with its repository like any other, so the old "no repository" test never fired);
else published. Reconciled with the other steps: the inventory never classes a plugin file `own`,
so `carry`'s `own` seam takes none; `rewrite` skips plugin files; `guidance` carries a plugin's
guidance whole and this step gives its names back when the guidance step left the text as the
copy had it; the theme seam leaves plugin files out of its `other-files` leftover. After the
writes, once the worktree is installed with the plugins' dependencies (else it says to run
`pnpm install`, commit the lock, and run `--check`): `plugin check --json` (a failure is an
item, warnings recorded per plugin) and a `db:generate` probe whose output is thrown away (a
statement on a carried plugin's table is a `plugin-tables` item; the kit's own statements are the
database step's), both in `.upgrade/replant-<v>/plugins.json`.

**The test-order line.** A 0.x plugin tree imports the plugin API (`@/plugins/api/peers`), which
imports the server barrel. 0.x's test kit imported the app before a test file's own imports;
1.0's loads it only when a test asks. A plugin test whose first import enters the plugin's code
makes the barrel capture the plugin's entry unfinished, and with the shared module registry every
later test file fails (`UnitListError`; 27–91 failures in the real run before the fix). The step
puts `import '@/plugins/api/peers'` first in each server-side test file that leaves its tests
folder. It cannot be `import '@/plugins/server'` (a plugin may not import the barrel,
`tests/config/plugins.test.ts`), nor a line in the setup file (`vi.mock` tests then fail). This is
a gap in 1.0's test kit as much as in the replant: a 0.x tree plugin installed into 1.0 without
the replant meets it too.

**Measured.** Fixture tests (`apps/web/tests/kit-only/replant-plugins.test.ts`, 18 tests, about
10 s): a tiny kit at 0.51 (barrels, the reference plugin as a tree) and 1.0 (the reference plugin
a package), a fixture plugin repository (two plugins released as trees, one later as a package),
a copy that removed the reference plugin, installed both (one file edited) and wrote one of its
own across the three trees; `plant`, `carry`, `rewrite`, then `plugins --apply`: files once at
their paths, bytes, barrels, records, items exact, unit boundary checks clean, a second run
commits nothing, the copy's checkout byte-for-byte as before.

A real run (scratch, deleted after): a copy renamed from tag 0.51.4 (`bramble`) with analytics
3.18.0 and web-knowledge 3.18.0 installed from the public plugins repository, one analytics file
edited, an app-owned `notes` plugin across the three trees with a table and its migration;
replanted onto this branch tagged 1.0.0. The steps before the plugins took 28–31 s; `plugins
--apply` 7–11 s (load average 13–20), four commits (example-feature 0 files; analytics 88 files, 2 items: the edit and 14
test files; web-knowledge 35 files written by this step and 28 by guidance, 63 in all, every one
as 1.0's `plugin add` writes the release, 1 item: 3 test files; notes 9 files, `appOwned`, 0
items); a second run nothing. After `pnpm install`, `--check` 8–12 s: `plugin check` no failures
(warnings: analytics 7, web-knowledge 4, notes 24), the probe 0 statements on a plugin table and
10 on the kit's own (the database step's). With the database step's migration the worktree's
`pnpm gate` passed (api 357 passed, 1 skipped; the other web projects 1,581 passed, 4 skipped;
cli, evals and build green). One earlier gate run failed a single analytics test on its 5 s
timeout under a load average of 20 (its file took 15.8 s; alone 3.8 s for all ten tests). `plugin remove web-knowledge --apply` left a clean tree (63 files deleted, the
barrels and manifest edited; lint, typecheck and `plugin check` green). `plugin upgrade
web-knowledge --to 4.0.0` against a scratch repository releasing it as a package refused as
designed, listing only the 3 test files carrying the test-order line as edits.

**Not verified.** A real published plugin released as a package (none exists yet: the
`plugin-package-major` item and the refusal were exercised on scratch repositories only); a
plugin installed with `--local` (it is a `plugin-unrecorded` item, never carried); a copy whose
plugin edits touch its barrels' halves beyond the lines; the commercial plugins and any private
copy. **Found in 1.0, outside the slice:** `plugin upgrade` on an `appOwned` tree surface ignores
the flag and reports "no reachable source" (exit 3) instead of saying it is the app's own.

## As built: R9, the dress rehearsal

**Recipe** (scratch, deleted after; macOS, Node 26, Postgres 17 in Docker). A copy cut at the
0.50.0 tag and renamed (`harbor-ops`), brought to 0.51.4 by its own `kit:upgrade`, then built up
to a middle-to-heavy copy: two own areas (`shipments`, a table, routes, a page, a job, a daily
cron, an agent with its prompt, a tool, an event handler, a CLI command; `projects`, already a
domain with `dependsOn`), the analytics and web-knowledge plugins from the public repository (one
analytics file edited) and an app-owned plugin (`berths`) across the three trees, and kit edits in
every class of Part 3.4: brand, theme, both tomls, permissions (a member cell), the nav, a nav
badge, a user-menu entry, scaffold routes and pages, kit services (chunking, the knowledge
structure), three behaviour changes (members read their own activity, a security header, a
scheduled task), two restyled kit-ui components and a column on `tenants`; eight changed kit
tests, 15,000 characters of own guidance (root and nested CLAUDE.md, a rule, a skill), a seeded
database in its own container, and one commit on `main` mid-loop. The replant was run literally
from the 1.0.0 workbench's refusal: phases 0–3, the loop by `next`/`done`, `refresh`, the
database step on a restored dump of the seeded database, `finish`, the hand-over in the copy's
own checkout, and a rollback.

**Counts.** Inventory: 1,851 tracked files; 47 edited kit files (code by its 1.0 home: scaffold
26, sealed 16, gone 2; three configuration files), 8 changed kit tests (6 package-homed, 2
app-homed), 5 guidance files with the app's text (15,231 characters own), plugin files edited 1,
identical 218, own 10 with `--plugin-source` (without it 188 "not compared" and the edit missed).
The old estimate said 24 (25 with the clone); the new one says 57 (47 + 8 + 1 guidance review + 1
plugin edit), imports on top. The loop: 79 agent items (carry leftovers 11, imports 18, scaffold
edits 17, sealed edits 16, gone 2, tests 6, guidance 4, main 2, plugin 3 of which 2 were the
test-order items since removed); 42 closed by a commit with a change, 31 settled by another item's
change or `--nothing`, 6 deferred or set aside and closed later. Rungs on sealed and gone edits:
obsolete 3, seam 10, move 2, patch 3 (kit-core, kit-ui, kit-ai), copy-out 0, eject 0. Scaffold
edits: 11 three-way, 3 to a seam, 1 moved. Own tests: 15 in 6 files and 2 own blocks before; all
present after (shipments api 5, ui 2, cli 1, projects 7, berths 1, the activity block, the nav
block re-made by hand after D3, traces 1).

**Time.** Refusal to plant 1 min (check 1 s, inventory 3.7 s, plant with install 15.5 s), carry
4 s, guidance, tests and rewrite 1.5 min, plugins 13 s: the scripted phases about six minutes
with the reading. The loop 21 minutes of one agent (most of it the shipments domain conversion,
D10, and the import items around it); the database step 5 minutes; `finish` five runs, 10
minutes, each failure a kit test the loop had not run (D20–D22, K2–K5), the passing run 95 s.
By item kind: a carry leftover or an import item under a minute; a three-way scaffold item 1–2
minutes; a seam 2–4; a patch 3–5 with its package's tests; the domain conversion 8.

**Acceptance (§7.4).** `kit:verify` clean; `finish`'s gate green; after the hand-over the copy's
own checkout's `pnpm gate` green once its pre-replant test database was dropped (D23). `plugin
check` exit 0 for each plugin (warnings only); the plugins' tests 157 passed. Parity on the
restored dump: every row count, tenant count, policy and role attribute equal, grants equal but
for D19's artefacts (fixed). Isolation held as `rocketflare_app`. The replanted app served on a
spare port with a 200 from each own domain; the rollback (`ALTER ROLE … RENAME`) ran the 0.51.4
Worker against the migrated database.

**Fixed in this slice** (each with a fixture test in `apps/web/tests/kit-only/replant-*.test.ts`):
an own file in a folder 1.0 empties goes into the domain that imports it, through `moveTo` and the
rewriter's relocation (`maps.mjs` `inDomain`/`homeDomains`, a contract into
`packages/shared/src/<domain>/`); the inventory's estimate counts what the loop takes in (edited
files, changed tests, guidance to review, plugin edits: 57 against 61 non-import items); the
symlinked-path entry guards (`isEntry`) in `rewrite.mjs` and `inventory.mjs`; `next` offers the
plugins phase (D6) and names `--plugin-source`; guidance never points own text at a sealed
internal file (D2); the tests step keeps an own block of a dropped kit test (D3) and makes an item
for extracted tests whose helpers moved (D13); `done` takes a seam or move close that changes
other files (D12) and counts a renamed path as changed (D11); `next` names a main change's file
where the rewrite or an item moved it (D18); parity reads a NULL ACL as the owner's default (D19);
the brand carry's `tests` leftover names only the art pin (the name and tagline tests read
`BRAND` since the polish commits); the writing commands take the worktree's tree lock; the
hand-over says to install and drop the old test database (N9, D23). Removed: the barrel-first
test-order line and its `plugin-test-order` item (the polish commits fix the order in 1.0).

**Open, for the loop** (in the skill and guide, not tooling): D5/D16 provenance-patch items
duplicating sealed edits; D7 false app-added items for barrel re-exports; D8/D9/D10/D15 `--also`
links too little for a domain conversion; D14 tests before the database item; D17 own paths in
carried guidance; D20 a newly patched package's tests; D21 the roles table; D22 a scaffold route's
conformance suite and role pins.

**Kit and scaffold items** (1.0, outside the slice): K1 the test kit has no CLI helpers; K2
kit-core's `config-builder.test.ts` pins `AppConfig` to the kit's four slices; K3 the fallback
flare fails its own contrast floor on a hue-only rebrand; K4 kit-core's tests read the app's
`@/kit` composition and pin default cells; K5 `ROLE_PINS_WRITE=1` rewrites the pins file's
escapes; `check-ui-bundle.mjs` and `design-lint.mjs` have the symlinked-entry bug; N4 the units'
`public-functions.json` is regenerated by no step; F-R10 one slug-named domain cannot hold an
app's registrations (job types, mounts and query keys take the domain's id, and a domain imports
only its own folder), so a feature becomes its own domain.

**Part 9.3 seams the copy hit:** CLI test helpers (K1, about 60 lines copied into the app), a
column on a kit table (a kit-core patch), a component restyle (a kit-ui patch), a behaviour change
in a scaffold route against its conformance suite (the whole suite taken out of the app's run, its
intent kept in an app test), the role pins (re-recorded in the patch).

**Not exercised:** `TENANT_SCOPE_MODE=enforce`; Neon (local Postgres only); a staging deploy; a
plugin release newer than the copy's, or a published plugin released as a package; copy-out and
eject; `--owner` questions answered; a second checkout or CI of the copy after the hand-over.

## As built: Stage 3, the replant loop's gaps

The four loop gaps the dress rehearsal left (R9's "Open, for the loop": D5/D16, D7, D14, D20–D22,
N4), closed before the pilot's loop (`hybrid-kit-1-0-finish.md` Stage 3), and the 1.0-side lessons
of the pilot app's real 0.x upgrade checked against the replant's carries. Each with a fixture
test in `apps/web/tests/kit-only/replant-*.test.ts` that fails before the change.

**Built.**

- **`done` runs the kit tests an item brings into the gate** (D20–D22).
  `scripts/replant/item-tests.mjs` selects them from data the kit already has: the gate tiers'
  rule (a package's tests are the app's once it is patched or ejected, `ownership` against HEAD's
  `.rocketflare.json`) and `scripts/lib/test-homes.mjs`'s `CONFORMANCE` and `SCAFFOLD` lists. A
  package's first patch or eject, or a change to its patch: every test of that package
  (`tests/api`, `tests/config`, `tests/ui`; `cli` and `evals` through their apps). A role cell
  (`src/kit.ts`, `APP_ROLES`): the roles suites, the roles table test, and every collected
  package's role pins (its tests that read a `__pins__` folder). A scaffold route
  (`apps/web/src/api/routes/**`): the route conformance suite and those pins. A stylesheet: the
  theme floors. `done` refuses while they fail; `--tests-failing "<reason>"` closes anyway, the
  reason in the commit (`Replant-Tests-Failing`) and in the report's "Closed with kit tests
  failing". The override is for a failure that waits on another open item (K2: kit-core's
  `config-builder.test.ts` waits on the item that adds the app's config slice); `finish`'s gate
  runs everything again. Tests: `replant-loop.test.ts` "the kit tests an item brings into the gate"
  (selection over a world with every kind; refusal, override and pass through `done` with a `pnpm`
  that records its calls).
- **One item per recorded edit** (D5/D16). The provenance carry makes no `patch:<path>` leftover
  for a path the inventory classed edited (the patch record stays; the note names the item);
  `next`'s intake reads the copy's `localEdits` at the branch point and puts the reason and kind
  on the edited item (`source.recorded`), which `next` prints with what to do with the patch
  record when the item closes at another rung. A recorded entry the inventory did not find edited
  keeps its leftover, now with the reason. Tests: `replant-carry-seams.test.ts` (provenance),
  `replant-loop.test.ts` ("an edit the copy recorded in localEdits").
- **No item for a barrel re-export** (D7). The rewriter follows a name the copy's kit barrel only
  re-exports (`export { x } from '<own module>'`, `export *`) to the own module that declares and
  exports it, and imports it from where that module is in the 1.0 tree. Test:
  `replant-rewrite.test.ts` "a kit barrel that re-exports an own module" (the exact item list
  holds: no item for it).
- **`public-functions.json`** (N4): `done` runs the worktree's `unit-doors.mjs` before its checks
  at every close (a tree that does not parse yet is said and skipped), so each item's commit
  leaves it current; `finish` runs it once more before `kit:verify` and commits a change on its own
  (`Replant-Phase: finish-units`). Test: `replant-loop.test.ts` "the units' public functions".
- **From the pilot app's 0.x upgrade:**
  - *`[vars]`*: the toml merge took 1.0's value for a var the app had left at the pin's (a kit
    default tagline would have become 1.0's) and seeded 1.0's value for one the app removed.
    `mergeKeyed` takes `appValues`; the toml carry passes `[vars]`: the app's value is held
    (`held`), a removed var stays removed (an item when 1.0 changed it).
  - *crons*: the app's crons were already carried (its own and its plugins'). One the app moved
    (the kit sweep from :16 to :15) would have failed `units.test.ts`, because sealed kit-agents
    schedules on `16 * * * *` (`packages/kit-agents/src/unit.ts`); the carry puts 1.0's line back
    beside the app's and leaves an item. Nothing in the replant hard-codes `16 * * * *`.
  - *test ports*: not carried before (the compose file and `.env.test` were scaffold edits, worked
    by hand). The dev-vars carry now moves 1.0's `docker-compose.test.yml` and `.env.test` to the
    app's test Postgres and proxy ports (covering the edited item when the ports were the app's
    only change), and leaves an item to name them in the app's `CLAUDE.md`. The dev database's
    port is chosen by `dev:db:up` and lives in the untracked `.dev.vars`, copied by hand.
  - *an unrecorded kit edit*: classed `edited` already (the inventory diffs against the pin);
    pinned by an assertion in `replant-inventory.test.ts`.

**Measured** (this kit's tree, Postgres 17 in Docker, macOS): the selection on this repository,
read as an app, gives kit-core's first patch 127 files (1,886 tests, 18.7 s); a role cell six
files (515 tests, 10.6 s); a scaffold route the route conformance suite (318 tests, 8.8 s). The
replant's kit-only tests: 13 files, 215 tests, about 50 s together; `replant-loop.test.ts` 19
tests in about 25 s.

**Written up, not built: mid-loop tests on the carried 0.x schema** (D14). Until the database
item, the worktree's test database is built from `apps/web/migrations` as carried, so a test that
reads a column 1.0 added answers 500. A clean fix needs a decision:

- `pnpm db:generate --name replant` early writes a provisional migration, but it also rewrites
  `meta/_journal.json` and adds a snapshot, both tracked: `done` (`git add -A`) would commit them
  into whichever item closes next, and `next` refuses them as changes belonging to no item. An
  `info/exclude` line cannot hide a change to a tracked file.
- Generated mid-loop, the migration diffs a schema the app has not finished composing: a column
  the app added to a kit table is not there until its patch item, so the provisional migration
  drops it. Harmless on the test database, wrong if ever committed; the final one must be
  generated afresh, and the test database (whose migrations table has the provisional entry) be
  dropped by name each time it is regenerated.
- Options: (a) a loop step that keeps the provisional migration on a stash-like side branch and
  applies it only for test runs (`done`'s test run and the agent's), with `skip-worktree` on the
  journal; (b) the test harness given a "replant" mode that, after the migrations, pushes the
  composed schema's additive difference (drizzle-kit `push` semantics, additive only); (c) keep
  the workaround (generate, test, take it out, drop the test database). (b) touches the test kit
  (sealed, shipped to apps); (a) is replant-only. Recommended: (a), decided with the owner before
  the pilot's loop reaches a test that needs a 1.0 column.

The workaround in `loop.md` is now exact about it (take the generated files out before `done`,
drop the worktree's test database by name).

**Not verified.** A rehearsal with these changes (the gate runs `finish` needs is not measured
again); `done`'s test run against a real worktree's api suites (the tests use a recording `pnpm`);
the `cli` and `evals` kinds of a patched package (selected, never run here); the ports carry on a
copy whose compose file differs from the kit's beyond the ports; the kit guidance that names
:5433 in a copy on other ports (KIT.md, `.claude/rules/kit/testing.md` are the kit's: a port in
the app's names for the rename and the upgrader is a kit-wide question, not the replant's).

## As built: pilot findings

The first real replant (the pilot) and the inventory taken over nine more 0.51.4 copies found
defects in the replant's tooling. Each fix has a fixture test in
`apps/web/tests/kit-only/replant-*.test.ts` (or `packages/kit-tools/tests/config/own.test.ts`)
that fails before it.

**Built.**

- *In-flight upgrade* (K1): the inventory's MID-UPGRADE used its own test and read an empty
  `.upgrade/decisions/` as an upgrade in flight. It now calls `check`'s predicate
  (`upgradeInFlight`, moved to `common.mjs`).
- *The rewriter* (K2, K9–K11, defect 6): a moved own file's relative imports of kit files are
  re-pointed from its new place; one import item per line and kind, not per name; `done --also`
  takes an item that is linked, shares a path, or whose paths the change touched; an import item
  closes by a change to the file its specifier resolves to; a kit script that moved is `moved`
  (naming its new path), not `gone`. `placeOwn` treats a kit folder keeping fewer than
  `EMPTIED_SHARE` (one in ten) of the files directly in it as emptied (54 to 109 own files per copy
  had stayed beside the two 1.0 kept).
- *The 1.0 homes* (defect 2): the layout base (the parent of the commit making kit-core's
  manifest) already holds kit-ui's hooks and kit-core's permissions in `packages/`; a pin path git
  followed there is now taken as placed and followed through git's renames to the target, and a
  kit example plugin's file is looked for in its 1.0 package. `useNavBadges`, `member-ability` and
  the example-feature files have their homes again (`MAPS_FORMAT` 3).
- *Carries* (K3–K7, defect 4, minors): a surface whose anchor file the app has is kept, not
  removed; no item for a `package.json` field at an earlier release's value, a JSON file whose only
  change is `$schema`, test files whose only change is the test ports, or an assembly whose only
  lost registrations are the examples; a brand leftover stands for the edited item. `LogoMark.tsx`
  is the brand carry's and `ThemeToggle.tsx` the theme carry's (a copy that renamed its themes
  names them there; the theme seam reads the app's side with that prefix). A seam that writes
  nothing is recorded in the next commit, not an empty one. A patch record converted from
  `localEdits` gets the tsconfig includes and Biome skips `kit:own` writes.
- *The inventory* (defects 3, 5, minor): a kit file whose changed lines are all comments is
  identical (`via: 'comments'`, its diff kept); an own file at a path an earlier release had is
  marked `formerKit` (its last release, whether its text is a release's) and is one `former-kit`
  item after the carries, still carried until dropped; edits to plugins with their own repository
  are counted apart (`pluginsDeferred`).
- *Guidance* (K14–K16, minor): a size split proposes only subfolders whose `CLAUDE.md` loads;
  ports and the app's domain are normalised before comparing with the kit's text; a kit-skill
  edit's item says the parked text is no longer loaded and where an agent still reads it; the plan
  says installed plugins' guidance is written before the plugins step.
- *The loop* (K8, K12, defect 7, minors): the database item comes right after the carries unless an
  open item edits a kit table (then last, with the reason tests may fail until it — the D14
  workaround is only needed in that case); known 0.x edits a 1.0 API made obsolete
  (`known-obsolete.mjs`) and the public forms of known kit-internal helpers (`public-forms.mjs`,
  every cited ledger row checked public) are data beside the ladder; `done --nothing` takes the
  git-ignored `.dev.vars` item; the recorded-edit hint sees a saved patch; a `src/kit.ts` change
  runs the roles suites only when a line about roles changed.
- *`kit:own release`*: a patched file put back to the release's bytes (`git checkout --
  packages/<pkg>` before the patch was committed) is not an edit the patch lacks (porting note
  `own-release-checked-out-patch`).

**Not built: seam candidates for 1.0.** An app has no way to extend a kit skill: an `rf-*` skill
is replaced whole, so text the app added (the pilot's "production only" in the provisioning skill)
can only go to the app's `CLAUDE.md`, a rule in `.claude/rules/app/`, or a skill of its own, which
an agent running the kit skill may not read. Also seen: app-declared Worker secrets, and the kit's
var helpers (`optionalBoolean`, `blankAsUnset`) an app's config slice wants.

**Measured:** the replant's kit-only tests, 14 files, 279 tests, about 40 s together. On real
copies: one copy's edited files 157 → 145 (comment-only), one copy's three former-kit tests found,
two copies' `useNavBadges` and example-feature homes resolved.
