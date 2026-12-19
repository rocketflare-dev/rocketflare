# Maintaining the kit

This file exists only in the kit repository. The rename deletes it (`kitOnly` in
`packages/kit-tools/kit.json`), so an app built from the kit never loads it. It has no `paths:` front
matter on purpose: it is always loaded here.

## Kit-only guidance goes in kit-only files

Text about a tool or step that only the kit has belongs here, in `CONTRIBUTING.md` or under
`docs/plans/` (a plan for work not yet done, deleted once the work ships and the documents
describe it). Never in a file a copy receives: a `KIT.md` (the root's or a directory's), a
`CLAUDE.md` stub, `.claude/rules/kit/*.md`, `docs/CONCEPTS.md`. A copy receives those files, and
text about a tool it does not have tells its agent to run something that is not there. `tests/kit-only/kit-only-mentions.test.ts`
fails on a new mention; the fix is to move the text, not to add to its allowlist.

## What the kit may assert in an app

The kit proves the kit; an app's gate asserts only what the app's own choices can break. Before
adding a check that runs in an app, name the app choice that would fail it. If you cannot, the
check is kit-only.

- **Harm fails everywhere**: tenant isolation and RLS, the unscoped allow-list, instance checks,
  route and role conformance, Node APIs, global scope, job payload ids, tool egress and
  governance, secrets, binding parity, tenant cascade, real platform limits.
- **Opinion warns in an app** and fails only here: a kit-chosen number (bundle ceilings, chunk
  discipline), the look (design lint, contrast floors), unit boundaries between the app's own
  domains (plugins and the kit still fail), shared-imports, thin routes and pages, single-copy,
  naming conventions, uuid/timestamptz on app tables, the module registry. The driver seam fails
  only where the app runs more than one driver.
- One switch decides it: `isKitRepository` and `checkSeverity` in
  `packages/kit-tools/src/repository/kit-repository.mjs`. Never read `.rocketflare.json` `app`
  inline (`tests/kit-only/kit-switch.test.ts` fails on it).
