# Pending porting-note fragments (kit repository only)

One file per pull request that changes behaviour: `<slug>.md`, a short kebab-case name (the branch
topic). `pnpm kit:release <version>` folds every fragment here, and `../unreleased.md` when it has
entries, into `../X.Y.Z.md`, then deletes them. The shape and the merge rules are in `../README.md`
("Writing one"). This directory is `kitOnly`: a copy never has it.

```markdown
---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

One standalone summary sentence of ≤ 40 words.

- One bullet per change, one line each.

## How to apply

- Imperative, self-contained steps, unnumbered: the release numbers them.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/example.test.ts` passes.
- `pnpm gate` passes.
```

## `exports`: a change to a public export

The kit's exports are ledgered (`packages/kit-tools/ledger/<package>.json`, `CONTRIBUTING.md` "The ledger"),
and `release-check --unreleased` (CI) and `pnpm kit:release` diff this tree's ledger against the
one released at the last tag (`git show <tag>:packages/kit-tools/ledger/…`; nothing else is stored). Within a
major, a public row may be:

- **added**: nothing to declare, but a patch release cannot ship it, nor a new deprecation;
- **deprecated**: a `@deprecated` tag on the declaration or the member, opening with `Use X.`
  (the replacement) or `No replacement: …`. Nothing to declare: the diff finds it and the release
  lists it. Its age is the first released ledger that carries it, never a version in the text;
- **changed** (its hash moved): declared `compatible` (every caller still compiles and behaves:
  an optional member or parameter added to an input, a parameter widened, a return narrowed) or
  `breaking`;
- **removed**, or moved to kit-internal: declared `removed`.

`breaking` and `removed` pass only for a row deprecated in the RELEASED ledger at the last tag,
and ship only in a release at least one minor after the first release that carried the
deprecation (a major release lifts the age, never the declaration). `breaking` with `member`
is the same for one deprecated member (an optional field made required, a deprecated member
deleted). Either needs `breaking: true`. Kit-internal rows are
listed and free. A declaration on one key covers the same declaration re-exported under another.

```yaml
exports:
  - row: kit-sdk/./ai#AgentToolContext
    change: compatible
  - row: kit-testkit/./integration#dispatchScheduled
    change: removed
```

`pnpm kit:ledger --diff` shows what the rule will see: per package, the rows added, removed,
changed (with the refs that changed, resolved through their declarations, and how many rows name
a changed type) and newly deprecated.

## `<!-- applies: … -->`: a step only some apps take

Most steps hold only for some apps ("An app that edited…", "Find every call to…"), and an app
upgrading pays for each one an agent has to check. A "How to apply" step may end with one comment
the upgrader evaluates against the app before it lists the step
(`packages/kit-tools/src/upgrade/step-conditions.mjs` is the grammar):

```markdown
- Re-make the app's own `tone` in the new `theme` option.
  <!-- applies: edited apps/web/src/ui/theme.css -->
