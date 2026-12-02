# Rocketflare 1.0, Phase A step 9: the guidance split

The working design for step 9 of `hybrid-kit-1-0.md` (§13, and the question §22 adds: who owns
`docs/CONCEPTS.md`, `SETUP.md`, `docs/DEPLOY.md` and the rules files). Written 2026-12-02 from a
read of `kit/1.0-phase-a` at `84f973fb`.

**Guidance** is what a coding agent loads: the root `CLAUDE.md` / `AGENTS.md`, the per-directory
`CLAUDE.md` files, `.claude/rules/**`, the skills under `.claude/skills/`, and the hooks in
`.claude/settings.json`. The kit's prose documents (`docs/*.md`, `SETUP.md`) are not loaded
automatically, but agents are told to read and update them, so they are part of the question.

**The problem.** Copies edit these files heavily, and the kit keeps changing the same files, so
every upgrade is a merge in prose. **The goal:** every guidance file has one owner. Kit text is
replaced whole on upgrade; app text is never touched by an upgrade; a copy's agent still loads
both.

**Paths** are relative to the repository root. **The copies** measured are the nine private
copies kept for this purpose; none is named. They are numbered by how many commits of their own
they carry, 1 being the busiest.

---

## 1. Measured facts

### 1.1 How Claude Code loads guidance

Checked against `code.claude.com/docs/en/memory` and `/settings` on 2026-12-02. Quoted where a
design decision rests on the sentence.

| Claim | What the documentation says |
|---|---|
| `@path` imports | "Relative paths resolve relative to the file containing the import, not the working directory. Imported files can recursively import other files, with a maximum depth of **four** hops." (The brief said five; it is four. The split uses one.) |
| Imports in code | "Import parsing skips Markdown code spans and fenced code blocks." A path in backticks is not imported. |
| Subdirectory files | "Claude Code loads each one once Claude reads, writes, or edits another file in that subdirectory." Reading includes `cat`/`head` on a single file. |
| An import in a subdirectory file | The per-file size limit "applies to … `CLAUDE.md` and `CLAUDE.local.md` in a subdirectory …, and the files they import with `@path`", and "Each CLAUDE.md, rules file, and `@path` import counts as a separate file." So an import of an on-demand file loads with it, and **is capped on its own**, not summed with its importer. |
| The cap | 40,000 characters per file on a 200K-context window; 150,000 on a 1M window for current models. Over it, "Claude receives only the start of it". |
| Imports do not save context | "imported files load together with the CLAUDE.md that imports them." |
| HTML comments | "Block-level HTML comments … are stripped before the content is injected into Claude's context." |
| Rules in subdirectories | "All `.md` files are discovered recursively, so you can organize rules into subdirectories like `frontend/` or `backend/`." |
| A rule's `paths` | "Each pattern is relative to the rule's base directory: Project rules: the directory that contains the rule's `.claude` folder." So `.claude/rules/kit/ui.md` matches `apps/web/src/ui/**` exactly as `.claude/rules/ui.md` did. |
| Rules without `paths` | "loaded at launch with the same priority as `.claude/CLAUDE.md`." |
| Conflicting instructions | "if a user rule and a project rule conflict, Claude may follow either one"; "Within each directory … instructions closer to where you launched Claude are read last." Nothing ranks one project rule over another. |
| `AGENTS.md` | Claude Code reads `AGENTS.md` only when there is no `CLAUDE.md` in the working directory or above it, and expands its `@` imports. Other tools that read `AGENTS.md` do not follow `@` imports (stated in the brief; their documentation was not read). |
| Settings | One shared project file, `.claude/settings.json`, and one personal one, `.claude/settings.local.json` (kept out of git). "Lists merge instead of overriding" across files. There is no include. |

Consequences: the split costs no context (an import loads in full), changes no loading trigger (the
importing file is the one Claude Code discovers), and moves each half under its own 40,000 cap.

### 1.2 Guidance in the kit today

