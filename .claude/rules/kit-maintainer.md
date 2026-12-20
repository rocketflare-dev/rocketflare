# Maintaining the kit

This file exists only in the kit repository and is always loaded here. The procedures, with their
commands, are `CONTRIBUTING.md`: read the section named below before you do one.

## What a copy receives

- **Text about a tool only the kit has goes in kit-only files**: here, `CONTRIBUTING.md`, `docs/plans/`.
  Never in a `KIT.md`, a package README, a `CLAUDE.md` stub, `.claude/rules/kit/` or `docs/CONCEPTS.md`.
  When `kit-only-mentions.test.ts` fails, move the text; do not add to its list
- A plan in `docs/plans/` is deleted once the work ships and the documents describe it

## Writing guidance

Each fact has one home; every other file points at it.

| File | Holds | Read |
|---|---|---|
| `KIT.md` (root and the folders an app owns) | how to work in that folder | with the folder |
| a package's `README.md`, an area's `src/<area>/README.md` | what the code promises, its traps, where a new thing goes | with the folder |
| `.claude/rules/kit/*.md` | a rule that spans folders no single README covers | with the paths it names |
| `docs/CONCEPTS.md` | how a subsystem works across packages, and its known gaps | when pointed to |

- **Present-tense facts that change what an agent does, and nothing else.** No past decision, no
  rejected alternative, no "since", "no longer" or "used to", no issue, phase or decision number,
  no dated measurement. A reason stays when it stops a wrong edit, written as a fact about now
  ("steps do not nest"), not as how it was settled. History is git's and the porting notes'.
- **Not what the code shows**: a signature, a file list or a default is read from the source. Name
  the file.
- **What loads on every edit costs every session.** Delete what you cannot tie to a wrong edit; do not
  move it elsewhere. A path rule or an area guide stays under about 8 KB, a root file under 200 lines,
  a `SKILL.md` under 500.
- **No test asserts the wording of a skill, a rule or a guide.** A test of one checks only what a machine
  can verify: that a path, command, flag or config key it names exists
- A `CLAUDE.md` beside a `KIT.md` is a stub: the `@KIT.md` import and the ownership comment, nothing
  else. A package's is exactly `@README.md`

## What the kit may assert in an app

The kit proves the kit; an app's gate asserts only what the app's own choices can break. Before adding a
check that runs in an app, name the app choice that would fail it. If you cannot, the check is kit-only.

- **Harm fails everywhere**: tenant isolation, role conformance, Node APIs, global scope, tool egress,
  secrets, binding parity, real platform limits
- **Opinion warns in an app and fails only here**: bundle ceilings, the look, naming, thin routes and
  pages, boundaries between the app's own domains. Go through `kitChoice` / `checkSeverity`; never read
  `.rocketflare.json` `app` inline
- A harm check is a kit check: its body a suite in `packages/kit-testkit/src/conformance/` or a scanner in
  `packages/kit-tools/src/checks/`, then a thin test in `packages/kit-testkit/checks/<kind>/`. Its
  exemptions live in the app's `kit-checks.ts` under a key in `KIT_CHECK_KEYS`, each with a reason
- A pin of the kit's own scaffold or defaults goes in `apps/web/tests/kit-only/`
- **A failure in the field over a legitimate app choice joins `scripts/lib/divergent-recipe.mjs` in the
  commit that fixes it.** A failure of `pnpm kit:divergent` is a kit defect, never a recipe edit. A choice
  that needs a seam the kit lacks is recorded `blocked: '<missing seam>'`

## Package boundaries

- `pnpm kit:boundaries` holds them. **Its baselines, and the thin-pages one, only shrink**: remove the
  crossing and run `--update`. `--update` also records new crossings without a word, so read its diff: it may only lose lines.
  Never edit or hand-merge a baseline, and never change a rule to silence a
  line without saying so in the commit
- A new public module joins `PACKAGE_ENTRIES` (kit-internal: `INTERNAL_ENTRIES`) in the commit of its
  first outside importer. Moving a file between packages usually means changing
  `scripts/lib/kit-packages.mjs`, not the path
- A lower kit-ai context that needs a later one takes the value as a parameter, or publishes an event
- A new contract that a package caller depends on arrives with its conformance suite
- A new public function that reaches a database and a tenant takes an `Actor`
- A guard that scans source takes its roots from `sourceRoots()` / `sourceFiles()`, and proves itself on a
  fixture tree
- A package file never imports `@/`, `@testkit` or a path out of its package

## Package tests run over the fixture app

A test in `packages/kit-*/tests/` reads only its package, the test kit and the fixture app
(`@kit-app/<module>`), never `@/…`. A claim about this checkout is kit-only. After changing a file the
fixture holds, or a kit table, run `node scripts/codemod/kit-app-fixture.mjs`.

## Generated files

- **After any edit under `packages/kit-*`, a README included, run `pnpm kit:regen`.** It writes the
  exports, the ledger, the plugin API doc and the release manifest in the order that works
- On a merge conflict in a generated file take either side, finish the sources, then run it. Never
  hand-merge one
- A change to a public export is declared in its porting note's `exports`. A removal or an incompatible
  change needs the row deprecated in a released ledger first, and ships at least one minor later
  (`CONTRIBUTING.md`, "Changing the public surface")

## Verifying a change

- Before the first push of a pull request that touches `packages/kit-*`, a plugin entry, the rename or a
  workflow: `pnpm ci:local`. After a failure, `pnpm ci:local --failed`, then the whole run once. A new CI
  step is mapped in `scripts/lib/ci-local.mjs`, a new kind of file a job depends on in
  `scripts/lib/job-paths.mjs`
- When a copy job catches what the gate passed, add the test to `CAUGHT` in `scripts/lib/copy-tests.mjs`
- **A change to the platform seam is verified on the real artefact too**: `pnpm seed` under plain Node,
  and `pnpm dev` on a free `DEV_PORT`. The tests alias `cloudflare:workers`, so they pass an import
  mistake
- A change to access control proves its tests with mutations, and reports the table
- Model ids, prices and request rules: the `kit-models` skill

## Releases

- `pnpm kit:release <version>` (`CONTRIBUTING.md`, "Cutting a release"). Between the release commit and
  the tag, run the `--verify-release` command it prints. **A release tag never moves**: every app's
  upgrade refuses one that has
- Never rename a file under `packages/kit-*` by case only: an app on macOS or Windows cannot take it
- A new kind of scaffold file that runs by itself (a hook, a workflow, a script) gets a rule in
  `packages/kit-tools/src/upgrade/runs-code.mjs`, so the upgrade report lists it
- A 0.x copy never upgrades to 1.0: it replants. The `0.52` branch takes security fixes only