- Every failure in the field over a legitimate app choice joins the divergent-copy recipe
  (`scripts/lib/divergent-recipe.mjs`) in the commit that fixes it. `pnpm kit:divergent` makes a
  copy that takes every choice in it and requires its own `pnpm gate` green and each expected
  `⚠ [kit-check] <id>` line printed; a failure there is a kit defect (warn in an app, read the
  app's own value, or move the pin kit-only), never a recipe edit. A choice that needs a seam the
  kit lacks is recorded `blocked: '<missing seam>'`, never faked by editing the kit. It is not a
  CI job: `kit:release` runs it before every tag (`--skip-divergent <reason>` is the loud escape),
  `pnpm ci:local --divergent` on demand (`CONTRIBUTING.md`, "The divergent copy").
- Harm suites run as kit checks, the always tier (`packages/kit-testkit/checks/<kind>/`,
  CONCEPTS §13.6): their bodies live in the kit packages, their app inputs and exemptions (each
  with a reason) in the app's own `apps/web/src/kit-checks.ts`, and an app's edit to one is a
  `⚠` line on every run, never a block. A new one: its body a suite in
  `packages/kit-testkit/src/conformance/` (marked `conformance('<id>', …)`) or a scanner in
  `packages/kit-tools/src/checks/`, then a thin `checks/<kind>/<name>.test.ts` that reads the app
  only through `testApp()`/`composedUnits()` and `kitCheckInput('<key>')`, failing on
  `unusedEntries(…)`; a new input key joins `KIT_CHECK_KEYS` in
  `packages/kit-contracts/src/checks.ts`. An opinion check goes through `kitChoice`; a pin of the
  kit's own scaffold goes to `apps/web/tests/kit-only/`.
- A package's own tests (`packages/<id>/tests/`) never run in an app's gate, an edited package's
  included (`gate/test-tiers.mjs`): `pnpm test --kit <id>` asks for them, `/rf-upgrade` runs them
  after a release is merged into an edit (the plan's `package-tests` items), and a failure there
  is judged, never a gate failure. Here every package's run.

The config and api checks joined the always tier (`checks/config/`, `checks/api/`). An app
receives no test of the kit's scaffold: the kit's tests of its own routes, pages and assembly are
kit-only (`apps/web/tests/kit-only/{api,ui,config}/`, projects `kit-only-api`, `kit-only-ui`,
`kit-only-ui-isolated`, `kit-only`). `apps/web/tests/kit-only/app-tests-scope.test.ts` fails any
test file under `apps/*/tests/` that is not an example surface's: a new kit test goes kit-only, to
a package's `tests/`, or (an app choice can fail it) to the always tier.

## Guidance in the kit repository

The kit's guidance is every `KIT.md` and `.claude/rules/kit/`: edit those. Each `CLAUDE.md` beside
a `KIT.md` is the stub a fresh copy starts with and the app's file from then on, so it holds the
`@KIT.md` import and the ownership comment and nothing else (`tests/kit-only/guidance-stubs.test.ts`).
A new directory's guidance is a `KIT.md` plus a copy of a stub beside it.

## The model catalogue

Model ids, prices, per-model request rules and picker lists go stale with every vendor release. The
`kit-models` skill (`.claude/skills/kit-models/`) refreshes them and proves every offered model live
with `pnpm kit:models-smoke`. The client stays the kit's own: no vendor SDK beyond
`@anthropic-ai/sdk`.

## Every CI job, locally

`pnpm ci:local` runs every job a pull request runs (the renamed, examples-removed and edited-package
copies and the CI plugins too), read from the workflows: run it before the first push of a pull
request touching `packages/kit-*`, a plugin entry, the rename or `.github/workflows/`. A new CI
step it cannot map fails `tests/kit-only/ci-local.test.ts`: map it in `scripts/lib/ci-local.mjs`
(`CONTRIBUTING.md`, "Every CI job, locally"). A copy job runs only when the change reaches its
path rule in `scripts/lib/job-paths.mjs`; a new kind of file a job depends on joins its rule.
`pnpm kit:release` runs the plugins job before every tag. After a failure, fix it and run
`pnpm ci:local --failed` (only the failed jobs, and in each only its failed test files; a job
the path rule skipped is not a failure), then the whole run once before the push.

The full suite runs once, in ci.yml's `gate`. The copy jobs run only what can differ on their
tree: `renamed` and `examples-removed` the copy's own tests (its whole gate; `renamed` puts back
the kit-only `checkout-manifest.test.ts` as a config test, the one proof a copy keeps no
kit-only file), `exit` those and
every kit package's over the fixture app (a renamed copy, one kit-core file edited,
`TEST_KIT_PACKAGES=all pnpm gate verify test`), and `plugins` a list declared in
`scripts/lib/copy-tests.mjs` and read through `TEST_FILES_FROM`. When a copy
job catches a test the gate passed, add it to `CAUGHT` there and keep it selected;
`tests/kit-only/copy-tests.test.ts` holds the lists to the tree and to `kit.yml`.

## Thin pages

`pnpm kit:thin-pages` gives every file under `ui/pages/` a thin/fat verdict (`CONTRIBUTING.md`,
"Thin pages"). Its baseline, `scripts/kit-thin-pages-baseline.txt`, may only shrink:
move the work into kit-ui (`packages/kit-ui/src/hooks/`, `components/` or `display/`), then
`--update`. Never change a rule to make a line go away without saying so in the commit; a page that needs a decision goes in
`AWAITING_DECISION` with the decision in words.

## Package boundaries

`pnpm kit:boundaries` holds the kit to its `packages/kit-*` boundaries
(`CONTRIBUTING.md`, "Package boundaries").

- Four baselines, and all may only shrink: imports that cross a package line
  (`scripts/kit-boundaries-baseline.txt`), reads of a binding off an env object in kit code
  (`scripts/kit-boundaries-bindings-baseline.txt`), imports from a context inside `kit-ai`
  to a later one (`scripts/kit-boundaries-contexts-baseline.txt`), and imports of a package's
  module the importer may not reach (`scripts/kit-boundaries-internal-baseline.txt`).