24 `CLAUDE.md` files (the root, 22 per-directory, and the vendored example plugin's), `AGENTS.md`
(a symlink to the root), 9 rules (8 shipped with `paths:`, and `kit-maintainer.md`, kit-only and
always loaded), 16 skills (15 `rf-*` and the example plugin's), `.claude/settings.json` (7 hook
entries, 2 of them kit-only), and 14 prose documents in `docs/` plus `SETUP.md` and `README.md`.
Every guidance file is `core` in `.rocketflare.json` except `.claude/settings.json` and `README.md`
(`manual`), `docs/ADAPTING.md` and `rf-adapt` (`neverPort`), `docs/THREAT-MODEL.md` (`manual` and a
surface), and `kit-maintainer.md` (`kitOnly`). So today every edit a copy makes to guidance meets
the kit's next edit to the same file as a patch hunk.

Sizes (characters): the root 20,771; per-directory files from 1,974 (`tests/driver`) to 39,966
(`api/services/agents`, 34 under the cap); rules from 8,083 to 39,723 (`testing.md`, 277 under).

### 1.3 What the copies did

All nine copies pin kit 0.51.4. Method (`/tmp` scripts, not committed): `git log --no-merges` per
guidance file, leaving out commits whose subject names an upgrade, a release, a rename or the kit
version; then each file split into blocks (paragraphs, list items, headings, table rows as one
block), translated kit text taken from **every** version of the same file in the kit's history,
and each block of the copy's file called **kit** (equal to a kit block, whitespace aside), **edited
kit** (shares ≥ 60% of its words with one) or **app** (neither). Characters, not lines: several
copies write their own text as single long lines.

| Copy | Commits | Root: app / edited kit | Per-directory: app | Rules: app | Docs: app | Notes |
|---|---|---|---|---|---|---|
| 1 | 486 | 2.1k / 13.9k | 163k | 44k | 309k | `ui/CLAUDE.md` 159,490 chars (4.0× the cap; 157 commits of its own), app text 119k of it. Five more files over the cap: `rules/ui.md` 56.9k, `rules/api.md` 61.8k, `services/agents` 48.2k, `routes` 41.9k, `db/schema` 41.4k. 12 kit guidance files missing, all added by the kit after the copy began (its upgrades never added them), `.claude/settings.json` among them |
| 2 | 318 | 0 / 3.4k | 2.0k | 0.6k | 100k | CONCEPTS.md: 137 commits of its own |
| 3 | 233 | 0 / 9.4k | 7.8k | 2.9k | 153k | CONCEPTS.md: 113 commits; a section of its own (§21) |
| 4 | 174 | 0 / 2.7k | 11.4k | 1.9k | 17k | |
| 5 | 120 | 0 / 6.2k | 3.6k | 1.2k | 46k | |
| 6 | 42 | 0 | 0 | 0 | 0.6k | |
| 7 | 34 | 0 | 0 | 0 | 1.5k | |
| 8 | 15 | 0 | 0 | 0 | 0 | |
| 9 | 12 | 0 | 0 | 0 | 0.2k | |

Edited-kit counts are an upper bound: a table is one block, so one changed row marks the whole
table, and text from an older release reworded later can read as edited.

**What kind of text they added.** Read by hand in copies 1, 3 and 5:

1. **App conventions**, by far the most by volume: the copy's own domains' rules (its CRM, its
   quotes, its intake), its narrowed member role, its wiki, its plugins. In copy 1's
   `ui/CLAUDE.md`, nine whole sections; in its `permissions/CLAUDE.md` a role matrix with an added
   column. They sit in kit files because those were the files the agent was told to keep in sync.
2. **Corrections of kit text for this app**: the description ("X's sales app, built from the kit
   …"), the dev ports, "this app deploys `postgres` through Hyperdrive", "analytics is core in this
   app", an extra binding in the stack line, "this is an app, not the kit repository".
3. **Deletions of kit text about parts the copy removed**: the example domains, the reference
   plugin, `/rf-start`, `kit-only` in the test project list. Small: a few lines per copy.
4. **Stale kit text**: a copy whose upgrades rejected hunks keeps an older release's wording, which
   a diff against the pinned release reads as an edit. Copy 1's `ui/CLAUDE.md` holds 60 blocks of
   kit text from older releases.

**Skills.** Seven of the nine copies add skills of their own (one to nine each; five copies share
the same three meeting and discussion skills). Edits to `rf-*` skills are rare and small (copy 1's
`rf-preflight`, 1.8k chars; copy 3's `rf-evals` reference, 1.3k), and copy 1 renamed `rf-adapt` to
an app skill of its own.

**Hooks.** No copy added a hook. Eight differ from the kit's `.claude/settings.json` only by the
two kit-only hooks the rename strips; copy 1 has no settings file at all.

**Plugins.** Five copies carry `CLAUDE.md` files in their own plugin directories (up to 678 lines),
and four carry an installed plugin's skills. Those files have no kit counterpart; no kit upgrade
ever touches them.

**What the design must serve.** The app writes far more guidance than it corrects; it writes it
where the agent is told to keep docs in sync; it overflows the per-file cap when it shares a file
with the kit; and it does not add hooks.

---

## 2. The design

### 2.1 One owner per file

| Owner | Upgrade does | The app's agent may |
|---|---|---|
| **kit** | replaces the file whole with the target release's text (translated into the copy's names, as today) | read it; edit it only as a recorded local edit, which the next upgrade replaces after keeping the copy's text (2.10) |
| **app** | never writes it once it exists; creates it when it is missing and the kit ships one | anything |
| **kit-only** | never ports it (the rename deletes it) | n/a: a copy has none |

Two names make the rule visible in the tree:

- **`KIT.md`** beside a `CLAUDE.md`: the kit's text for that directory. The `CLAUDE.md` is the
  app's and opens with `@KIT.md`.
- **`.claude/rules/kit/`**: the kit's rules. Everything else under `.claude/rules/` is the app's;
  by convention `.claude/rules/app/`.

The manifest says the same thing in globs (2.9), and every tool reads the manifest, not the names.

### 2.2 The inventory

| Path today | Owner | After the split |
|---|---|---|
| `CLAUDE.md` (20,771) | mixed | its text, unchanged but for the edits in 2.4, moves to `KIT.md` (kit). `CLAUDE.md` becomes the app's: `@KIT.md`, then a `## This app` section |
| `AGENTS.md` | app | still a symlink to `CLAUDE.md` (2.4) |
| 22 per-directory `CLAUDE.md`: `apps/cli`, `packages/shared`, `apps/web/tests/driver`, and under `apps/web/src`: `api/{middleware,queues,routes,services,workflows}`, `api/services/{agents,ai,knowledge,mcp}`, `db`, `db/schema`, `permissions`, `plugins`, `ui`, `ui/lib`, `ui/pages/{agents,chat,documents,settings}` | kit text | each moves whole to a sibling `KIT.md` (kit); the `CLAUDE.md` is a stub (app): `@KIT.md` and one HTML comment |
| `apps/web/src/plugins/example-feature/CLAUDE.md` | the plugin | unchanged: a plugin's guidance is the plugin's, replaced whole with the plugin (the vendored one is ported like core, as today) |
| `.claude/rules/{api,cli,cloudflare,code-quality,database,testing,tools,ui}.md` | kit | moved to `.claude/rules/kit/`, `paths:` unchanged |
| `.claude/rules/kit-maintainer.md` | kit-only | unchanged (path and `kitOnly`) |
| `.claude/rules/app/` | app | none shipped: an app creates them |
| `.claude/skills/rf-*/**` (15) | kit | unchanged in place; replaced whole on upgrade. `rf-adapt` stays `neverPort` |
| `.claude/skills/example-feature/` | the plugin | unchanged (the example plugin's surface) |
| other `.claude/skills/*` | app | none shipped |
| `.claude/settings.json` | app (`manual`) | unchanged (2.7) |
| `docs/CONCEPTS.md`, `CONNECTORS.md`, `DEPLOY.md`, `DEPLOYER.md`, `EVALS.md`, `NEON-DRIVER.md`, `POSITIONING.md`, `RLS.md`, `ROLES.md`, `SECURITY-AUDIT.md`, and `SETUP.md` | kit | unchanged in place; replaced whole on upgrade. The app's own documents go in `docs/app/` (2.8) |
| `docs/ADAPTING.md` | app (`neverPort`) | unchanged: the rename's guide, which the app updates for itself |
| `docs/THREAT-MODEL.md`, `README.md` | app (`manual`) | unchanged |
| `docs/design/**`, `docs/roles-table.md`, `CHANGELOG.md`, `SECURITY.md` | app | unchanged |
| `docs/plugin-api.md`, `docs/plugin-surface.json` | generated | unchanged (the guard's sealed tier) |
| `docs/upgrades/**` | kit history | unchanged (released notes are never rewritten) |

**Mixed files.** Only the root is mixed today. Its paragraphs, read one by one: every paragraph is
kit text (the kit's description, stack, commands, architecture, config model, rules line, core
policy and non-negotiables), including the two that describe the kit repository ("in the kit
repository only …") and the examples ("`example-hr` / `example-sales` are the examples (fresh
copies only)"), which stay true in a copy. None of it is the example app's own: the kit has no app
text, so the app half starts empty.

### 2.3 Per-directory files

The kit's text moves whole (`git mv`, so `git log --follow KIT.md` reaches its history; checked on
a scratch repository: rename detection finds the move even with the new `CLAUDE.md` in the same
commit). The app file the kit ships, and so what a fresh copy starts with:

```markdown
@KIT.md

<!-- This directory's guidance for this app. KIT.md (imported above) is the kit's: kit:upgrade
replaces it whole. This file is the app's: an upgrade never changes it. Write below the import,
so it is read after the kit's text; where the app differs from KIT.md, say so here. -->
```

The import comes first so the app's text is read after the kit's, closest to the work. The comment
costs no context (stripped) and tells a person opening the file what it is.

**The cap.** `KIT.md` and `CLAUDE.md` are capped separately (1.1). The kit holds its `KIT.md` files
under 40,000 (a test); the app's file has the whole cap to itself, which copy 1's `ui/CLAUDE.md`
(119k of its own) still needs to split.

**In the kit repository** the stubs are the files a fresh copy receives. Maintainers edit `KIT.md`.

### 2.4 The root, and `AGENTS.md`

The root follows the same rule: `KIT.md` holds today's root text; `CLAUDE.md` is

```markdown
@KIT.md

## This app

<!-- … the same ownership comment … -->

The kit's guidance is `KIT.md`, imported above; an agent that does not follow `@` imports reads it
first. This file is the app's own: what the app is, its domains, its ports, and where it differs
from the kit.
```

A **section split inside one file was rejected**: the upgrader would have to find the boundary in
a file the copy edited, which is the merge this step exists to remove.

**Edits to the kit text the split needs**, and nothing else:

- "`AGENTS.md` symlinks here." becomes "`AGENTS.md` symlinks to `CLAUDE.md`, which imports this
  file."
- The rules line names `.claude/rules/kit/…`.
- The "How it works" line and "Docs in sync" say where an app documents its own change (2.8): the
  kit's documents are the kit's, and an app's go in `docs/app/`, its `CLAUDE.md` files and
  `.claude/rules/app/`.
- A short section, **"Guidance: the kit's and the app's"**, says which files are which, where the
  app writes, and that the app states what it removed (2.13).

**`AGENTS.md`.** Kept as a symlink to `CLAUDE.md`. Claude Code reads `CLAUDE.md` and never
`AGENTS.md` here. A tool that reads `AGENTS.md` and does not follow `@` imports gets the app's
section and the sentence pointing at `KIT.md`, which such agents open, but it does not get the kit
text in context unasked. Per-directory guidance was never visible to those tools (they read no
`CLAUDE.md`), so the root is the only regression. **Rejected:** a generated, flattened `AGENTS.md`
(a second generated file with a staleness check, for agents the kit does not test against); a
symlink to `KIT.md` (the app's text would vanish for those tools instead). Open question 1.

### 2.5 Rules

`git mv .claude/rules/<name>.md .claude/rules/kit/<name>.md` for the eight shipped rules. The
globs are unchanged and still resolve from the project root (1.1). Every reference is rewritten:
123 lines in 73 files name a rule path (none in a released porting note, which stays as written),
plus the root's rules line, which names them bare.

An app's rule lives anywhere else under `.claude/rules/`; `.claude/rules/app/` by convention, and
it is where the upgrader writes text it separates (2.10). To change a kit rule the app writes its
own with the same `paths:` and says so in words ("in this app, … instead of the kit's rule …"),
because nothing ranks one project rule over another (1.1). That is a known gap: the agent sees
both.

### 2.6 Skills

`rf-*` skills are the kit's and are replaced whole; an app's own skills are never in a kit diff.
Nothing moves. A copy that wants a variant of an `rf-*` skill copies it under a new name and owns
the copy; the guard says so (2.12). `rf-adapt` stays `neverPort` (the rename's own skill).

### 2.7 Hooks

`.claude/settings.json` cannot be split in two: Claude Code reads one shared project settings file,
and the other project file is personal and kept out of git (1.1). So it stays the app's file
(`manual`: an upgrade shows the kit's diff and never applies it), and the kit keeps its hook
entries **stable**: each runs a kit-owned script (`scripts/kit-guard.mjs`,
`scripts/kit-update-check.mjs`, the rf-security guard), whose behaviour changes when the script is
replaced, with no edit to the entry. The copies give no reason for more: none added a hook.

**What Phase B changes:** the entries call `kit-tools` bins instead of `scripts/` paths, which the
replant rewrites once. Worth trying then, not verified here: a Claude Code plugin kept inside the
repository and enabled from `.claude/settings.json` can carry hooks of its own, which would let the
kit own its hook list outright.

### 2.8 Documents (the step table's question)

**Who owns them.** `docs/CONCEPTS.md`, `SETUP.md`, `docs/DEPLOY.md`, `docs/RLS.md`, `docs/ROLES.md`,
`docs/CONNECTORS.md`, `docs/DEPLOYER.md`, `docs/EVALS.md`, `docs/NEON-DRIVER.md`,
`docs/POSITIONING.md` and `docs/SECURITY-AUDIT.md` are the **kit's**, replaced whole. They describe
the kit as shipped. `docs/ADAPTING.md` (the rename's guide), `docs/THREAT-MODEL.md`, `README.md`,
`docs/design/**`, `docs/roles-table.md` and `CHANGELOG.md` stay the **app's**, as today. The rules
files are the kit's (`.claude/rules/kit/`) and the app's (the rest).

**Where an app writes its own.** `docs/app/`: `docs/app/CONCEPTS.md` for the capabilities the app
adds or changes, one section each, and any other document it needs. The kit ships none (it has no
app concepts of its own), and the upgrader creates one when it separates a copy's text (2.10).

**Why not a `docs/kit/` move instead.** It would leave the app's text where it is today, but it
moves 14 documents that hundreds of lines, the website and the published plugins link to, and the
measured problem is the other way round: the app writes into kit files because the agent is told
to keep "CONCEPTS / SETUP / DEPLOY" in sync. The fix is the instruction (2.4), and a place for the
app's text.

**A copy that edited them** keeps its text: the upgrader separates it into `docs/app/<name>` before
it replaces the kit's file (2.10), and the replant does the same (2.15).

### 2.9 The manifest

`.rocketflare.json` gains one key, read from the **target** release by the upgrader (as `kitOnly`
is), because a copy's own manifest is never ported:

```json
"guidance": {
  "kit": ["KIT.md", "**/KIT.md", ".claude/rules/kit/**", ".claude/skills/rf-*/**",
          "SETUP.md", "docs/CONCEPTS.md", "…the kit's documents…"],
  "app": ["CLAUDE.md", "**/CLAUDE.md", ".claude/rules/app/**", "docs/app/**"]
}
```

A path under a plugin surface or an absent surface is classified by the surface first, as today,
so the example plugin's `CLAUDE.md` is never "app" and an absent feature's `KIT.md` is never
written. `core` gains `.claude/rules/kit/*`, so the manifest's coverage test still holds.

### 2.10 Upgrade

Phase A's upgrader (`scripts/upgrade.mjs`) gains three classes, and its plan names each:

- **`replaced`** — a kit-owned guidance file the kit added or changed. Written whole: the target's
  text, translated. No patch, no merge, no reject. If the copy's file differed from the translated
  text of the release it came from, its text is **separated** first (below), so nothing the copy
  wrote is lost. A kit-owned file the copy deleted stays deleted, except a `KIT.md` whose sibling
  `CLAUDE.md` still imports it, which is rewritten (an import of a missing file loads nothing).
- **`skipped-app-owned`** (exists today for the domain lists) — an app-owned guidance file the copy
  has: never written. A changed kit stub is reported, with its text under `reference/`.
- **`guidance-split`** — the transition: an app-owned `CLAUDE.md` whose copy has no `@KIT.md` line
  while the target's has one (the release that splits it), or a kit rule the release moves into
  `.claude/rules/kit/` while the copy holds the old path. The copy's file is separated: the app's
  file is written from the target's stub plus the copy's own text, the kit's file is written whole,
  and the old rule path is removed.

**Separating a copy's text** (`scripts/lib/guidance-split.mjs`, pure): the copy's file is cut into
blocks as in 1.3, except that each table row is its own block. A block equal (whitespace aside) to a
block of **any** release of the kit's file, at the old path or the new one, translated, is kit text
and is dropped: the kit's file holds it now. Comparing with every release, not only the pinned one,
is what keeps stale text from an older release (1.3, kind 4) out of the app's file. Every other
block is the copy's:

- **app text** (no kit block shares 60% of its words): appended to the app file
  (`CLAUDE.md`, `.claude/rules/app/<name>.md` with the kit rule's `paths:`, `docs/app/<name>`),
  in the order it had;
- **edited kit text**: appended to the same file inside an HTML comment headed with the release
  and what to do (keep a correction as the app's own sentence above the comment, delete the rest).
  Kept, not loaded, and never silently lost.

A copy's deletions of kit text (kind 3) come back with the kit's file; 2.13 is how they stay
harmless. The copy's whole file is also kept under `.upgrade/work/<v>/replaced/` for the run.

**What the upgrader can and cannot do here.** It runs in a copy that has a kit mirror, so it can
read every release's text; the plan run writes the separated files under `.upgrade/work/<v>/` for
review before `--apply`. It cannot tell a correction that still matters from one the kit has since
made itself: that is why edited blocks go to a comment for a person, not into the loaded text.

### 2.11 Rename and a fresh copy

The rename needs no new step: a fresh copy is a clone, so it receives the kit's stubs and `KIT.md`
files and translates them like every other text file (the stubs hold no kit name). `kitOnly`
stripping is unchanged: `kit-maintainer.md` is deleted, and no kit-only text lives in a `KIT.md`
beyond what is true in a copy (the `kit-only-mentions` test, now keyed on `KIT.md`). After the
rename, `/rf-adapt` and `/rf-start` write the app's description into the root `CLAUDE.md`'s
`## This app` section.

### 2.12 The guard

In a copy, a kit-owned guidance file is **steered** (paused once, then allowed, then asked for a
`localEdits` entry at `Stop`), with a rule of its own whose `instead` names the app's file: the
sibling `CLAUDE.md` below its import, `.claude/rules/app/<name>.md` with the same `paths:`, an own
skill under a new name, or `docs/app/<name>`. Not sealed: a correction the kit has not made yet is
a legitimate local edit, and the upgrade keeps it (2.10). The kit repository is not steered, as
today.

### 2.13 Kit text that names a part the copy removed

Today a porting note and `dropAppliedRemovals` let a copy delete kit text about a removed part.
With files replaced whole, the text comes back. It stays harmless by three means:

1. The kit's text already describes optional parts conditionally where it matters ("the examples
   (fresh copies only)", "once you opt in"), and `KIT.md` says it describes the kit as shipped.
2. The app's file, read after the kit's, says what the app removed ("this app has no knowledge
   base"), which `/rf-adapt` writes when it removes a part, and the root `KIT.md` asks for.
3. `/rf-agent-docs` in a copy reports a reference in a **kit-owned** file to a path the copy no
   longer has as a warning, not a failure: the copy cannot fix kit text, and a removed surface is a
   fact about the app. In the kit repository every such reference still fails.

A part the copy deleted that has its own directory takes its guidance with it (`ui/pages/agents/`
holds its `KIT.md`), and the upgrader never rewrites it (an absent surface wins over every class).

### 2.14 The kit repository itself

The kit is both the kit and, unrenamed, a runnable app. After the split:

- **Maintainers' guidance**: `.claude/rules/kit-maintainer.md`, `CONTRIBUTING.md` and
  `docs/plans/` (all `kitOnly`), as today.
- **Kit guidance**: every `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills, the kit's documents.
  This is what copies receive and what upgrades replace.
- **The example app's guidance**: the `CLAUDE.md` stubs. They are empty of content by design, so
  what a copy starts with is exactly what an upgrade never touches. The example domains
  (`example-hr`, `example-sales`) carry no `CLAUDE.md`; were they to, it would be the app's, like
  any domain's.

### 2.15 Existing copies (the replant, Phase B4)

Copies on 0.51 do not take Phase A; they cross at the replant. The replant runs the same separation
as 2.10, from the 1.0 tree, over the old copy's files:

| Old copy file | Kit text goes | The copy's own text goes |
|---|---|---|
| root `CLAUDE.md` | dropped (`KIT.md` comes from 1.0) | root `CLAUDE.md` `## This app`, and edited blocks in its comment |
| each per-directory `CLAUDE.md` | dropped | the same directory's `CLAUDE.md`, below `@KIT.md` |
| `.claude/rules/<name>.md` | dropped | `.claude/rules/app/<name>.md`, the same `paths:` |
| an edited `rf-*` skill file | dropped | `docs/app/kit-edits/<path>`, listed for the person to turn into an own skill |
| `docs/CONCEPTS.md`, `SETUP.md`, `docs/DEPLOY.md` and the other kit documents | dropped | `docs/app/<name>` |
| a `CLAUDE.md` in the app's own directory, an own skill, an own rule | carried over whole | — |

Two things the replant must add beyond the upgrader: (a) the comparison set is every kit release up
to the copy's pin, read from the kit's tags (the normaliser's "matches an older kit release" mode,
§22); (b) an app file the separation leaves over the 40,000 cap is listed, with its largest
sections, because copy 1's `ui/CLAUDE.md` alone holds 119k of its own text and needs splitting by
hand or into domain `CLAUDE.md` files. Copy 1 also lacks twelve kit guidance files and its settings
file: the replant's fresh tree brings them.

### 2.16 Where this departs from §13

| §13 bullet | Built as |
|---|---|
| `.claude/rules/kit/*.md` and `rf-*` skills replaced whole | as written |
| `.claude/rules/app/*.md` holds the app's conventions | as written, but any rule outside `kit/` is the app's; `app/` is the convention and where the upgrader writes |
| each per-directory `CLAUDE.md` belongs to the app and opens with `@KIT.md` | as written, and the root too; plugin directories excepted (the plugin's) |
| hooks call `kit-tools` bins | deferred to Phase B: the hook entries stay as they are, each calling a kit-owned script (2.7) |
| the guard's sealed tier covers `packages/kit-*`, `packages/plugin-*` | unchanged (Phase B); kit guidance is steered, not sealed (2.12) |
| (missing) who owns CONCEPTS, SETUP, DEPLOY and the rules files | 2.8 |

### 2.17 Alternatives rejected

- **Sections in one file with markers** (`<!-- kit:begin -->`): one file per owner is what the
  agent, the guard, the upgrader and a person can all see without parsing; and markers are what a
  copy deletes by accident.
- **App text in `CLAUDE.local.md`**: personal and kept out of git by design.
- **The app file importing the kit's at the end**: the kit's text would be read last and win where
  they differ.
- **Sealing kit guidance in the guard**: a kit bug in a rule would then need a kit release to fix in
  a copy.
- **Moving every kit document to `docs/kit/`**: 2.8.

---

## 3. Slices

Each is one commit on `kit/s9-guidance`.

1. **This document.**
2. **The per-directory and root split**: `git mv` of 23 `CLAUDE.md` files to `KIT.md`, the stubs,
   the root `KIT.md`'s edits (2.4), and every test or script that read the root `CLAUDE.md` for
   kit text (`config-golden`, `kit-only-mentions`).
3. **Rules into `.claude/rules/kit/`**: `git mv`, every reference, the manifest's `core` glob.
4. **Documents and ownership in the text**: "Docs in sync" and the rules' table in
   `code-quality.md`, `docs/CONCEPTS.md` §13, `docs/ADAPTING.md`, `/rf-adapt`, `/rf-upgrade`.
5. **The audit and the guard**: `/rf-agent-docs` (`KIT.md` as a memory file, an import check, kit
   text warn-only in a copy, its `SKILL.md`), the guard's rule, the manifest's `guidance` key, and
   their tests.
6. **The upgrader**: `scripts/lib/guidance-split.mjs`, the three classes, the report, and a fixture
   upgrade test.
7. **The porting note and the plan** (§13, §18, §22).

---

## 4. Open questions

1. `AGENTS.md`: keep the symlink (built), or generate a flattened file for tools that do not follow
   imports?
2. Should the kit ship a `docs/app/CONCEPTS.md` stub so the target exists from the first day? Not
   built: the kit has no app concepts, and an empty file teaches nothing a sentence does not.
3. Conflicting rules: is "say so in words" enough, or should the kit's rules carry a line saying an
   app rule on the same files wins?

---

## 5. Claims not verified

- That other agents (Codex, Cursor) do not follow `@` imports: taken from the brief, not their
  documentation.
- That a nested `CLAUDE.md`'s `@KIT.md` import is followed when the file loads on demand: the
  documentation implies it (the size limit "applies to … the files they import"), and the loading
  proof below is by the documented mechanism, not a live session.
- The 60% word-overlap threshold separating "edited" from "app" text was chosen by reading samples
  from three copies, not measured against a labelled set.
- No live Claude Code session was run against the split (a `claude` binary is on the PATH and was
  left alone). The owner's two-line check, in a renamed copy:
  `claude -p "Read apps/web/src/ui/pages/Home.tsx, then quote the first heading of the UI guidance you were given for that directory and of the root guidance."`
  should answer with `KIT.md`'s headings for `apps/web/src/ui/` and the root (`# UI` …, `# My App`).

---

## As built

Branch `kit/s9-guidance`, from `kit/1.0-phase-a` at `84f973fb`, with `kit/1.0-phase-a` merged in
before the final gate (its changes touched no guidance file).

### The commits

| Commit | Slice |
|---|---|
| Plan: step 9, the guidance split | 1, this document |
| Split each CLAUDE.md into the kit's KIT.md and the app's CLAUDE.md | 2: 23 `git mv`, 23 stubs, the root `KIT.md`'s `AGENTS.md` sentence and ownership section; `config-golden` and `kit-only-mentions` read `KIT.md` |
| Move the kit's rules into .claude/rules/kit/ | 3: 8 `git mv`; 123 lines in 73 files name the new path (released notes and plans untouched); the root's rules line; `core` gains `.claude/rules/kit/*` |
| Say who owns each guidance file and where an app writes its own | 4: `guidance` and `$guidance` in the manifest; the root `KIT.md`'s "How it works" and "Docs in sync"; CONCEPTS §13 and its opening; ADAPTING §4; the Docs-in-sync table; `/rf-adapt` fills `## This app` |
| Teach the audit and the guard who owns each guidance file | 5: `/rf-agent-docs` reads `KIT.md`, checks imports, warns on kit text in a copy, treats `docs/app/` and `.claude/rules/app/` as named-but-not-yet-written; guard rules `app-guidance` (open) and `kit-guidance` (steer, first among steers); `tests/config/guidance-split.test.ts`, `tests/kit-only/agent-docs-imports.test.ts`, two guard cases |
| Replace kit guidance whole on upgrade, moving the copy's own text out first | 6: `scripts/lib/guidance-split.mjs`; classes `replaced` and `guidance-split` in `classifyPath` and `upgrade.mjs`; `prefetchPaths` and `showMany` (one `cat-file --batch`) on the mirror; the stamp writes the target's `guidance`; `/rf-upgrade` and CONCEPTS §13 describe the classes; `tests/kit-only/upgrade-guidance.test.ts` (a fixture upgrade across the split and after it) and `guidance-split-lib.test.ts` |
| Porting note: the guidance split; keep the kit's stubs empty | 7: `docs/upgrades/unreleased/guidance-split.md`; `kit-maintainer.md` says maintainers edit `KIT.md`; `tests/kit-only/guidance-stubs.test.ts` |
| Plan: step 9 as built | this section, the plan's §13, §18 (replant) and §22 |

### Where each kind of guidance is now

| Kind | Kit-owned (replaced whole) | App-owned (never written once it exists) |
|---|---|---|
| Root | `KIT.md` (21,870 chars, 252 lines) | `CLAUDE.md`: `@KIT.md`, `## This app`, comment, a pointer sentence; `AGENTS.md` symlinks to it |
| 22 directories | `<dir>/KIT.md`, the old text whole | `<dir>/CLAUDE.md`: `@KIT.md` and the ownership comment |
| Rules | `.claude/rules/kit/{api,cli,cloudflare,code-quality,database,testing,tools,ui}.md` | `.claude/rules/app/` (none shipped) |
| Skills | `.claude/skills/rf-*/**` (`rf-adapt` stays `neverPort`) | any other skill |
| Hooks | — | `.claude/settings.json` (`manual`, unchanged) |
| Documents | `SETUP.md`, `docs/{CONCEPTS,CONNECTORS,DEPLOY,DEPLOYER,EVALS,NEON-DRIVER,POSITIONING,RLS,ROLES,SECURITY-AUDIT}.md` | `docs/app/` (none shipped), `docs/ADAPTING.md`, `docs/THREAT-MODEL.md`, `README.md`, `docs/design/` |
| Plugins | the plugin's own `CLAUDE.md` and skills, replaced with the plugin | — |
| Kit-only | `.claude/rules/kit-maintainer.md`, `CONTRIBUTING.md`, `docs/plans/` | — |

References to a directory's `CLAUDE.md` (in code comments, docs and skills) were left as they
are: the file still exists, is what Claude Code discovers, and imports the kit's text. References
to a rule name its new path.

### No guidance content lost

Method (`/tmp`, not committed): every markdown guidance file at `84f973fb` (90 files: every
`CLAUDE.md`, rule, skill file, top-level doc and `docs/*.md`) cut into blocks with the upgrader's
own `blocksOf`, compared with the same file at its new path now (`CLAUDE.md` → `KIT.md`, a rule →
`kit/`), whitespace normalised, after the one mechanical rewrite (rule paths) applied to the
before text. **5,657 blocks before; 5,646 found verbatim after; 11 changed, every one a deliberate
edit of this step**: three in `code-quality.md` (the Docs-in-sync lead and two rows naming
`KIT.md`), two in `/rf-agent-docs`'s SKILL, four in the root (`AGENTS.md` sentence, "How it
works", the rules line, "Docs in sync"), one in ADAPTING §4 and one in CONCEPTS' opening. 19
blocks are new (those 11 rewritten, the ownership section, the CONCEPTS §13 bullet, the
`/rf-upgrade` and `/rf-adapt` paragraphs). Without the rule-path rewrite applied: 69 changed, the
other 58 being path renames only.

### Loading, by the documented mechanism

In a renamed scratch copy, a script that applies the rules of 1.1 (root `CLAUDE.md` and its imports
at launch; each `CLAUDE.md` in the touched file's directories with its imports, relative to the
importing file, at most four hops, never in a code span; every rule whose `paths:` matches):

- touching `apps/web/src/ui/pages/Home.tsx` loads `CLAUDE.md` (496 chars) → `KIT.md` (21,795) at
  launch; on demand `apps/web/src/ui/CLAUDE.md` (288) → `apps/web/src/ui/KIT.md` (13,171), and the
  rules `.claude/rules/kit/ui.md` (`apps/web/src/ui/**`) and `kit/code-quality.md` (`**/*.tsx`);
- touching `apps/web/src/ui/lib/api-client.ts` adds `ui/lib/CLAUDE.md` → `ui/lib/KIT.md` (5,115).

Every imported file exists and is under its cap. The live check is the owner's (§5).

### The fresh copy

`node scripts/rename.mjs my-app --domain example.com --force --skip-install`, `pnpm install`,
`node scripts/plugin-api-doc.mjs`, `pnpm lint:fix` in a scratch clone: every `CLAUDE.md` is the
kit's stub, `.claude/rules/` holds `kit/` only, the manifest carries `guidance`, and
`kit-maintainer.md` is gone. `/rf-agent-docs`: 0 failures (96 docs, 65 warnings). `pnpm gate`
passed (a first run had four CLI tests time out at 5 s under machine load; alone they took 1.1 s
together, and the re-run of the whole gate passed).

### The upgrade rehearsal

A scratch copy made from `84f973fb` (cloned, history reset to one commit, renamed `my-app`, its
manifest pointed at this checkout), then three edits committed as the app's: a section in
`apps/web/src/ui/CLAUDE.md`, a section in `.claude/rules/ui.md`, a section in the root
`CLAUDE.md`, and one kit line corrected (the root's stack line). Then
`node scripts/upgrade.mjs --to <this branch>` and `--apply`. The copy's upgrader handed the run to
the target's (as every copy since the hand-over does). Against the final commit: 214 changed files:
31 `guidance-split` (23 `CLAUDE.md`, 8 old rule paths), 42 `replaced`, 96 `modified` (all
patched), 3 added, 1 manual (`README.md`), 40 kit-only, 1 plugin-owned (the vendored example
plugin's `plugin.json`: pointing the copy's `kit.repo` at a local checkout made the plugin look
non-vendored, a fact of the rehearsal, not of the split); **no reject, no conflict**; 165 files
staged and 8 deletions.

| Edit | What the upgrade did |
|---|---|
| Section in `apps/web/src/ui/CLAUDE.md` | The file became the stub with the section (heading and paragraph) below it, loaded. The kit's text went to `ui/KIT.md`, written whole |
| Section in `.claude/rules/ui.md` | `.claude/rules/app/ui.md` created with the kit rule's `paths:` and the section; `.claude/rules/ui.md` removed (`git rm`); `.claude/rules/kit/ui.md` written whole. The "moved in the kit" list no longer names a rule the split carried |
| Section in the root `CLAUDE.md` | Below `## This app`, loaded |
| The corrected stack line | In an HTML comment below it (`kit:upgrade …: text in CLAUDE.md that resembles the kit's but differs`), not loaded, for a person to keep as the app's own sentence |

All 89 kit-owned guidance files in the rehearsal copy (every `KIT.md`, kit rule, `rf-*` skill file
and kit document) are byte-identical to the fresh copy's, and no app-owned file holds a kit block.
`/rf-agent-docs` in the upgraded copy: 0 failures (97 docs). Nothing needed a manual step beyond the
note's review of the moved text. A copy below the hand-over plans with its own upgrader and would
see the `CLAUDE.md` files as patch conflicts: the note says to stop at a release with the
hand-over first, as the upgrade stops already require.

### Plugins

A scratch clone of the kit with the two CI canaries installed as kit.yml's `plugins` job does
(`analytics-v3.17.0`, `web-knowledge-v3.17.0` from the plugins repository, `db:generate` after
each): `pnpm plugin check` passes (3 plugins), the config suite passes (2,082 tests), the audit
passes (108 docs, 0 failures). Their `CLAUDE.md` files are classified by their surface before
`guidance`, so an upgrade never treats them as the app's and they move with the plugin.

### Gates

`pnpm exec biome check` on every changed file; `/rf-agent-docs` 0 failures; `pnpm test config`;
the kit-only project; `pnpm kit:ledger --check`, `pnpm kit:boundaries`, `pnpm kit:thin-pages`;
`node scripts/release-check.mjs --unreleased --base kit/1.0-phase-a`; the full `pnpm gate` on the
final commit passed (lint 1 s, typecheck 5 s, test 134 s, build 4 s).

### Departures from the design above

- 2.10: the copy's files as they were go to `.upgrade/work/<v>/guidance-was/`, and every file the
  run writes to `guidance/` (not `replaced/`).
- 2.10: a heading is never "edited" text (a two-word title shares its words with too many kit
  headings); found by the rehearsal, where the app's `## My App` matched the kit's `# My App`.
- 2.12: the guard has two rules: `app-guidance` (open, so a `CLAUDE.md` inside a steered
  directory is not steered) and `kit-guidance` (steer, first among the steer rules).
- 2.13 point 2: `/rf-adapt` writes the app's description under `## This app`; saying what a copy
  removed is asked of the app by the root `KIT.md`, ADAPTING §4 and the porting note, not written
  by a skill.
- An app stub or `KIT.md` the kit adds is written only in a directory the copy has or the kit adds
  in that hop (the copy deleted the rest); found while writing the classifier's tests.
