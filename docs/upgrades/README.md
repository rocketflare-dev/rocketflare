# Release notes, written for an agent

One file per kit release, `X.Y.Z.md`, plus — in the kit repository only — the pending changes: one
fragment per pull request under `unreleased/`, and the older single `unreleased.md`, which still
works (both are `kitOnly`: an app never has them, and writes no porting note). `CHANGELOG.md` at the repository root is the human index; these are the porting
instructions, and the upgrader reads their frontmatter.

They exist because a copy of the kit is detached and renamed, so it can never merge from upstream.
In the 0.x line `pnpm kit:upgrade` replays a translated, filtered kit diff into a copy, and these
notes tell it, and the agent driving it, what a release did and what it must not do. From 1.0 the
upgrader replaces sealed packages and untouched scaffold files whole, and the notes carry what a
person must still do (below).

## What the 1.x upgrader reads

`pnpm kit:upgrade` (`packages/kit-tools/bin/upgrade.mjs`) reads every note after the app's release
up to the target, from the release tree it fetched (`.upgrade/<version>/tree/docs/upgrades/`),
never from the app's own `docs/upgrades/`:

- **`## How to apply`** goes into the report under "What a person must do", one note at a time,
  one step per list item. A step that asks for nothing ("Nothing is required: …", with no later
  sentence asking for something), or only says to take what this upgrade took whole ("Take the
  kit packages (`packages/kit-core`)"), is counted and left out; a step every path of which (its
  code spans holding a `/`, `{a,b}` expanded) is a file this upgrade replaced or added whole, or a
  package it replaced, is listed apart as done; the rest are numbered for the person. So name the
  files a step is about by their full path, and write the steps a person or agent takes that the
  upgrader does not: it already replaces the packages, re-applies patches, adds and replaces
  untouched scaffold files, regenerates the generated files and writes the migration.
- A note that names a patch file (`patches/<package>.patch`), or a file that patch changes, is
  pointed at when that patch no longer applies: the refusal names the note and offers
  `pnpm kit:own <package> release --discard --apply` first. A release that makes a known patch
  unnecessary says so by path.
- **`## Conflicts to expect`** goes into the report as it is.
- **`migrations`** is listed under "Database": the upgrader runs `drizzle-kit generate --name
  kit-<version>` and connects to no database, so a step says what the generated SQL should hold
  and what to run.
- **`breaking`** marks the note in the report, and **`manual`** is carried with it.

**Where the releases come from.** `kit.repo` in `.rocketflare.json`, or, for one run,
`pnpm kit:upgrade --repo <path|url>` (a local release, a mirror): the run reads that repository
into a mirror of its own (`.upgrade/kit-repo-<hash>.git`), the report names it, and
`.rocketflare.json` is not changed. Never edit `kit.repo` to point at a local release.

**The same version cut again** (before a release ships, never after: a released tag never moves).
`kit:upgrade` compares the commit, not only the version: a mirror that holds the old tag refuses
(`release X.Y.Z's tag moved`, git's own line shown); with a fresh mirror, plain `kit:upgrade`
refuses naming both commits, and `kit:upgrade --to X.Y.Z` takes the release cut again: the base's
tree goes to `.upgrade/X.Y.Z-<commit>/tree/` (the target keeps `.upgrade/X.Y.Z/`), and the
release's own note is read. The repository must still hold the commit the app took (a branch on
it). An app whose installed upgrader predates this says "Already on X.Y.Z": run the new
release's upgrader against it (`docs/REPLANT.md`, "The kit's 1.0.0 cut again before the hand-over").

**The hand-over contract** (fixed in 1.0.0). The app's installed upgrader runs first and may be
older than the release it takes. It reads only the flags that pick and fetch the target (`--to`,
`--repo`, `--no-fetch`) and those it acts on itself (`--apply`, `--no-gate`, `--help`); every
other argument it passes, in order, to the target release's `bin/upgrade.mjs`, run with
`KIT_UPGRADE_ROOT=<app root>` and `--no-fetch` appended, which reads its arguments strictly and
refuses one it does not know (exit 2). So a flag a release adds works on the first upgrade to that
release; a release never removes or renames one of those six, never reads `KIT_UPGRADE_ROOT`
differently, and keeps `bin/upgrade.mjs` where it is.

