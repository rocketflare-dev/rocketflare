# Porting notes

One file per kit release, `X.Y.Z.md`: what a person must still do after `pnpm kit:upgrade` has merged the release. In the
kit repository only, pending changes sit under `unreleased/`, one fragment per pull request. An app writes none.
`CHANGELOG.md` is the index for people.

The notes of the 0.x releases are on the `0.52` branch:
<https://github.com/rocketflare-dev/rocketflare/tree/0.52/docs/upgrades>.

## How the upgrader reads a note

`pnpm kit:upgrade` reads every note after the app's release up to the target, from the release it fetched
(`.upgrade/<version>/tree/docs/upgrades/`), and this directory is `kitOnly`: an app has no copy.

| Part | In the report |
|---|---|
| `## How to apply` | one item per step, under "What a person must do" |
| `## Conflicts to expect` | as written |
| `migrations` | under "Database". The upgrader generates the migration and connects to no database, so a step says what the SQL should hold |
| `breaking`, `manual` | mark the note |
| `exports` | under "Export changes" |

A step is left out, or listed as done, when:

- it asks for nothing, or only says to take what the upgrade already took
- every file it names by full path was replaced or added whole. A file merged with the app's edit does not count
- its condition is false for the app, or its `done:` test already matches

**Conditions.** A step may end with one comment, `<!-- applies: <condition> -->`:

| Condition | The step applies when |
|---|---|
| `always` | always |
| `info` | never an item: listed once under "New in this release" |
| `edited <path>` | the app changed that file or folder. With `; resolve: take-kit` the kit's file is taken whole, and the app's is saved under `.upgrade/<version>/released-edits/` |
| `exists <path>` | the app has it |
| `grep <glob> <regex>` | the app wrote a match. `apps/web/src/**` also searches the `src/` of its own `packages/plugin-*`, not of a plugin installed from a release |
| `present <glob> <regex>` | a file the app has matches, the kit's own lines included |
| `absent <glob> <regex>` | no file matches |

`; done: <glob> <regex>` after a condition names what shows that the change is already in. The exact grammar is
`packages/kit-tools/src/upgrade/step-conditions.mjs`.

## Upgrading from another source

- **One run from a local release or a mirror**: `pnpm kit:upgrade --repo <path|url>`. Never edit `kit.repo` in
  `.rocketflare.json` for it
- **A release cut again before it shipped**: the upgrader refuses a tag that moved. `pnpm kit:upgrade --to X.Y.Z`, with a
  fresh mirror, takes the new cut. The repository must still hold the commit the app took

## The hand-over contract

The app's installed upgrader starts the run, then hands over to the target release's. **A release never breaks these, or
older apps cannot upgrade to it:**

- `packages/kit-tools/bin/upgrade.mjs` stays where it is
- `--to`, `--repo`, `--no-fetch`, `--apply`, `--no-gate` and `--help` keep their names and meanings. Every other argument
  is passed on as it is
- The target's upgrader runs with `KIT_UPGRADE_ROOT=<app root>` and `--no-fetch`, and exits 2 on an argument it does not
  know

At its tag a release holds `packages/kit-tools/release.json` matching the committed tree, its note here, and a current
`packages/kit-tools/ledger/`. `pnpm kit:release` writes or checks each.

## The shape

```markdown
---
version: 1.5.0
previous: 1.4.0
date: 2026-01-02
breaking: false
migrations: ["agent budget columns on agent_runs"]
areas: [api, shared, ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed
## How to apply
## Conflicts to expect
## Verify
```

The four headings are fixed, in that order.

| Field | Meaning |
|---|---|
| `version` | the file's name, and the root `package.json` version at the tag |
| `previous` | the release before it. The chain has no gap; only 1.0.0 has `null` |
| `breaking` | an app must change its own code |
| `migrations` | the schema change in words, **never a file name**: an app generates its own migration |
| `areas` | `api`, `ui`, `shared`, `db`, `cli`, `config`, `docs` |
| `touches_surfaces`, `requires_surfaces` | required, and may be `[]`: surface ids from `packages/kit-tools/kit.json`. The upgrader does not read them |
| `manual` | nothing can be applied mechanically: the text is the only instruction |
| `exports` | optional: one map per public export changed, deprecated or removed, with `row` (`<package>/<subpath>#<name>`), `change`, and `member` or `use` where they apply. Additions are not listed: one sentence under "What changed" counts them, the upgrade report names them in a package the app edited, and the release's ledger lists each |
| `replant` | 1.0.0 only |

A list is inline (`[api, ui]`) or one `  - item` per line. Quote an item that holds a comma.

## Writing one (kit repository only)

Add `unreleased/<slug>.md` in the pull request that makes the change. CI refuses one that touches `apps/**` or
`packages/**` without it. `unreleased/README.md` has an example, the `exports` rule and the conditions in full.

- **Front matter**: the fields above without `version`, `previous` and `date`, which the release fills. `order: first`
  (or `last`, or a number) places its steps among the other fragments'
- **`## What changed`**: no sub-headings. The first paragraph is copied into `CHANGELOG.md`, so it is one sentence of at
  most 40 words that makes sense alone. Then one line per change
- **`## How to apply`**: unnumbered `- ` steps, each an instruction that stands alone. Do not write "these", "them" or
  "the above" about another step: the reader sees one at a time, without your diff. Name files by full path. Spell out
  what a merge cannot carry: a binding in both tomls, a `.dev.vars` key, a data backfill, a registry entry. Do not list
  what the upgrader does itself. End a step only some apps take with its condition
- **`## Conflicts to expect`**: one line each, `path → what changed → what to do`, or `None.` Say what changed in a kit
  package file an app may have edited
- **`## Verify`**: unnumbered commands and checks, nothing else

Keep a release's note under 150 lines: `pnpm kit:release` warns above that. The note is for an app upgrading, not
a catalogue:

- **A purely additive feature is one short block** in "What changed": what it is, and its package `README.md` or
  `docs/CONCEPTS.md` entry. Never every route, export, column, component or file
- **Detail only where an app must act or could be surprised**: a step, a change to existing behaviour, a new public
  or security-relevant route, a change to an existing table, anything a rollback cannot undo
- **Give every step a condition**, so an untouched copy sees only what it must do (`node scripts/note-gates.mjs`)
- **When the upgrader can make the change itself, write an anchored edit**
  (`packages/kit-tools/src/upgrade/anchored-edits.mjs`) instead of a step
- **When a new column must be filled from the rows an app has**, add the kit migration's `UPDATE` to
  `packages/kit-tools/src/database/data-steps.mjs`: `kit:upgrade` and `pnpm db:generate` append it to the
  migration the app generates. An app generates no `UPDATE` by itself

`pnpm kit:release <version>` folds the fragments into `X.Y.Z.md` and deletes them (`mergeNotes` in
`scripts/release.mjs`). It joins every fragment's summary into the first paragraph, so tighten that in the note and in
`CHANGELOG.md` before committing. **A released tag never moves.**