- The settings page shows the new notification switch. <!-- applies: info -->
```

| Condition | The step is the app's when |
|---|---|
| `always` | always: an item whatever its prose says |
| `info` | never an item: listed once under "New in this release" |
| `edited <path>` | a file the BASE RELEASE shipped the app differs in the app: changed (a kit package file byte for byte, any other rendered into the app's names), or deleted by the app; `<path>/` is a folder, any such file in it. A file the base release did not ship (the app's own, a later release's) never counts, nor one gone because the app removed the example or feature owning it (`pnpm examples remove`: the base's surface whose anchor the app lacks) |
| `exists <path>` | the app has the file or folder |
| `grep <glob> <regex>` | the app WROTE a match of `<regex>` under `<glob>`: in a file the base release did not ship, or in one it shipped, a match the base release's file (rendered) does not have as often. Untouched kit scaffold never counts (JavaScript, `m` flag; everything after the glob, so it may hold spaces but no `;` and no `-->`: write `\x3b`) |
| `present <glob> <regex>` | a file the app has under `<glob>` matches `<regex>`, whoever wrote it: a decision about a line the kit shipped, which `grep` leaves out. `release-check` refuses a `grep` that the last release's own toml matches |
| `absent <glob> <regex>` | no file the app has under `<glob>` matches `<regex>`, whoever wrote it (also true when it has no file there): a step for an app that lacks something, e.g. `absent apps/web/vite.config.ts uiBuildReport\(` |

A `<glob>` reads `*` and `**` only. One with neither that names a folder covers every file in it (since 1.17; before,
it matched nothing), and one with a wildcard is read as written: `apps/*` is the files directly in `apps/`.

A `grep` whose glob holds `**`, or is `apps/web/src` or `apps/web/tests`, also searches the app's OWN plugin packages,
reading `packages/plugin-<id>/src/` as `apps/web/src/` and its `tests/` as `apps/web/tests/`: write `apps/web/src/**`
and both are covered. Own means `classifyPluginFolders(…).appOwned`: `.rocketflare.json` marks it `appOwned`, or it has
neither a record there nor a `release.json`. A plugin installed from a release is its publisher's to change, so only a
glob that names `packages/` or starts `**` reaches it.

`grep`, `present` and `absent` read what git lists in the app's tree (tracked, and new files it does not
ignore) less `node_modules`, `.upgrade/`, `docs/upgrades/`, the lockfile, build output, generated
files and the migrations' `meta/` snapshots (`NOT_OWN_CODE` in `upgrade-plan.mjs`); an installed plugin's files
are the app's. One condition per step: two cases are two steps. A step whose condition is false
is counted in one line ("Not applicable: …"), never an item; one with no comment is read as
before (its prose and the files the upgrade took); an explicit condition, once true, beats the
prose heuristics (an "An app that…" step naming only files the upgrade took is done). Done
means the kit's file was written whole (replaced, added, or taken by `take-kit`): a file merged
with the app's edit, a kept conflict or a suggestion keeps the step an item, and a step gated
`edited <file>` is done only where the upgrade wrote the kit's file over that edit. The comment
must end the step, on its last line or a line of its own.

**`done: <glob> <regex>`**, after the condition, says how to tell the step's change is in: when
the tree the upgrade leaves (its writes over the app's files; a file written with conflict
markers does not count) holds a match under `<glob>`, the step is done by the upgrade, listed
with what put the change there ("in place after the merge", "done by the upgrade" where it
replaced, added or edited the file, "already in the app's file" where it wrote none), and not an
item. It is how a step about a file the app edited stops
being an item once a clean merge has carried the kit's change into it. An `absent` step needs
none: its own glob and regex are its done test (the step adds what the app lacked), so write
`absent` for the thing the step adds, or give a `done:`. Pick a marker the change alone writes
(`appBuildHeader`, not `app.use(`); not with `info` or `take-kit`:

```markdown
- Pass `units: unitsOf(c)` to `deleteCurrentTenant` in `apps/web/src/api/routes/tenant.ts`.
  <!-- applies: edited apps/web/src/api/routes/tenant.ts; done: apps/web/src/api/routes/tenant.ts units: unitsOf\(c\) -->
```

**`resolve: take-kit`**, after `edited` of one file, replaces "Conflicts to expect: take the
kit's": where the app edited the file, the upgrade writes the release's file instead of merging
the edit, saves the app's version to `.upgrade/<version>/released-edits/<path>`, and lists the
step's text as the item, so write it as what to carry back:

```markdown
- Re-make the app's edit to the admission check as an `onAdmit` hook; the app's version is in
  `released-edits/`. <!-- applies: edited packages/kit-core/src/identity/admission.ts; resolve: take-kit -->
```

The release keeps the comments when it folds the fragments. `release-check --unreleased` refuses
a comment the upgrader cannot read (an unknown condition, a glob in a path, a regex that does not
compile, `take-kit` without `edited` of a file, a comment not at the end of its step) and one no app can meet
(`packages/*/src`, a path the upgrader never reads, `edited` of a file the kit does not ship); a released
note's malformed comment shows its step to every app, with a warning.

To see what the pending fragments ask of an app, `node scripts/note-gates.mjs [--from <tag>]
[--edit <path>]…` plans the upgrade from a renamed copy of the release at `<tag>` (1.5.0 by
default), untouched and then with each `--edit` file changed, and prints the steps that would be
items. An untouched app should see only the steps every app takes.