It reads no other field: `touches_surfaces` and `requires_surfaces` were read by the 0.x upgrader,
and are still written and checked (below) for the notes 0.x copies read. `app_steps`, which named
a 0.x upgrader step for a breaking change, is no longer written or required from 1.0.0: 0.49.0 and
0.51.0 carry it and still read, and a fragment that names it is refused.

A release must therefore have, at its tag (`pnpm kit:release` writes or checks each):

- `packages/kit-tools/release.json` matching the committed tree, every file it lists committed:
  the release refuses an uncommitted file under `packages/kit-*`, and its last step runs
  `node packages/kit-tools/bin/upgrade.mjs --verify-release .` before the tag, the check every
  upgrade makes of what it fetched;
- `docs/upgrades/<version>.md`, this shape, `previous` chaining to the last release;
- `docs/ledger/<package>.json`, current at the tag: the report's "Export changes" compares the
  two releases' public rows.

## The shape

```markdown
---
version: 0.5.0
previous: 0.4.0
date: 2026-09-11
breaking: false
migrations: ["agent budget columns on agent_runs"]
areas: [api, shared, ui]
touches_surfaces: [example-agent-summarize-text]
requires_surfaces: [feature-agents]
manual: false
---

## What changed
## How to apply
## Conflicts to expect
## Verify
```

| Field | Meaning |
|---|---|
| `version` | must equal the filename stem and the root `package.json` version at the tag |
| `previous` | the note this one follows; `null` only on the baseline. The chain must be unbroken: the release refuses a broken one |
| `breaking` | an adopter has to change their own code, not just accept ours |
| `migrations` | human descriptions of the schema change, **never file names**. An app never copies a kit migration: from 1.0 the upgrader replaces the packages' table definitions and runs `drizzle-kit generate` into the app's own journal. Several read better as a block sequence (`migrations:` then one `  - "…"` per line) than crammed into one inline list |
| `areas` | `api` · `ui` · `shared` · `db` · `cli` · `config` · `docs` — what to read first |
| `touches_surfaces` | surface ids from `.rocketflare.json` the change touches. The 0.x upgrader dropped files under an absent surface; the 1.x upgrader does not read it (it skips the files of an example the app removed by itself) |
| `requires_surfaces` | surface ids the whole change needs. The 0.x upgrader skipped a note whose surface the copy lacked; the 1.x upgrader does not read it |
| `manual` | true when the change cannot be applied mechanically and the body is the only instruction |
| `replant` | optional, `true` only, and only on 1.0.0 (`REPLANT_RELEASE` in `packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs`): the release a 0.x copy replants onto and never ports. `kit:upgrade` refuses to cross it, and its note opens with a notice saying so. A fragment carries it; the release writes it into the note |
| `exports` | optional: the kit's public exports the release changed, one map per row — `row` (`<package>/<subpath>#<name>`), `change` (`added`, `compatible`, `breaking`, `removed`, `deprecated`), and `member` / `use` where they apply (a deprecated member; the replacement). Absent on every note before the first release that ships the ledger. The same rows are a table at the end of "What changed" |

Any list may be written inline (`areas: [api, ui]`) or as a block sequence, one `  - item` per
line. `exports` is the one list of maps: each `  - row: …` item continues with deeper-indented
`    change: …` lines. Quote an item that contains a comma — `parseNote` is quote-aware, so the comma stays inside
the string instead of splitting it in two.

The four headings are fixed and must appear in that order; `apps/web/tests/kit-only/release-notes.test.ts`
enforces every rule above.

## Roll-ups

A copy that upgrades less often than the kit releases faces a stack of notes, each written for
the release before it. A roll-up, `rollups/<first>-<last>.md` (minor versions, e.g.
[`rollups/0.47-0.49.md`](rollups/0.47-0.49.md)), orders one series of notes for a copy on the
release before it: what changes, the breaking steps, the decisions
`kit:upgrade` asks, what waits for configuration, then one numbered order that points into the
notes. The notes stay the authority for file lists; a roll-up never restates them. It has no
frontmatter and no fixed headings, and the upgrader does not read it.

In the kit repository, a roll-up written before its last release names that release's note
without a link, because the note is folded at release time. When `pnpm kit:release` cuts it, link
the note from the roll-up and check the roll-up's steps against it.