- Every package lists its public modules (`PACKAGE_ENTRIES`) and the ones only other kit
  packages may import (`INTERNAL_ENTRIES`), written as subpaths (the place `LAYOUT` in
  `scripts/lib/kit-layout.mjs` gives the file; `movedPathOf` is the one lookup). A new
  module meant for callers joins its package's list in its group, in the same commit as its first
  importer from outside. A plugin imports only the declared plugin entries (kit-sdk's, the
  contracts' and CLI's plugin entries, the test kit), never a deep path, and no baseline records
  one. After a change to a plugin entry, run `pnpm kit:regen` (it writes the ledger and the
  plugin API doc): `plugin check` reads the ledger by name.
- `kit-ai` holds four contexts, lowest first: `spend`, `inference`, `knowledge`, `conversation`
  (`contexts` in the map, each claiming folders of the package's tree). A new kit-ai file goes in one of them. If it
  needs a later context, take the value as a parameter or publish an event; do not add a line.
- After removing a crossing or a read, run `pnpm kit:boundaries --update` and commit the shorter
  file. Never edit a baseline by hand, and never hand-merge one: resolve the source, run
  `--update`, and check the result holds no line that neither parent had.
- The conformance rule runs with it: a contract a package caller depends on
  (`scripts/lib/kit-conformance-contracts.mjs`) has a suite marked `conformance('<id>', …)`
  (the test kit's private `conformance/index.ts`), or a line in `scripts/kit-conformance-baseline.txt`, which only
  shrinks. A new contract arrives with its suite; correct a declaration's callers or status from
  what the rule prints, never to silence it (`CONTRIBUTING.md`, "Package boundaries"). A route contract
  (`route:<area>`, `offers: ./routes/<area>`) is covered only when its suite imports every route
  a package caller imports and no caller keeps a path literal under its prefixes; kit-cli may hold
  none at all (`CONTRACT_ONLY_CALLER_PACKAGES`).
- The actor rule runs with it (`scripts/lib/kit-actor-rule.mjs`): a function a PUBLIC entry
  exports (a server package's public tier, or the server-side plugin entries, the shell barrel's
  own functions included) whose parameters reach a database and a tenant must reach `Actor` by
  type (a scope picking `'actor'`, a context, an `Actor`), be a constructor, or be named in
  `ACTOR_EXEMPT` with a kind the checker confirms (`deprecated`: tagged `@deprecated`, reason
  `deprecated: carried to the plugin majors`; `read-only`: its body writes nothing; `by-design`:
  a reason).
  `scripts/kit-actor-baseline.txt` holds the rest and only shrinks. A new public function gets an
  actor; never add a baseline line.
- `--report` lists what is left by package and kind; `--matrix` shows every import between
  groups, then between kit-ai's contexts.
- Import a type by name. Deriving it with `Parameters<typeof fn>` or `ReturnType<typeof fn>` to
  keep an import out of the lint hides the dependency and is not accepted.
- The package map is `scripts/lib/kit-packages.mjs`. Moving a file between packages usually means
  changing the map, not the path.
- Where source lives is `packages/kit-tools/src/repository/source-roots.mjs`, and every guard reads it: a new guard that
  scans source takes its roots from there (`sourceRoots()`, or `sourceFiles()` in tests) and
  proves the package case on a fixture tree, never a hard-coded `apps/web/src`.
- A package file never imports `@/`, `@testkit` or a path out of its package: the lint reports it
  as a leaving import, and the Vite/Vitest plugin and the package's own typecheck refuse it.

## The ledger

`packages/kit-tools/ledger/<package>.json` is generated by `pnpm kit:ledger` (`CONTRIBUTING.md`, "The ledger"):
one hash per export of every kit package's entries. A change to a kit package's exported shape
regenerates it in the same commit (`pnpm kit:regen`; `kit.yml` runs `kit:regen --check` and
`kit:ledger --registries`). Never edit or hand-merge a ledger file: take either side, then run
`pnpm kit:regen` after the merge.

A change to a PUBLIC row is declared in its fragment's `exports` (`compatible`, `breaking`,
`removed`; `docs/upgrades/unreleased/README.md`); `release-check --unreleased` fails an
undeclared one once the last release shipped a ledger (1.0.0 is the first: 0.52.0 shipped none).
A removal or incompatible change needs the row deprecated in a RELEASED ledger first
(`@deprecated Use X.` or `No replacement: …`, one name per export statement), and ships at least
one minor later. `pnpm kit:ledger --diff` shows what the rule sees. The worked example, adding a
module, the generated files and their commands, and each `kit:boundaries` line:
`CONTRIBUTING.md`, "Changing the public surface". What an app may rely on: `docs/KIT-API.md`.

## Verifying a change

- A change that touches the platform seam is verified on the real artefact as well as by tests:
  `pnpm seed` under plain Node, and `pnpm dev` (the Worker in workerd inside Vite) on a free `DEV_PORT`. The test
  runner aliases `cloudflare:workers`, so an import mistake passes every test.
- A change to access-control code proves its tests with mutations and reports the table.

## After editing a package

Any edit under `packages/kit-*` (a README included) changes the release manifest. Run
`pnpm kit:regen`: one pass writes every generated file in the order that works (the package tree
and `exports`, the ledger, the plugin API doc, the reference plugin's `uses`, the release manifest
last), then run the checks (`CONTRIBUTING.md`, "The release manifest"). `pnpm kit:regen --check`
writes nothing and lists what is stale. The gate's first step, `kit:verify`, fails on a stale
`packages/kit-tools/release.json`. When `release.json` or a ledger file conflicts in a merge, never
hand-merge it: take either side, finish the merge of the sources, and run `pnpm kit:regen`.

## Package tests run over the fixture app

A test under `packages/kit-*/tests/` reads only the test kit's fixture app
(`packages/kit-testkit/kit-app/`): it names the fixture as `@kit-app/<module>` and
`@kit-app/shared/<module>`, never `@/…`, `@testkit/…` or `@rocketflare/shared/…`, and it reads no
file outside its package and the test kit. It runs in the package projects
(`packages/kit-testkit/src/setup/pkg-vitest.config.ts`) on `<test db>_kit`, in the kit and in an
app that asks (`pnpm test --kit <id>`), and means the same in both. A claim about a checkout (its
ports, its `replanted` record, its routes, the kit's own tree) is kit-only:
`apps/web/tests/kit-only/`. `tests/kit-only/package-tests-scope.test.ts` holds the rule: every
kit package (kit-evals aside) runs over the fixture app, and no package test reads past its
package and the test kit.

The fixture app is a snapshot of the kit's scaffold (the server, the UI assembly, the contracts and
the test harness, with no domain and no plugin), written with its migrations by
`node scripts/codemod/kit-app-fixture.mjs`. Run it after changing a file the snapshot holds, or a
kit table; `tests/kit-only/kit-app-fixture.test.ts` fails while it is stale. Moving a package's
tests over: `node scripts/codemod/pkg-tests-fixture.mjs <id> --apply`, add the id to
`FIXTURE_APP_PACKAGES` (kit-tools' `gate/test-tiers.mjs`), drop its baseline lines, move any test
of a checkout fact to kit-only, and run the package's tests (`pnpm test pkg packages/<id>`).
kit.yml's `exit` job runs every package's tests in a renamed copy with an edited kit-core file
(`TEST_KIT_PACKAGES=all`); a copy's other facts (ports, folders, records) cannot reach a package
test.

## Releases and the 0.x line

- A 1.x app upgrades with `pnpm kit:upgrade`, which runs the target release's upgrader and lists
  the release's porting notes in its report (a breaking change needs no registered app-side
  step: the note's "How to apply" is it). A change a copy must act on has a fragment in
  `docs/upgrades/unreleased/` (`docs/upgrades/README.md`). A new kind of scaffold file that runs
  code on its own (a hook, a workflow, a script) gets a rule in
  `packages/kit-tools/src/upgrade/runs-code.mjs`, so the report lists it.
- `pnpm kit:release` refuses an untracked file under `packages/kit-*` (the manifest would list
  it, the tag would not hold it) and a file renamed by case only since the last release (an app on
  macOS or Windows could not take it). Between the release commit and the tag, run
  `node packages/kit-tools/bin/upgrade.mjs --verify-release .`, which the release prints: the
  check every app's upgrade makes of what it fetches. A release tag never moves: an app's upgrade
  refuses one that has.
- A 0.x copy never upgrades to 1.0: it replants. 0.x releases come from the `0.52` maintenance
  branch, cut from tag 0.52.4, which takes security fixes only until every copy is replanted.