## Writing one (kit repository only)

Add a **fragment**, `unreleased/<slug>.md` (a short kebab-case name, the branch topic), in the same
pull request as the change. Every pull request writes its own file, so two open ones never conflict
over the note. `.claude/rules/kit/code-quality.md` lists it in the "Docs in sync" table, CI fails a PR
that touches `apps/**` or `packages/**` without one, and `pnpm kit:release <version>` folds every
fragment into `X.Y.Z.md` at release time and deletes them. An entry in the single `unreleased.md`
is still accepted and folded in too, but a new change writes a fragment.

A fragment is a note cut down to one change (`unreleased/README.md` has an example):

- **Frontmatter**: only `breaking`, `migrations`, `areas`, `touches_surfaces`, `requires_surfaces`,
  `manual`, `replant` and `exports`, with the same rules as a note's. A fragment's `exports`
  names each public export the change altered on purpose, with `change` one of `compatible`,
  `breaking` or `removed` (`unreleased/README.md` has the rule CI holds them to). No `version`, `previous` or `date`: the release
  fills them. Optionally `order: first` (or `last`, or an integer, lower first) to put its steps
  ahead of every other part. A step every copy must take before anything else is `order: first`.
- **Body**: the same four headings in the same order, and nothing else. Steps in "How to apply" and
  "Verify" are written **unnumbered** (`- `), because the release numbers them; a number a step
  does carry is ignored.
- `release-check --unreleased` (CI) checks every fragment a pull request adds or edits, and refuses
  a malformed one by name (`fragmentProblems` in `packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs`).

How the release folds them (`mergeNotes` in `scripts/release.mjs`):

- **Order**, the same in every section: `order: first`, then integers low to high, then parts with
  no `order` (the legacy `unreleased.md` ahead of fragments), then `order: last`; fragments of the
  same rank by filename.
- **Frontmatter**: `breaking` and `manual` are true if any part's is; the lists
  are unioned and de-duplicated. `replant: true` when any part says it (1.0.0 only), and then
  "What changed" opens with the replant notice, above every summary.
- **What changed**: every part's summary sentence becomes paragraph 1, then every part's bullets.
  With several parts that paragraph is several sentences, and `kit:release` says so: tighten it in
  the note and in `CHANGELOG.md` before committing the release.
- **How to apply** and **Verify** are numbered from 1. "`pnpm gate` passes." is written once, as
  the last Verify step, however many parts carry it. **Conflicts to expect** concatenates, and is
  `None.` only when every part says none.

**A note is instructions, not an essay.** An agent ports a release by following it top to bottom.
Rationale lives in `docs/CONCEPTS.md` — the decision record — and is LINKED from here, never
restated; one sentence of "why" per change is all a note carries. Aim for **≤ 150 lines**: a
longer note still passes, but `release-check --unreleased` (CI) and `pnpm kit:release` print a
warning above it — a note that keeps growing is a release that is due.
`0.6.1.md` is the model.

Exactly the four headings above, exact text, in that order, and then:

- **`## What changed`** — **no `###` sub-headings**; they are what turned notes into essays.
  **Paragraph 1 is lifted VERBATIM into `CHANGELOG.md`** (`summaryOf()` in `scripts/release.mjs`),
  so it must be ONE standalone summary sentence of **≤ 40 words** that reads correctly with no other
  context around it — that is why changelog entries used to run a paragraph long. Then one bullet
  per change, one line each.
- **`## How to apply`** — numbered (unnumbered `- ` items in a fragment), imperative, and **each
  step self-contained**: no pronoun may refer outside its own step, so "these", "them" and "the above" are banned. Write it for someone
  who does not have your diff in front of them, months later, reading one step at a time. Name the
  registry entries a new file has to be added to, say which of the kit's own conventions the change
  depends on, and be explicit about anything the patch cannot carry: a new binding in both wrangler
  tomls, a `.dev.vars` key, a data backfill. "Nothing to do" is a whole step only when it says what
  it is about.
- **`## Conflicts to expect`** — one line each, `path → what changed → what to do`. Or `None.`,
  optionally followed by one short clause saying why there are none.
- **`## Verify`** — numbered (in a fragment, unnumbered) checkable commands and assertions, and
  nothing else.
