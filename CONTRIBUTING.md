# Contributing

Welcome — thanks for your interest in Rocketflare.

Rocketflare is maintained by [Clifton Cunningham](https://github.com/cliftonc) and community
contributors. All contributions are reviewed and approved by the maintainer.

Ways to contribute:

- [Submitting a bug report](#bug-report)
- [Submitting a feature request](#feature-request)
- [Providing feedback](#feedback)
- [Contribution guidelines](#contribution-guidelines)

## <a name="bug-report"></a> Submitting a bug report

Open an [issue](https://github.com/rocketflare-dev/rocketflare/issues/new) with a title starting
"Bug: ". Include the command you ran, the output, and whether a fresh clone following `SETUP.md`
Part 1 reproduces it. Security issues go through [`SECURITY.md`](SECURITY.md), not a public issue.

## <a name="feature-request"></a> Submitting a feature request

Open an [issue](https://github.com/rocketflare-dev/rocketflare/issues/new) with a title starting
"Feature Request: ". Say which subsystem it belongs to (`docs/CONCEPTS.md` has one section per
subsystem, each ending in **Known gaps** — check there first; many good ideas are already listed as
deliberate omissions with a reason).

## <a name="feedback"></a> Providing feedback

- Start a thread in [Discussions](https://github.com/rocketflare-dev/rocketflare/discussions).
- Mention the maintainer on [BlueSky — @cliftonc.nl](https://bsky.app/profile/cliftonc.nl).

## <a name="contribution-guidelines"></a> Contribution guidelines

- [Setup](#setup)
- [Repository structure](#repository-structure)
- [What a change must include](#what-a-change-must-include)
- [Running tests](#running-tests)
- [Commit message guidelines](#commit-message-guidelines)
- [PR guidelines](#pr-guidelines)
- [Cutting a release](#cutting-a-release)
- [Architecture guidelines](#architecture-guidelines)

### <a name="setup"></a> Setup

Node 26 (`.nvmrc`), pnpm 10 (`corepack enable` reads `packageManager`), Docker; macOS or Linux
(Windows: WSL2). Then:

```bash
git clone https://github.com/rocketflare-dev/rocketflare.git && cd rocketflare
bash packages/kit-tools/bin/bootstrap.sh        # toolchain → install → .dev.vars → Postgres → migrate → seed --demo → pnpm dev, signed in
pnpm test:db:up && pnpm test     # the full suite against a throwaway Postgres on :5433
```

The bootstrap is [`SETUP.md`](SETUP.md) Part 1 as one re-runnable command — every step prints a
`✔ n/10` verification line; the numbered steps there are what it runs, for doing it by hand or
debugging one step (`pnpm preflight` is the read-only check). No external credentials are needed:
magic links are logged; chat, agents and embeddings run on Workers AI through a logged-in Cloudflare
account, or answer 503 with `bash packages/kit-tools/bin/bootstrap.sh --offline` (`DEV_WORKERS_AI=off` in `.dev.vars`; no
tracked file changes) until a key exists. If you are working somewhere Docker cannot run, `pnpm web test:config` and
`pnpm --filter @rocketflare/cli test` need no database; the `api`, `api-isolated` and `ui` projects do.

### <a name="repository-structure"></a> Repository structure

A pnpm workspace; `CLAUDE.md` is the map and every significant directory has its own `CLAUDE.md`.

- 📂 `packages/kit-*/` — the twelve kit packages: the kit's code, the release's bytes until an app edits them.
  Each `README.md` says what the package holds, how to test it and where a new thing goes. The
  tooling a copy runs is `packages/kit-tools/` (`bin/`, one file per command)
- 📂 `apps/web/` — `@rocketflare/web`: the app's scaffold for the Cloudflare Worker and the React UI
  (routes, pages, the assembly files), plus `wrangler*.toml`, `migrations/`, `scripts/` (the app's
  own scripts), `tests/`
- 📂 `apps/cli/` — `@rocketflare/cli`: the `rocketflare` command-line client, assembled from kit-cli
- 📂 `packages/shared/` — `@rocketflare/shared`: the app's zod contracts (the kit's are in
  `packages/kit-contracts/`), private, consumed as TypeScript source
- 📂 `docs/` — `CONCEPTS.md` (how each subsystem works and its known gaps), `ADAPTING.md`,
  `DEPLOY.md`, `RLS.md`, `KIT-API.md`, `ledger/` (generated), `upgrades/` (one porting note per
  release), `plans/` (the kit's design history)
- 📂 `scripts/` — the kit repository's own tooling, all `kitOnly`: the release cutter
  (`release.mjs`), the ledger, the release manifest, the boundary and thin-page checks, the
  codemods, the nudges and `install.sh`; `replant.mjs` with `replant/`, the crossing of a 0.x copy
  to 1.0 ([below](#replant)); and `upgrade.mjs` over `lib/replant.mjs`, the refuser a 0.x copy's
  `kit:upgrade` reads from the kit's tag. A copy receives none of `scripts/`
- 📂 `.claude/rules/kit/` — layer conventions, loaded by path when you or a coding agent touch that
  layer; `.claude/rules/kit-maintainer.md` — the maintainer's rules, always loaded here and never
  in a copy; `.claude/skills/` — the `rf-*` skills

### <a name="what-a-change-must-include"></a> What a change must include

The repo's **non-negotiables** are listed in `CLAUDE.md`; the ones contributors hit most:

- **The gate is green**: `pnpm gate` before every commit (it starts the test database itself).
  `typecheck` regenerates `apps/web/worker-configuration.d.ts` — commit it if it changed.
- **Every CI job is green before the first push** of a pull request that touches
  `packages/kit-*`, a plugin entry, the rename or a workflow: `pnpm ci:local`
  ([Every CI job, locally](#ci-local)).
- **A behaviour change adds a porting-note fragment, `docs/upgrades/unreleased/<slug>.md`.** People
  are running copies of this kit that were detached and renamed; they absorb your change by running
  `/rf-upgrade`, which is guided by those notes. A change with no note never reaches them. One file
  per pull request, so parallel pull requests never conflict over it: `docs/upgrades/README.md`
  has the shape (steps unnumbered; `order: first` for a step that must come first), and CI fails a
  pull request that touches `apps/**` or `packages/**` without one. An entry in the single
  `docs/upgrades/unreleased.md` is still accepted, but a new change writes a fragment.
- **Never rewrite released history.** Every copy pins a kit commit in its `.rocketflare.json`; a
  force-push over a released tag orphans each one of them, permanently. Releases are cut with
  `pnpm kit:release <version>` and the tag gate refuses one without its porting note.
- **Contracts first**: a new or changed API surface starts as a zod schema in
  `packages/kit-contracts/src/` (the kit's) or `packages/shared/src/` (the app's), then the route validates with it, then the UI/CLI parse with it.
- **Tenant isolation**: every domain query filters by the tenant from the auth context; every tenant
  table calls `tenantIsolation()`; every analytics cube scopes its SQL and has a case in
  the analytics plugin's own `cube-isolation.test.ts`.
- **Routes enqueue, never run** long work; concurrency is a database claim row, never a `Map`.
- **Two tomls, one shape**: a binding, cron or `[vars]` key is added to both `wrangler*.toml` files.
- **A package edit regenerates what records it**: the ledger, then the release manifest, then
  the checks ([The release manifest](#release-manifest) has the order).
- **Docs in sync**: a behaviour change updates `docs/CONCEPTS.md` (and its "Known gaps"), `SETUP.md`,
  `docs/DEPLOY.md` or the relevant `.claude/rules/kit/*.md` in the same PR. The table in
  `.claude/rules/kit/code-quality.md` says which.
- **No secrets** in a toml, a test, a fixture comment or a response body; `gitleaks` runs in CI over
  the full history.

### <a name="running-tests"></a> Running tests

Tests run under Node against the real Hono app and a **real Postgres** on port 5433
(`pnpm test:db:up`; a database per checkout, so worktrees never share one), never a mock database. `apps/web/vitest.config.ts` defines the projects; the main ones:

| Project | Needs a database | Covers |
|---|---|---|
| `api` | yes | routes, services, queue consumers, Workflow steps, cron tasks, the Durable Object's RPC |
| `api-isolated` | yes | the same, for files marked `// @vitest-isolate` (they mock modules or globals) |
| `ui` | no (jsdom) | components, hooks, providers, streaming and websocket clients |
| `config` | no | wrangler parity, env schema, permissions matrix, pure helpers, the tooling |
| `kit-only`, `kit-only-ui`, `kit-only-ui-isolated` | no | the kit repository's own tests (`apps/web/tests/kit-only/`), its scaffold pages' and config among them, never in a copy |
| `kit-only-api` | yes | the kit repository's own tests of its routes and schema assembly (`apps/web/tests/kit-only/api/`), never in a copy |

A kit package's tests live in it, `packages/<id>/tests/{api,ui,config,cli}`, and run in the
package projects (`pkg-*`, `packages/kit-testkit/src/setup/pkg-vitest.config.ts`) over the test
kit's fixture app, `packages/kit-testkit/kit-app/` (kit-evals' in `apps/evals`). A test
reaches its own package by a relative path and another package only by its public or `internal/`
entries; `tests/kit-only/test-imports.test.ts` holds that. Each package README's "Testing it"
names its commands, e.g. `pnpm test api config packages/kit-mcp/tests`. Here every package's
tests run; a copy collects only the packages `pnpm test --kit` (`TEST_KIT_PACKAGES`) names, an edited one's
neither (`gate/test-tiers` in kit-tools, `docs/CONCEPTS.md` §13), so the "Gate on a renamed copy" jobs run the app's tests alone
(and `renamed` one kit-only test it puts back, `checkout-manifest`: a copy carries no kit-only file).

```bash
pnpm test                       # every package
pnpm web test:api               # or test:ui, test:config
pnpm --filter @rocketflare/cli test
pnpm test:coverage
```

**Kit-only tests** (`docs/CONCEPTS.md` §13) live in `apps/web/tests/kit-only/` (their jsdom ones in
`kit-only/ui/`) and nowhere else: a test belongs there when it is true of the kit repository and of
nothing made from it — the porting notes and the root version being the kit's (`release-notes`),
the release and rename machinery (`release-lib`, `release-root`, `rename-lib`,
`rename-safe-identifiers`), the maintainer nudge hooks, the plugin CI that plugin repositories call
from the kit, the manifest's kit-state claims (`kit-only/kit-manifest.test.ts`), the 0.x
upgrader's refuser (`upgrade-replant`), the package map and its guards (`kit-boundaries`, `kit-packages-moved`,
`package-readmes`, `source-comment-paths`, `test-imports`), the codemods, the ledger, the kit's
own doc guards (`gate-string`), the rf-security runner (`rf-security/`), and the kit's exact
composition (`kit-only/ui/assembly-nav.test.tsx`, `kit-only/ui/home.test.tsx`, the
`*-composition` tests). The tests of the tooling a
copy runs (the gate, the bootstrap, provisioning, the plugin tool, the dev helpers) are kit-tools'
own, in `packages/kit-tools/tests/`. `packages/kit-tools/bin/rename.mjs` deletes the directory — and every other
`kitOnly` path: the maintainer scripts, their package.json scripts and `.claude/settings.json`
hooks — when a copy is born and unwires `--project kit-only`; both kit-only projects are
registered only while the directory exists;
`kit:upgrade` never adds one; `apps/web/tests/kit-only/kit-tools/checkout-manifest.test.ts` holds
the kit's side of it.

Conventions (`.claude/rules/kit/testing.md`): tests never truncate tables — create unique data and let
it stay; a file that uses `vi.mock` / `vi.stubGlobal` / `vi.spyOn(globalThis…)` starts with exactly
`// @vitest-isolate`; every API test file has a tenant-isolation assertion, a 401, a wrong-role 403
and one error-envelope check. A new job type, cube, fact table, agent or realtime event has a named
test shape in that file — follow it.

### <a name="ci-local"></a> Every CI job, locally (`pnpm ci:local`)

`pnpm gate` is one of the jobs a pull request runs. The others gate a TRANSFORMED tree: the
checkout renamed to `my-app`, the same with every example removed, the same with a kit-core file
edited, and the plain one with the published CI plugins installed (`kit.yml`). A change can pass
`pnpm gate` and fail only there, and CI is a slow and costly place to find out. `pnpm ci:local`
runs them all here:

```bash
pnpm ci:local --list            # the jobs, their steps, and what each step runs locally
pnpm ci:local                   # every job; a summary table, exit 1 if one fails
pnpm ci:local plugins renamed   # some of them, by id (a job named here always runs)
pnpm ci:local --plugins         # every job, the plugins job even when no plugin path changed
pnpm ci:local --all-jobs        # every copy job, whatever changed (--dry-run: what would run, and why)
pnpm ci:local --jobs 2 --keep   # fewer at once; keep the worktrees (`--clean` removes them)
pnpm ci:local --failed          # only the jobs that failed last time, and in each only what failed
pnpm ci:local --no-reuse        # run ci.yml's gate job whole even when `pnpm gate` passed on this tree
```

Run it before the first push of any pull request that touches `packages/kit-*`, a plugin entry
(`docs/plugin-api.md`), the rename (`packages/kit-tools/bin/rename.mjs`, `kitOnly`, the example
recipes) or `.github/workflows/`, and after a change that made one job fail.

- **What it runs** is read from the workflow files, never listed twice: every job of a workflow a
  pull request triggers (`ci.yml`, `kit.yml`), its `run:` steps as written with their `env:`. The
  few things a laptop cannot run as written are mapped in one place, the tables in
  `scripts/lib/ci-local.mjs`: the setup actions, `$RUNNER_TEMP` / `$GITHUB_OUTPUT`, the `${{ }}`
  expressions, CI's hard-coded test database (`localhost:5433/<db>` becomes the worktree's own,
  `<db>_<hash>`), and gitleaks (the binary on PATH, skipped with a note when there is none).
  Anything else, a new expression, action, runner variable or job key, stops it before it starts,
  and `tests/kit-only/ci-local.test.ts` fails on it: a new CI job or step needs a line there.
- **A copy job runs only when the change can reach its tree**: the rules and why are in
  `scripts/lib/job-paths.mjs`. A new kind of file a job depends on joins its rule.
- **The full suite runs once**, in ci.yml's `gate`. A copy job runs what can come out differently
  on its tree: `renamed` and `examples-removed` run the copy's whole gate, which already collects
  only the copy's own tests (no kit package's, no kit-only); `exit` runs those and every kit
  package's over the test kit's fixture app, on the renamed copy with one kit-core file edited
  (`TEST_KIT_PACKAGES=all pnpm gate verify test`, `PACKAGE_TEST_JOBS` in
  `scripts/lib/copy-tests.mjs`); `plugins` runs a list, declared there with why each line is
  there, written by `node scripts/copy-tests.mjs plugins` before the job changes the tree and read
  by the gate through `TEST_FILES_FROM`. `plugins`: the plugins' own tests, the app's, and the tree guards that scan this
  checkout (config and kit-only tests that build no throwaway world). `CAUGHT` there records every
  test a copy job caught while the gate passed; `tests/kit-only/copy-tests.test.ts` keeps each
  selected, every glob matching, every copy job in `kit.yml` declared, and a list from growing
  back into the whole suite. A copy job that catches a new one: add it to `CAUGHT`, and to the
  list (a glob, the rule, or an extra with why).
- **The gate job reuses a `pnpm gate` that passed on the same tree**
  (`packages/kit-tools/src/gate/gate-record.mjs`) and still runs gitleaks; `--no-reuse` runs it
  whole. No other job is skipped this way: each gates a tree `pnpm gate` never saw.
- **What tree**: HEAD plus the working tree, untracked files included (ignored ones not),
  committed to a throwaway snapshot so the `git ls-files` scanners see it. CI tests the merge of
  the pull request into `main`; rebase first when `main` has moved.
- **Each job** gets its own scratch worktree (`rf-ci-local/<run>/<job>` beside the checkout), its
  own `pnpm install --frozen-lockfile` and its own test database on the shared test server
  (started when nothing holds :5433/:4433). A CI job has a runner to itself; here the jobs share
  one machine, so each gate's vitest gets its share of the forks (`TEST_MAX_WORKERS`, at least 3): the full suite, when it runs, ci.yml's `gate` and the run's longest job, half the machine, the copy jobs the other half between them; with it reused, every job runs at once and they share the machine evenly (three at once while the full suite runs; `--jobs` sets it). Logs go to `$TMPDIR/rf-ci-local-<run>/`.
- **Cleanup**: each job's worktree, the containers whose compose directory is inside it and the
  databases labelled with its path are removed on every exit, unless `--keep` (the logs stay); the
  next run sweeps what a killed run left. It never stops or removes a container it did not start.
- **A busy machine**: the jobs share this machine and the shared test server with whatever else
  runs on them; three at once beside another checkout's test run took 5 s test limits on tests
  that take 0.2 s alone. The summary says when a job failed on time limits alone: run that job
  by itself, or with `TEST_LATENCY_FACTOR=2` (passed through to every job; it only raises the
  limits), before reading it as a regression.
- **`--failed`**: every run records each job's result in `.test-results/ci-local.json`
  (git-ignored; each job run replaces its entry), with the failed test files its `pnpm test`
  recorded. `--failed` re-runs only the jobs that failed: one whose gate failed in its test step
  alone runs its setup steps (install, rename…), then `pnpm gate --failed test build` over that
  record; one that failed anywhere else (install, lint, typecheck, a setup step) runs whole. It
  prints which and why, and with nothing failed it runs nothing. A job its path rule skipped is
  recorded as skipped, not failed, so `--failed` never runs it; a copy job re-runs under
  `--failed` only when it ran and failed.
  Then run every job before a push.
- **One holder of the test servers**: the run holds the machine-wide test-server lock that
  `pnpm test` takes (`packages/kit-tools/src/gate/test-lock.mjs`), so another checkout's `pnpm test` or
  `ci:local` waits for it instead of sharing the servers; its own jobs inherit it. `--no-wait`
  fails at once when another run holds it. `pnpm kit:release` holds no lock itself: its
  `ci:local plugins` takes it (waiting for another checkout's run).
- **Not run**: `evals.yml` (real models, a labelled pull request only: `pnpm eval`) and
  Blacksmith's "Proof" check, which is not a workflow in this repository.

### <a name="kit-divergent"></a> The divergent copy (`pnpm kit:divergent`)

The kit proves the kit; an app's gate asserts only what the app's own choices can break.
`pnpm kit:divergent` proves the second half: it makes a copy of the tree as it is (HEAD plus the
working tree, in a git worktree under `../rf-divergent/`), applies every divergence in
`scripts/lib/divergent-recipe.mjs` (a hyphenated slug, single tenancy, its own roles with a
confined one, its own themes, nav, Home, domain, cron, flags, seed and `kit-checks.ts` exemptions,
the examples and optional features removed, edited kit-core and kit-ui files, provisioned
Hyperdrive and email blocks, moved test ports, a larger tree…), commits each, then runs the copy's
own `pnpm gate`. It requires exit 0 and, for each divergence that should warn, its
`⚠ [kit-check] <id>` line, and prints a table: divergence, source, applied or blocked, gate effect.
Every exit removes the worktree, the containers the copy started and its test databases (never the
shared test server or its volume). `--keep` leaves the copy, `--no-gate` stops after the recipe,
`--only <id,…>` applies some (with what they need), `--list` prints the recipe.

- **When it runs**: `pnpm kit:release` runs it after the plugins gate and before anything is
  written, and refuses on a failure (`--skip-divergent "<reason>"` skips it, said loudly);
  `pnpm ci:local --divergent` runs it on demand. It is not a CI job (two minutes or so: an app's gate is short).
- **A failure is a kit defect**: a legitimate app choice failing the copy's gate means the kit
  asserts something only the kit holds. Fix the kit (warn in an app through `kitChoice`, read the
  app's own value, move the pin to `apps/web/tests/kit-only/`), never the recipe.
- **The rule**: every field failure over a legitimate app choice joins the recipe in the fix's
  commit, as `{ id, reason, source, apply, needs?, expect?, blocked? }` (`source` the field row).
  A choice that needs a seam the kit lacks is `blocked: '<missing seam>'`: printed, never applied,
  never faked by editing the kit.
- **Checks over the copy** (`CHECKS` in the recipe) run before its gate: `gated-steps` plans the
  copy's upgrade to the next release over the pending fragments (`scripts/lib/note-gates.mjs`) and
  fails on an unreadable step condition, or on a gated-out step listed as an item.

### <a name="rehearse-upgrade"></a> Upgrade rehearsals (`scripts/rehearse-upgrade.mjs`)

The copy cannot express an upgrade (it gates this tree, not an older release's). Before a release,
`node scripts/rehearse-upgrade.mjs --out <dir> <app checkout>…` cuts a scratch release from HEAD
(a clone under `../rf-rehearse/`, `kit:release` with its gates skipped loudly, `--verify-release`,
a local tag) and, per app, upgrades a throwaway worktree of its HEAD (`pnpm install`, the plan,
`--apply`, `pnpm gate`). `rehearsal.json` and `rehearsal.md` in `--out` (never in the kit or an
app) give per app the porting-note items with the step conditions stripped and as gated, the
conflicts, merged scaffold, suggestions, files taken whole, items by kind and the gate's result.
An app checkout is only read: the worktree, its containers and test databases are removed
(`--keep` leaves them; `--kit <repo>` reuses a built release; `--no-gate`, `--plan-only`). Its
fixture test, `apps/web/tests/kit-only/rehearse-upgrade.test.ts`, holds the merged-scaffold and
suggestion cases over an app born at 1.5.0.

### <a name="commit-message-guidelines"></a> Commit message guidelines

```
<subject>
<BLANK LINE>
<body>
```

Subject in the imperative, under 72 characters, no trailing period; the body says *why* and what a
reader should know (the doc that changed, the test that pins it). Example:

```
Queue the access-request decision email

The route answered only after Resend returned; a provider outage failed
the approval. Enqueue email.send instead — the consumer retries with backoff.
```

> [!WARNING]
> Sign your commits before opening a PR — see GitHub's guide to
> [commit signature verification](https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification).

### <a name="pr-guidelines"></a> PR guidelines

1. Title: `[<area>] <subject>` — area is `web`, `cli`, `shared`, `docs`, `ci`, or a subsystem such as
   `auth`, `analytics`, `ai`.
2. The description says what changed, why, and how you verified it (the gate, plus any manual check
   from `SETUP.md`).
3. Tests for the feature or the bug, in the project and shape above.
4. Docs updated in the same PR (see "Docs in sync").
5. One concern per PR; a rename or refactor travels separately from a behaviour change.

### <a name="cutting-a-release"></a> Cutting a release

Maintainers only. `SETUP.md` 3.7 is the release dance every copy of the kit deploys with; the kit
adds one step, because rocketflare.dev keeps its own copy of the release list.

1. `pnpm kit:release X.Y.Z`, then `node packages/kit-tools/bin/release-check.mjs --tag X.Y.Z` and the gate. If it
   warns that the changes touch auth, tenancy/RLS, the identity or plugin seams or AI tool binding,
   run a diff-scoped `standard` audit first (`/rf-security standard <previous>..HEAD`,
   [`docs/SECURITY-AUDIT.md`](docs/SECURITY-AUDIT.md) "Cadence"); it is a warning, never a failure.
   It folds every fragment in `docs/upgrades/unreleased/` and any entries in `unreleased.md` into
   the one note, then deletes the fragments. When it says the summary paragraph has several
   sentences, tighten it in the note and in `CHANGELOG.md` before you commit.
   **1.0.0 is the replant release**: no 0.x copy ports it (each replants), so a fragment saying
   `replant: true` marks it, and the note opens with the notice that says so, which is also its
   `CHANGELOG.md` line and so the one line an old copy's update check shows. `replant: true` on any
   other version is refused. A `breaking: true` change needs no registered app-side step: the 1.x
   upgrade report puts each note's "How to apply" in front of the person. The refusal's text is
   `replantGuide()`, twice and identical (`packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs`
   and `scripts/lib/replant.mjs`, held equal by `upgrade-replant.test.ts`): it names the first pin
   the replant takes (`REPLANT_FIRST_PIN`) and the guide, `docs/REPLANT.md`.
   **It runs the plugins gate before it writes anything**, on every release, patches included:
   `pnpm ci:local plugins`, the gate with every CI plugin installed, which CI runs only when a
   change reaches a plugin path (["Every CI job, locally"](#ci-local)). It takes about ten
   minutes; a failure stops the release with nothing written, naming the step and its log. Fix
   it and run `kit:release` again. A dry run says it would run it. `--skip-plugins-gate
   "<reason>"` skips it, loudly: for an upgrade rehearsal's scratch release, never a real one.
   **Then the divergent copy** (`pnpm kit:divergent`, ["The divergent copy"](#kit-divergent)):
   a copy taking every legitimate app choice in the recipe must gate green. A failure stops the
   release; `--skip-divergent "<reason>"` skips it, loudly.
   It also dispatches the plugin matrix (`plugin-matrix.yml`) against `main` before it writes
   anything, waits up to 10 minutes at the end, and prints `✔` or `⚠ <plugin> fails on main:
   <step>, <run>`. A warning, never a block: decide whether to fix the plugin or the kit first.
   It needs `gh` logged in; without it, it says the matrix was not checked.
2. `git add docs/upgrades/X.Y.Z.md && git commit -am "Release X.Y.Z" && node packages/kit-tools/bin/upgrade.mjs --verify-release . && git tag -m "Release X.Y.Z" X.Y.Z && git push origin main X.Y.Z`
   (the release prints this line). The `git add` matters: `-a` stages only tracked files, and the
   porting note is a new one. `--verify-release` checks the committed tree against its own
   `release.json`, the check every app's `kit:upgrade` makes of what it fetches. Before writing
   anything the release refuses an untracked file under `packages/kit-*`, which the manifest
   would list and the tag would not hold, and a file renamed by case only since the previous
   release, which an app on a case-insensitive disk could not take (rename it to a new name
   instead). Never move a tag once pushed: an app's `kit:upgrade` refuses a release whose tag moved.
   The tag is annotated (`git tag -m`), so a maintainer whose git signs tags (`tag.gpgSign`)
   signs it; no upgrader checks a signature yet (signing is planned with the long-term-support
   versions). The kit's `deploy.yml` skips deployment,
   since its tomls hold placeholders, and the tag runs `plugin-matrix.yml` against itself: every
   published plugin's latest release, plus all of them together. A red run is the report; its
   summary names each plugin's failing step and warning count. Nothing opens an issue.
3. **Publish the GitHub Release**, with the porting note as its body:
   `gh release create X.Y.Z --title X.Y.Z --verify-tag --notes-file <(awk 'f>=2; /^---$/{f++}' docs/upgrades/X.Y.Z.md)`.
   The `awk` drops the note's frontmatter. Nothing reads the Release (copies find a version by its
   tag) but it is what GitHub shows as "Latest". Publishing runs `deploy.yml` again, which skips
   deployment for the same reason as the tag, so the kit never has a draft Release to publish
   instead (`SETUP.md` 3.7 covers a copy that deploys).
4. **Update the site's changelog**, which never happens automatically. `rocketflare-www` stores
   the release list as committed data (`rocketflare-www/src/data/releases.ts`) so it can build without the kit. In a
   checkout next to this one, on a branch (a push to its `main` deploys):
   `npm run sync:releases` adds the entry from the new porting note's frontmatter with a `TODO`
   summary. Replace that with one line in the site's voice, then run
   `npm run check:releases && npm run build` and open a PR. Merging deploys rocketflare.dev.
   In a Claude Code session you are reminded of this step: `scripts/release-site-nudge.mjs` fires
   on the release commit (any commit that changes the root `package.json` version). The plugins
   monorepo carries the same hook, and there step 4 also means updating `rocketflare-www/src/data/plugins.ts`.

### <a name="plugin-release"></a> Cutting a plugin release

There is no `pnpm plugin:release`. From a kit checkout, run
`node scripts/release.mjs X.Y.Z --repo-root <plugin repository>`: the kit's own release script,
which detects a `plugin.json` beside a `package.json` (no `.rocketflare.json`) and stamps the
version into both instead of the kit's. A plugin repository may keep a thin shim that delegates
to a kit checkout. It folds the fragments in `docs/upgrades/unreleased/` and
`docs/upgrades/unreleased.md` into `docs/upgrades/X.Y.Z.md` and prepends the `CHANGELOG.md`
section: the headings and `previous` chain `pnpm plugin upgrade` walks.

### <a name="plugin-slot"></a> Adding a plugin slot

A field on `ServerPlugin` / `UiPlugin` (`packages/kit-sdk/src/plugin-types.ts`), `SharedPlugin`
or `CliPlugin`, with a doc comment saying what it merges into and what the host does NOT do. The
consumer reads the widened list (a closed set becomes `X = [...CORE_X, ...plugin X]`). In the
same commit: a case in `packages/kit-testkit/checks/config/plugins.test.ts` (or the registry's core test) as a pure
helper over a FIXTURE (a rule that runs only when a plugin is installed proves nothing),
`docs/CONCEPTS.md` §16 and the matching `.claude/rules/kit/*.md`. Never a slot that lets a plugin
revoke a grant (`cannot`), write a migration or edit a toml.

### <a name="kit-boundaries"></a> Package boundaries (`pnpm kit:boundaries`)

This tool is kit-repository-only, so it is described here and not in `CLAUDE.md` or
`docs/CONCEPTS.md`, which copies receive. Run `pnpm kit:boundaries [--report|--matrix|--json|--update]`;
`--update` after fixing a crossing or a binding read.

**The kit holds itself to its future package boundaries** (kit repository only, every file
`kitOnly`; the plan is `docs/plans/hybrid-kit-1-0.md` §6–§7): `pnpm kit:boundaries` places every
file of `apps/web/src`, `apps/cli/src`, `packages/shared/src` and every `packages/kit-*` folder
(and the app's eval suites, `apps/evals/suites`, its test setup and script entries, as shell)
in one of the twelve `packages/kit-*` packages (coarse on purpose: every
import across a package line becomes a public export to keep), the app's shell, a plugin's tree or a
domain (the map, `scripts/lib/kit-packages.mjs`, with the files to split first), parses every
import with `oxc-parser`, and fails a package importing the shell, a package listed after it, a
plugin, or a Cloudflare module or global type outside `kit-platform-cloudflare` — directly, or
by importing a type that carries one (`cloudflare-alias`). `kit-platform-cloudflare`
is `packages/kit-platform-cloudflare/src/**` (carved out of kit-core's `platform/**`) and the Workflow class. Type-only
imports count. Today's crossings are a ratchet, `scripts/kit-boundaries-baseline.txt`: a new one
fails, and so does a recorded one that no longer occurs, so a fix runs `pnpm kit:boundaries
--update` and commits the shorter file. Kit code types `env` as the registry's
`RegisteredBindings` (the app's `src/env.ts` registers `AppBindings`, so the type is unchanged in
the app and a record of unknowns in a package compiled alone), which names no Cloudflare type, so
a file that only passes `env` along crosses nothing. What is still platform work — a package file
READING a binding off `env` (`env.JOBS_QUEUE`, `c.env.FILES`, `const { AI } = env`,
`Pick<AppBindings, 'AI'>`, `c.env[name]`) — is a second kind, `binding-read`, ratcheted the same
way in its own file, `scripts/kit-boundaries-bindings-baseline.txt`, one line per file and
binding, with its own section in `--report`. A binding is a non-string member of the generated
`Env` or of `src/env.ts`; a bindings object is anything named `env`/`bindings`/`…Env`/`…Bindings`
or a `.env` member, never `process.env` (the rule's misses are listed in
`scripts/lib/kit-boundaries.mjs`). The shell and `kit-platform-cloudflare` may read bindings, and
a plugin may read the ones its own `plugin.json` declares. **Contexts inside a package** are a
third kind, `context`: a package may list `contexts`, ordered sub-groups that each claim folders
(or single files) of the package's own tree after the move (`folders`, paths under its `src/`;
a file in place is matched at the place the layout gives it), and a file
importing a later context of its own package is a crossing, ratcheted in
`scripts/kit-boundaries-contexts-baseline.txt` (every file of the package must fall in exactly
one context, like a file in one package). Only `kit-ai` has them (plan §17, decision 24):
`spend` (the budget engine and the usage ledger), `inference` (models, providers, the tool loop
and its governance, tracing, prompts, decisions), `knowledge` (documents, files, ingest, retrieval,
facts, the knowledge tools) and `conversation` (chat and AG-UI, and the files that assemble the whole
package: its unit, its Home sections, its schema slice). An import of a pure `export *` barrel
(the schema slice) is followed to the file declaring each name and recorded as
`<barrel>#<name>`, because the barrel re-exports every context. Context crossings are kept apart
from the package-level counts, which do not change when a package gains contexts; `--report`
and `--matrix` add a matrix between the contexts, and `--json` lists them as `contextLines`.
**Entries.** Every package lists what it offers outside itself, in the map, as **future
subpaths**: where the signed-off layout (`LAYOUT`, `scripts/lib/kit-layout.mjs`) puts the file in
`packages/<id>/src/`, a kit-internal module in its folder's `internal/`, so kit-core's
`src/org/members.ts` is `./org/members`, its `src/jobs/internal/producer.ts` (kit-internal)
`./jobs/internal/producer`, `packages/kit-ui/src/hooks/useAuth.tsx` is `./hooks/useAuth`; the three
packages the layout does not place yet keep folder roots (`PACKAGE_ROOTS`: `@testkit/unit` is
`./unit`). `movedPathOf` is the one lookup, and `subpathOf` reads it. Two lists, grouped by what each
module is for: `PACKAGE_ENTRIES`, the **public** modules an app's shell, its domains and its
plugins may import (kit-ui's is `KIT_UI_ENTRIES`), and `INTERNAL_ENTRIES`, the **kit-internal**
ones only another kit package may import. A module on neither is **private**. The lists were
taken from what was imported from outside each package (step 8 L2) and narrowed by step 8's N
slices to what an outside caller needs: 965 modules, 430 public, 130 kit-internal, 405 private
(the ok output, per package). `packageEntries(id)` reads them back with each module's tier and
file: the ledger and the Phase B codemod read that, and Phase B writes each listed module as one
key of the package's `exports`. An import from outside a package into a private module, from
the shell, a domain or a plugin into a kit-internal one, or from a plugin into a public module
that is not a declared plugin entry (`isDeclaredForPlugins`, `plugin check`'s declared entries;
defined in `surface.mjs`, so `pnpm plugin check` applies the same rule in a copy), is an
`internal` crossing,
ratcheted in a fourth baseline, `scripts/kit-boundaries-internal-baseline.txt` (empty): import
a public module that offers it, or, if callers are meant to use the module, list it in its
group in the same commit as its first outside importer. A `declare module '…'` augmentation
counts as a type-only import of the module it augments. An installed plugin's crossings are
never ratcheted and never recorded: `pnpm kit:boundaries` lists them, and `pnpm plugin check`
warns on each. The ok output prints, per package, its modules by tier and its
importers from outside by kind; `--json` lists `internalLines`, `pluginCrossings` and `entries`,
`--report` prints them. `kit-boundaries.test.ts` holds each listed module to one file of its
package, no module to two lists, every kit-internal module to an importer in another package,
the published plugin UI entries (kit-sdk's `ui-kit` and `ui-wiring`) to kit-ui's public
modules, and the plugin entries to the plugin surface (`LEDGER_ENTRIES` in a package are public
there). Tests
are outside the lint's scope (`packages/*/tests/**` and the app's `tests/`):
`tests/kit-only/test-imports.test.ts` holds them instead, to their own package by a relative path
and another's public and kit-internal entries only, and a kit-internal module reached only by a
package's tests counts as reached.
The ratchet covers the kit's files and the plugins it
vendors (a plugin surface whose source is the kit repository itself, the rule `pnpm plugin`
uses: `example-feature`); a plugin installed on top, as CI's plugin gate installs the published
ones, is classified and reported under `plugin:<id>`, but its own crossings are its
repository's business (`pnpm plugin check`) and never compared. `--report` (or `--json`) is the
work inventory for the move; `--matrix` is every import between groups, legal and illegal (row imports column), the
evidence for the order. The platform package sits above every platform-neutral server package
(it implements kit-core's `Platform`; only the shell imports it). CI runs the whole command in
`kit.yml`'s `kit-checks` job (so `pnpm ci:local` does too); the gate repeats the import, context
and binding ratchets as `tests/kit-only/kit-boundaries.test.ts`, which reads the tree, so
`pnpm gate --changed` selects it for any change in the map's scope (a test there pins that). The
conformance and actor rules run in the command alone. Known gaps: the
app's shell is held to the lists here, but a copy runs none of this, so a copy's shell
imports go unchecked; a Cloudflare type reached through a value's inferred type or a namespace import is not
followed; a dynamic import with a computed specifier is listed, not checked; a binding read off
an object under another name (`const e = c.env; e.FILES`) is not seen.

**Conformance** (plan §8.11): `pnpm kit:boundaries` also runs `scripts/lib/kit-conformance.mjs`.
`scripts/lib/kit-conformance-contracts.mjs` declares, per package and contract id, each contract a
package caller depends on: the database driver, the platform's capabilities, the unit hooks, the
route areas kit-ui's hooks and kit-cli's commands call. Its callers are derived (imports of the
names an `offers` entry lists; route literals under a `routes` prefix in kit-ui and kit-cli), and
the declared caller packages and status must match. A suite marks its contract with
`conformance('<id>', title, body)` from the test kit's `conformance/index.ts` (parsed, so a comment never counts;
the literal id is read without running it), and counts once a test file imports the name it is
bound to. A contract with callers and no such suite fails unless it is a line of
`scripts/kit-conformance-baseline.txt`, which only shrinks: `--update` drops a covered or
caller-less line and never adds one, and a line its committed version (`HEAD`, the merge base with
`origin/main`) lacks fails. A marker naming an undeclared id, and a package client calling a path
no route contract owns, fail too. A route contract with a module (`offers: ./routes/<area>`,
`packages/kit-contracts/src/routes/`) is covered only when the suites marked with its id import every
route a package caller imports from it and no caller still holds a literal under its prefixes; until
then it stays on the baseline and the summary counts it as reaching only some callers. kit-cli calls
every route through a contract (`CONTRACT_ONLY_CALLER_PACKAGES`): any path literal there fails.
`tests/kit-only/kit-conformance.test.ts` has the fixtures.

**Every guard already reads `packages/kit-*` and `packages/plugin-*`**, so moving a file into a
package never takes it out of a check. Where source lives is one list, `packages/kit-tools/src/repository/source-roots.mjs`
(`APP_SOURCE`, the package prefixes, `CONTRACT_PACKAGES`, `UI_PACKAGES`, `sourceRoots()`), and the
guards read it rather than spelling paths: `pnpm kit:boundaries` (a package file belongs to its
package by its directory, and an import that leaves its package — the app alias `@/`, `@testkit`,
or a relative climb out — is an error of its own, never baselined), the source scans in
`tests/config/` through `packages/kit-testkit/src/fixtures/source-files.ts` (the driver seam, the tenant-query scan, the
`@testkit` scan; `shared-imports` holds `kit-contracts` to the contract allow-list), the plugin
surface parser and `pnpm plugin check` (`surface.mjs`, `units.mjs`), `pnpm design:lint` and the edit
guard (`packages/kit-*/**` is its package tier), and `packages/kit-tools/kit.json` (`packages/kit-*/**` is
core). The app alias is refused twice: `packageBoundaryPlugin` in `vite.config.ts` and
`vitest.config.ts` fails a package file importing it, at build and in tests, and each package
typechecks on its own in the gate (`pnpm -r typecheck`): `packages/kit-tools/tests/config/package-typecheck.test.ts`
requires a `typecheck` script of `tsc --noEmit` over a tsconfig with no `paths`, no `baseUrl` and
an explicit `types`, so a package cannot borrow the app's alias or Node's types. Every widening is
proven on a fixture tree in the OS temp directory; a checkout with no package scans what it did
before.

**The actor rule** runs in the same command (`scripts/lib/kit-actor-rule.mjs`, plan §14 and step 8
§3): every function a public entry exports — a server package's `public` tier, or a server-side
plugin entry (kit-sdk's) — whose parameter types reach a database view and a tenant
must reach `Actor` by type identity, be a constructor (it returns one), take a carrier (the Hono
context), or be named in `ACTOR_EXEMPT` with a kind the checker confirms. A stale or unconfirmed
exemption fails. `scripts/kit-actor-baseline.txt` holds the public functions that failed when the
rule was made and only shrinks (`--update` removes lines, never adds). `pnpm kit:ledger --actors`
prints the whole measure, including what the rule does not judge (kit-internal and private).

### <a name="kit-thin-pages"></a> Thin pages (`pnpm kit:thin-pages`)

Kit-repository-only, like the boundaries tool (plan `docs/plans/hybrid-kit-1-0.md` §8.2). It reads
every file under `apps/web/src/ui/pages/` and gives each a verdict: THIN, or FAT with its reasons —
`api` (a server call or a stream transport; an error type or a toast does not count), `query` (the
query library, keys or client), `access` (a role compared, or two access terms combined), `state`
(a reducer, two effects, seven `useState` cells), `hook` (a hook declared), `logic` (25 lines of
plain helpers) and `widget` (a component, hook or 5-line function another page or any file outside
pages imports). The rules and thresholds are the header of `scripts/lib/kit-thin-pages.mjs`. The
fat reasons are a ratchet, `scripts/kit-thin-pages-baseline.txt`, one line per file and reason,
generated and never hand-edited: a new line fails, so does a recorded one that no longer occurs.
A page left fat because it needs a decision is listed in `AWAITING_DECISION`, which writes the
decision above its line. Run `pnpm kit:thin-pages [--report|--json|--update]`; the check runs in
the kit-only suite (`tests/kit-only/kit-thin-pages.test.ts`). The rule an app developer follows is
`.claude/rules/kit/ui.md` → Conventions ("A page is layout and choices"), which says it without the
tool.

### <a name="kit-ledger"></a> The ledger (`pnpm kit:ledger`)

Kit-repository-only (plan `docs/plans/hybrid-kit-1-0-step-8.md` §1, "As built").
`packages/kit-tools/ledger/<package>.json` holds one row per export of each kit package's entries: its key
`<package>/<subpath>#<name>` (the subpath the name is imported from, never the file), its kind, its tier (`public` or `kit-internal`), a 12-hex hash of its shape,
the kit types it names (`refs`), and `deprecated` where the declaration carries a `@deprecated`
tag. Which modules are entries, and their tiers, is the boundary map's lists (`PACKAGE_ENTRIES`,
`INTERNAL_ENTRIES` in `kit-packages.mjs`, read through its `packageEntries`): a module joins the
ledger when it joins a list. The shape and the hash are `scripts/lib/ledger-hash.mjs` (its header
says what a hash sees and cannot see).

- `pnpm kit:ledger` writes the files (`pnpm kit:regen` runs it with every other generator); never
  edit one by hand, and never hand-merge one: resolve the source, take either side, run
  `pnpm kit:regen`, commit.
- `--check` fails when a committed file differs from a fresh one, and `--registries` when a row's
  hash moves between the app's registry and a fixture one; `kit.yml` runs `--registries`, and the
  freshness check through `pnpm kit:regen --check`. A registry failure
  means a value's INFERRED type reaches the app's members: write the kit type it returns.
- Every rule of the walk is pinned by `tests/kit-only/ledger-hash.test.ts` (each edit with its
  expected outcome); a change to the walk changes that file, and a change to the shape's meaning
  bumps `SHAPE_VERSION`.
- `--stats` prints rows per package and tier; `--shapes <text>` prints the shape behind a row.
- **Deprecations** are read from JSDoc: `deprecated: { use }` on a row whose declaration (or a
  one-name export statement) carries `@deprecated`, `deprecatedMembers` for its members. `use` is
  the name a tag opens with (`@deprecated Use X.`); `@deprecated No replacement: …` has none. A
  statement exporting several names deprecates none of them: give the deprecated name its own
  statement, an import plus a local `export { a as b }` (Biome merges re-exports of one module). No version goes in the text: a deprecation's age is derived from the release tags.
- `--diff [<ref>] [--json]` compares this tree with the ledger at a ref (default: the last
  release). It is the input of the deprecation rule, which `release-check --unreleased` and
  `pnpm kit:release` enforce against the last release tag (`scripts/lib/ledger-diff.mjs`; the
  fragment's `exports` key, `docs/upgrades/unreleased/README.md`). A released ledger is the files
  at the tag; `kit:release` refuses a stale one so the tag carries a fresh one. Before the first
  release that ships a ledger there is no baseline, and nothing is enforced.
- A plugin is checked against these files by name (`packages/kit-tools/src/plugins/internal/kit-names.mjs`
  reads the public rows): `pnpm plugin add|upgrade|check|list` and `kit:upgrade`'s plugin items
  read the copy's own `packages/kit-tools/ledger/`, so a name a release removes is found in an app as here
  (`docs/KIT-API.md`). There is no per-member hash in a plugin's manifest and no separate API
  table: the gate's typecheck is the proof of a signature.

### <a name="release-manifest"></a> The release manifest (`pnpm kit:manifest`)

Kit-repository-only. `packages/kit-tools/release.json` records the sha256 of every file of every
kit package, each package's digest and resolved third-party versions, and the kit version;
a copy's `pnpm kit:verify` holds its packages to it (format and rules:
`packages/kit-tools/README.md`). It is generated and committed: never edit it by hand, never
hand-merge it.

**After editing a kit package** (any file under `packages/kit-*/`, a README included), or the
package lists in `scripts/lib/kit-packages.mjs`, before the commit:

1. A layout change comes first: the file's rule in `LAYOUT` (`scripts/lib/kit-layout.mjs`), and
   the file where the rule puts it. The example's scaffold is held twice in the kit, at its app
   paths and under the package's `scaffold/`, byte for byte
   (`tests/kit-only/reference-plugin-manifest.test.ts`): edit one, copy it to the other.
2. `pnpm kit:regen`. One pass, in the order that works, writes every generated file that is out
   of date (`scripts/kit-regen.mjs`):
   1. the reviewed tree (`docs/plans/hybrid-kit-1-0-phase-b1-tree.md`) and each package's
      `exports`, from the layout and the lists (`node scripts/codemod/layout.mjs --write`);
   2. the ledger, `packages/kit-tools/ledger/*.json` (`pnpm kit:ledger`);
   3. the plugin API, `docs/plugin-surface.json` and `docs/plugin-api.md`
      (`node packages/kit-tools/bin/plugin-api-doc.mjs`);
   4. the reference plugin's `plugin.json` `uses` (`pnpm plugin export example-feature --in-place`);
   5. the release manifest, `packages/kit-tools/release.json` (`pnpm kit:manifest`), last, because
      it hashes every package file, the ones above included.

   Each writes JSON as Biome prints it, or a file Biome does not read, so no `pnpm lint:fix`
   follows. `pnpm kit:regen --check` writes
   nothing, lists the stale files and exits 1; `kit.yml`'s Kit checks job runs it. The gate's first
   step, `pnpm kit:verify`, holds the tree to the committed manifest, so a stale one fails the gate
   and names the files that moved.
3. The checks: `pnpm gate`, `pnpm kit:regen --check`, `pnpm kit:ledger --registries`,
   `pnpm kit:boundaries`, `pnpm kit:thin-pages`,
   `node packages/kit-tools/bin/release-check.mjs --unreleased` and
   `pnpm plugin check example-feature`.

Not regenerated by `kit:regen`, on purpose: the `kit:boundaries` and `kit:thin-pages` baselines
(they only shrink, by a deliberate `--update`), and the app-side files in the table under
"Generated files and the command that writes them".

**When `release.json` or a ledger file conflicts in a merge**, do not resolve it by hand: take
either side, finish the merge of the sources, and run `pnpm kit:regen`. The result is what the
merged tree says, which neither side had.

- `pnpm kit:manifest --check` fails on a stale manifest alone.
- `pnpm kit:release` writes it after stamping the version, so the tag carries one that names it.
- A dependency bump changes it too: the manifest records the versions `pnpm-lock.yaml` resolves.

### <a name="public-surface"></a> Changing the public surface

What an app may rely on is written for app authors in `docs/KIT-API.md`; this is the maintainer's
side. Every rule below runs in the kit repository only.

**Adding, changing or removing a public name.** Change the source, run `pnpm kit:regen`, and
commit the regenerated `packages/kit-tools/ledger/*.json` (and whatever else it wrote) with the change. Then:

- **Added** (a new export of a public module, or a module moved from kit-internal to public):
  nothing to declare.
- **Changed shape**: name the row in the fragment's front matter, as `compatible` when every
  existing caller still compiles, else `breaking`.
- **Removed, or changed incompatibly**: deprecate it first. Put `@deprecated Use X.` (or
  `@deprecated No replacement: <why>`) on the declaration, give it an export statement of its
  own, and release that. At least one minor release after the first release carrying the
  deprecation, remove it with `change: removed` (or `breaking`) and `breaking: true` on the
  fragment. A major release skips the wait, never the declaration.
- **Moving a public module to kit-internal** is a removal of each of its rows.

This was rehearsed in a scratch clone tagged `1.0.0` (so the rule has a baseline), adding an
optional `hint` to `RouteError` in `packages/kit-contracts/src/routes/contract.ts`. Without a fragment,
`node packages/kit-tools/bin/release-check.mjs --unreleased --base 1.0.0 --ledger-ref 1.0.0` failed:

```
kit-contracts/./routes/contract#RouteError changed shape since 1.0.0, and no fragment declares it: add to the fragment's front matter `exports:` an entry `- row: kit-contracts/./routes/contract#RouteError` with `change: compatible` (or 'breaking')
```

With this in the fragment's front matter it passed (`exports: 1 row(s) changed since 1.0.0, every
public change declared`):

```yaml
exports:
  - row: kit-contracts/./routes/contract#RouteError
    change: compatible
```

Removing `dispatchScheduled` (deprecated in that `1.0.0`) with `change: removed` and
`breaking: true` failed under `--next 1.0.1` (`is deprecated since 1.0.0: its removal may ship
from 1.1.0, not in 1.0.1`) and passed under `--next 1.1.0`. Without `--next`, `release-check`
only notes the earliest release it may ship in; `pnpm kit:release` enforces it. The row key is
what `pnpm kit:ledger --diff` prints (`<package>/<subpath>#<name>`, with the `./`). Until a release
ships a ledger, `release-check` says there is no baseline and enforces nothing: 0.52.0 shipped
none, so 1.0.0 is the first baseline.

**Adding a module.** A file belongs to a package by its path (`KIT_PACKAGES`), and takes the
place the package's `LAYOUT` rules give it (a new folder needs a rule there, or `movedPathOf`
places it nowhere and `pnpm kit:boundaries` says so). If anything outside the package will import it, add it to the package's block
of `PACKAGE_ENTRIES` (callers in the app, its domains or its plugins) or `INTERNAL_ENTRIES` (other
kit packages only), in its group, in the same commit as that first importer. What fails otherwise:

- `pnpm kit:boundaries`: `new import(s) of a package file that is not one of its public modules`
  (the importer reached a private module), or `file(s) not classified exactly once` (the path is
  in no package, or in two);
- `tests/kit-only/kit-boundaries.test.ts`: a kit-internal module with no importer in another
  package, a module on two lists, or a listed path with no file;
- `pnpm kit:regen --check`: the new module's rows are not in the committed ledger.

A plugin can still import only the declared plugin entries (`surface.mjs`); a new name a plugin
needs goes through a kit-sdk entry (or the contracts' or CLI's plugin entry), then
`pnpm kit:regen`.

**Generated files and the command that writes them.** Never edit one by hand, and never
hand-merge one: resolve the source, run the command, commit what it writes. The first five rows are
`pnpm kit:regen`'s, which runs them in this order; run it rather than one of them.

| File | Command |
|---|---|
| `docs/plans/hybrid-kit-1-0-phase-b1-tree.md`, `packages/kit-*/package.json` (`exports`) | `node scripts/codemod/layout.mjs --write` |
| `packages/kit-tools/ledger/<package>.json` | `pnpm kit:ledger` |
| `docs/plugin-surface.json`, `docs/plugin-api.md` | `node packages/kit-tools/bin/plugin-api-doc.mjs` |
| `packages/plugin-example-feature/plugin.json` (`uses`) | `pnpm plugin export example-feature --in-place` |
| `packages/kit-tools/release.json` | `pnpm kit:manifest`, last |
| `scripts/kit-boundaries-baseline.txt`, `-bindings-`, `-contexts-`, `-internal-baseline.txt`, `scripts/kit-conformance-baseline.txt`, `scripts/kit-actor-baseline.txt` | `pnpm kit:boundaries --update` (each only shrinks) |
| `scripts/kit-thin-pages-baseline.txt` | `pnpm kit:thin-pages --update` |
| `docs/roles-table.md` | `pnpm web roles:table` |
| `apps/web/worker-configuration.d.ts` | `pnpm typecheck` (runs `wrangler types`) |
| `apps/web/migrations/*` | `pnpm db:generate` |
| `docs/upgrades/<version>.md`, `CHANGELOG.md`, the folded fragments | `pnpm kit:release <version>` |

**Adding a contract and its suite.** Declare the contract in
`scripts/lib/kit-conformance-contracts.mjs` (`CONFORMANCE_CONTRACTS`: its package, id, what it
promises, the names or route module it `offers`, its caller packages and status). Write the suite
in `packages/kit-testkit/src/conformance/` as a function of the implementation, wrapped in
`conformance('<id>', title, body)` from the test kit's `conformance/index.ts`; it reaches only the neutral
interface it proves (`apps/web/tests/kit-only/platform/platform-conformance-imports.test.ts`
holds the platform suites to that). Add a run file that hands it each implementation: `tests/config/` for a platform
capability (the Cloudflare one and the in-memory fake), `tests/api/` for one that needs the app
and the database. `pnpm kit:boundaries` then reports it covered. A contract with callers and no
suite fails, and the baseline never takes a new line; a route contract counts as covered only once
its suite imports every route a package caller imports and no caller keeps a path literal under its
prefixes.

**The actor rule's baseline and exemptions.** `scripts/kit-actor-baseline.txt` (33 lines today:
kit-core 9, kit-ai 14, kit-agents 10, none reached from the app) is the public functions that
failed when the rule was made. It only shrinks: give one an actor (a scope picking `'actor'`, a
context, an `Actor`) or unexport it, then `pnpm kit:boundaries --update`. A new public function
that touches a tenant's data with no actor fails; never add it to the baseline. An exemption is an
`ACTOR_EXEMPT` entry in `scripts/lib/kit-actor-rule.mjs` with a kind the checker confirms:
`deprecated` (the function carries `@deprecated`), `read-only` (its body writes nothing) or
`by-design` (a reason in words). Six today: `notify`, `notifyMany`, `recordUsage`, `ingestText`
(by design); `requireUnitOn`, `chatModelAvailable` (read-only). An exemption that no longer exempts anything
fails. `pnpm kit:ledger --actors` prints the whole measure, the tiers the rule does not judge
included.

**Reading `pnpm kit:boundaries`.** On success it prints, in order:

| Line | Means | When it fails |
|---|---|---|
| `Database: N function(s) take it (…), N named carrier(s)` and `AppConfig: …` | functions taking the app's whole `Database` or `AppConfig`; each must be a named carrier | `takes the whole … and is not a named carrier`: type the parameter with the package's view or slice, or add it to `CARRIERS` (`kit-wide-params.mjs`) with the reason |
| `Host pairs: 0 function(s) take units and contracts apart` | functions taking the units and the contracts as two parameters | take one `host: HostSlice<K>`; a call site handing `unitsOf(c)` beside `contractsOf(c)` passes `hostOf(c)` |
| the package table | per package: modules by tier, importers from outside by kind (shell / domain / plugin / package), and its `internal` crossings | see "Adding a module" |
| `conformance — 39 contracts, 39 covered by a suite, 0 without one` | every declared contract and its suite | see "Adding a contract" |
| `actor rule — N public functions without an actor (baseline), 6 named exemptions` | the actor rule | `touches a tenant's data with no actor`: give it one, or a confirmed exemption |
| `ok — N files classified, 0 known violations and 0 binding reads and 0 context crossings and 0 internal imports (baselines)` | the four ratchets: package crossings, binding reads, kit-ai context crossings, internal imports | `new import(s) cross a future package boundary`, `new binding read(s)`, `new import(s) from a context to a later one`: fix the import (the message says how). `baseline line(s) no longer occur`: run `--update` and commit the shorter file |

Before the ok line, an installed plugin's imports past the entries are listed and never fail
(`pnpm plugin check` warns on each). The four baselines are empty: any line is a new crossing.

### <a name="replant"></a> The replant (`scripts/replant.mjs`)

A 0.x copy reaches 1.0 by replanting: a fresh 1.0 tree on a new branch of the copy's own
repository, with the app's own work carried across item by item. The design is
`docs/plans/hybrid-kit-1-0-phase-b4.md`. The commands run from a kit checkout at the target
release (the workbench) against the copy's path; nothing is installed into the copy, and they are
`kitOnly`.

```bash
node scripts/replant.mjs check <copy>                     # phase 0: every precondition, writes nothing
node scripts/replant.mjs plant <copy>                     # the plan; --apply plants
node scripts/replant.mjs plant <copy> --apply --install   # plant, install and remove missing examples
node scripts/replant.mjs status <worktree>                # phases and items; rebuilds a lost state
node scripts/replant.mjs refresh <worktree> [--apply]     # main's commits since the plant, as items
node scripts/replant.mjs carry <worktree> [--apply] [--only <seam>] [--json]  # phase 3: the mechanical carries
node scripts/replant.mjs guidance <worktree> [--apply]    # the copy's own guidance text, to its 1.0 homes
node scripts/replant.mjs tests <worktree> [--apply]       # the copy's tests, sorted by their 1.0 homes
node scripts/replant.mjs rewrite <worktree> [--apply]     # the own code's imports onto 1.0's modules
node scripts/replant.mjs plugins <worktree> [--apply] [--check] [--plugin-source <dir>]...  # the copy's plugins
node scripts/replant.mjs next <worktree> [--json] [--kind k] [--id id] [--full]  # the item loop: one item, marked doing
node scripts/replant.mjs next <worktree> --all [--kind k] [--json]  # every open item (of a kind), one row each
node scripts/replant.mjs done <worktree> <id> --note "…" [--rung r] [--also id]…  # close it (a commit)
node scripts/replant.mjs done <worktree> --batch <decisions.json>  # many closes, one check each kind, a commit each
node scripts/replant.mjs done <worktree> <id> --deferred "…" | --owner "…"      # or set it aside
node scripts/replant.mjs finish <worktree> [--apply] [--no-gate]  # acceptance, the report, the skill removed
```

The person's guide is `docs/REPLANT.md`; the agent's is `/rf-replant`
(`.claude/skills/rf-replant/`, with `loop.md` for each kind and rung and `seams.md` for the 1.0
seams), both `kitOnly`.

- **What plant writes.** A branch `replant/<version>` from the copy's `main`, checked out in a
  new worktree beside the copy (`<copy>-replant`, or `--worktree`), and commits on that branch:
  `plant` (the release's tree, checked against its `release.json`, renamed by the release's own
  rename with the names in the copy's provenance file, formatted (a release before 1.6 also
  writes its lock), and
  `.rocketflare.json` given the release commit and `replanted: { from, at, legacyRole }`), then
  `install` and `examples`. The copy's HEAD, index, working tree and existing refs are never
  written, nothing is pushed, and the only remote read is the kit's (`--kit <url>` mirrors it into
  this checkout's ignored `.upgrade/replant/`; the default reads the tag from this checkout).
- **Undo** is deleting the worktree and the branch; every run prints the command.
- **Resume.** Run `plant` again. Only a commit makes a phase durable: a run stopped before the plant
  commit starts that phase over from an empty worktree (the steps are deterministic), one stopped
  later resets the worktree to the last commit. `REPLANT_KILL_AFTER=<step>` makes the command
  SIGKILL itself after a step; the tests use it.
- **State.** `<worktree>/.upgrade/replant-<version>/state.json`, ignored by git and written by a
  rename over a temporary file. The commit trailers (`Replant-Release`, `Replant-Release-Commit`,
  `Replant-From`, `Replant-Base`, `Replant-Main`, `Replant-Phase`, and `Replant-Item: <id>` on
  each item's commit) are the durable record: `status` rebuilds the file from them.
- **Hand-over** (the owner's, never the tool's): in the worktree `git merge -s ours --no-edit main`,
  then `main` fast-forwards to the branch. `refresh` prints it.
- **Carry** (phase 3, after the plant): where 1.0 has a seam for something the app did, a writer
  moves the app's value into the right 1.0 file without judgement, one module per seam
  (`scripts/replant/carry-<seam>.mjs`, each a pure function of the app's 0.x text, the kit's at the
  pin in the app's names, and 1.0's): `migrations` (the folder, role references rewritten by
  `carry-migrations.mjs`), `tomls` (the app's values and bindings on 1.0's shape, 1.0's new keys
  kept, a key both changed listed), `dev-vars`, `config` (`package.json` additions; other config
  whole or proposed), `release` (the app's root `version` and its `CHANGELOG.md`, which 1.0's
  rename restarts at `0.1.0` and empty; an app with none keeps 1.0's), `brand` (`src/brand.ts`, `ui/brand/`, parsed with `oxc-parser`), `theme`
  (tokens and stylesheets under the fixed `rocketflare-light/-dark`), `runtime-names` (the CLI's
  `NAMES` and bin from the old `ENV_PREFIX`/`CONFIG_DIR_NAME`), `hooks` (`.claude/settings.json`),
  `ci` (a workflow taken whole only when the kit's side is unchanged since the pin), `assembly`
  (the app's registrations in `app.ts` and its twins: whole, added entries, or a `git merge-file`
  proposal), `provenance` (names verified, `localEdits` reasons shown as items), `own`
  (the app's own files at their paths, imports not rewritten). It reads the app only through git at
  the branch point (`Replant-Base`), through the worktree, never the copy's checkout; computes and
  checks every write before the first; commits each seam with `Replant-Phase: carry/<seam>` and
  `Replant-Item: carry:<seam>` (plus the inventory ids it covered). What a seam could not do is an
  item (`carry:<seam>:<key>`, kind `carry-leftover`) with a precise description, and a proposal
  under the state folder where one helps; nothing is dropped silently. A done seam is skipped; a
  run killed between a seam's writes and its commit is reset to the last commit and redone.
  `pnpm db:generate` and the untracked `.dev.vars` are always items (the first needs a database,
  the second is never read).
- **Guidance and tests** (`guidance`, `tests`; both read the inventory's JSON, `--inventory`, by
  default `.upgrade/replant/<slug>/inventory.json` here, taken at the commit the replant branched
  from). `guidance` writes the copy's own text from each kit guidance file it edited, split from
  the kit's with `separate()` against every release up to the pin: a `CLAUDE.md`'s below
  `@KIT.md` in the same folder's `CLAUDE.md` (parked as `docs/app/guidance/<dir>/CLAUDE.parked.md`
  when 1.0 moved that folder into a package), a rule's into `.claude/rules/app/<name>.md` with its
  `paths:`, a kit document's into `docs/app/`, an edited `rf-*` skill's `SKILL.md` into
  `docs/app/skills/<skill>.md` (the app's additions, which the 1.0 skill reads) and any other
  edited skill file into `docs/app/kit-edits/`; text resembling a kit block goes in an HTML comment beside that block and
  the releases that held it; own rules, skills and docs are carried whole. A 0.x path in own text
  gets its 1.0 path where the kit's move gives one, else it is listed; a rule glob matching nothing
  in 1.0 and a file over 40,000 characters (with its largest sections and a split by folder) are
  items. `tests` drops the kit tests the copy left alone, sorts each one it changed by its
  `test-homes.json` home (the app's file with an item to reconcile, dropped where 1.0 made the
  makeup it pinned app data, linked to the copy's edit of the kit package file it imports, or its added
  `describe`/`it` blocks extracted to `<name>.app.test.ts`), carries the copy's own tests and lists
  their imports of helpers 1.0 does not offer an app's test. Both write in the worktree only,
  commit once with a `Replant-Item` trailer per finished item, record every item in the state, and
  write nothing on a second run. The rule tables are the headers of
  `scripts/replant/guidance-lib.mjs` and `scripts/replant/tests-sort-lib.mjs`.
- **Plugins** (`plugins`, after the carries, the rewrite and the guidance): every plugin the copy's
  committed `.rocketflare.json` records, by origin (`pluginOrigin` in `classify.mjs`, the one rule
  the inventory reads too: the kit's when the pin's manifest lists it or its repository is the
  kit's; the app's own when its `source.repo` is one of the copy's own remotes, or absent, `local`
  or `.`, since 0.x `plugin add` recorded an app's plugin like any other; else published). The
  kit's reference plugin is 1.0's package, put there or removed by the plant; each copy edit to it
  is an item naming its 1.0 home. A published plugin keeps its tree shape: a file the inventory
  found unchanged is written as 1.0's `plugin add` writes the release (the release's text through
  1.0's rename, read from the `--plugin-source` clone), so its next `plugin upgrade` sees no edit;
  an edited file keeps the copy's bytes with the names 0.x's rename gave the app given back by
  rule (the rewriter's `reverseNames`: `@<slug>/…`, `<slug>-light`/`-dark`, the other fixed names)
  and is a deferred `plugin-edit` item, its diff under `.upgrade/replant-<v>/plugins/<id>/`. Without
  a clone the plugin is one `plugin-not-compared` item. A later release of it that is a plugin
  package is a deferred `plugin-package-major` item naming `pnpm plugin upgrade <id> --to <v>`,
  run once the replant is merged: the surface record (`source.repo`, `subdir`, `commit`) and the
  tree at its paths are what that command's refusal reads. The app's own plugin goes through the
  import rewriter (`planRewrite({ plugins })`, which returns the texts and writes nothing) and is
  recorded `appOwned: true`. Every plugin's barrel lines are written with the plugin command's
  `addBarrelLine`, its surface record carried, and its dependencies and bindings checked (`carry`
  brought them; a missing one is an item). One commit per plugin, `Replant-Phase: plugins/<id>` and
  `Replant-Item` the inventory's plugin id (the last also finishing the barrel files the inventory
  listed as edited). Then, once the worktree is installed with the plugins' dependencies (else it
  says to run `pnpm install` and `--check`): `plugin check --json` (a failure is an item, warnings
  are recorded per plugin) and a `db:generate` probe whose output is thrown away (a statement on a
  carried plugin's table is an item; the kit's own are the database step's), both written to
  `.upgrade/replant-<v>/plugins.json`. `carry`'s `own` seam never takes a plugin file (the
  inventory never classes one `own`), `rewrite` skips them, `guidance` carries a plugin's guidance
  whole (this step then gives its names back when the guidance step left it unchanged), and the
  theme seam leaves plugin files to this step.
- **The item loop** (`next`, `done`, `finish`; `scripts/replant/next-lib.mjs` heads with the order
  and why). `next` takes in the inventory's edited files and the rewriter's findings
  (`rewrite.json`) as items, keeping their ids, then prints one: a deterministic step not run yet
  first, then carry leftovers, imports with the package edit they depend on, scaffold edits (with a
  three-way proposal beside the state), package edits by the ladder (each rung's evidence), tests (the three texts), guidance, `main`'s later commits, and
  `db:generate` last. An item `doing` with uncommitted changes is shown again with its diff; a
  change that belongs to no item is refused. `done` commits the item (`Replant-Item`, and
  `Replant-Rung`) after checking that something changed or `--nothing` says why, that a package
  edit names its rung, and Biome on the changed files;
  `--deferred`/`--owner` are empty commits (`Replant-Deferred`/`Replant-Owner`, the reason in the
  body), so the loop rebuilds from the branch. `finish` refuses with any item open, runs install,
  `kit:verify` and the gate, commits `docs/app/replant-<version>.md`, removes the skill and prints
  the database step and the hand-over (never run). `plant` places the skill in the worktree,
  ignored through `info/exclude` (`next-skill.mjs`).
- **Tests**: `apps/web/tests/kit-only/replant-*.test.ts` on git fixtures
  (`fixtures/replant-kit.ts`): a kit whose 1.0-like release runs the real rename, a 0.x copy,
  kills at every step. The carry's (`fixtures/replant-carry.ts`) take the real texts of the files it
  reads from git (0.51.4 and this branch's HEAD), never the working tree.

### <a name="replant-inventory"></a> The replant inventory

A 0.x copy reaches 1.0 by replanting: a fresh 1.0 tree on a new branch of its own repository,
with the app's own work carried across (`docs/plans/hybrid-kit-1-0-phase-b4.md`). The first step is
the inventory, run from a kit checkout against the copy's path:

```bash
node scripts/replant.mjs inventory <copy> [--main <branch>] [--json] [--pin <ref>] [--to <ref>] [--out <dir>] [--plugin-source <dir>]
```

It sorts every tracked file of the copy, and every kit file at its pin that the copy deleted, into
one class: `identical` (dropped), `own` (carried), `edited` (a kit file the copy changed, with its
1.0 home: scaffold, a kit package's module, or gone, and how much the kit itself changed it),
`test`, `guidance` (split against every kit release up to the pin), `regenerated`, `carry` (taken
by a mechanical writer: migrations, tomls, provenance, brand, theme, runtime names, hooks),
`plugin` and `deleted`. Each file has an id from its class and path, the same on every run. A kit
file is compared with the copy's after the pin's own rename library (read from the kit's git at the
pin) has put it into the copy's names, and both sides have been through this checkout's Biome, so
an untouched file compares equal despite the rename.

It is read-only on the copy: it reads through git (`ls-tree`, `cat-file`, `status` without
optional locks) and checks nothing out. It reads the copy's `main` (`--main`), as `check` and
`plant` do: with another branch checked out, that branch's tip is read through git and the report
says so. The pin is the copy's provenance file's `kit.commit`, else
its `kit.version`; 1.0 is `--to`, by default this checkout's HEAD. The report (`inventory.md`,
`inventory.json`, a `diffs/` folder) goes to `--out`, by default `.upgrade/replant/<slug>/` here,
which git ignores; a path inside the copy, or a tracked one here, is refused. Its tests build a
fixture kit and copy in a temporary directory: `apps/web/tests/kit-only/replant-inventory.test.ts`.

The second step rewrites the imports of the copy's own code for the 1.0 tree, inside the replant
worktree (a linked worktree of the copy's repository, never its main checkout and never this one):

```bash
node scripts/replant/rewrite.mjs <replant worktree> [--apply] [--json] [--from <ref>] [--pin <ref>] [--to <ref>] [--also <path>…]
```

It first builds two maps for the pair (pin, 1.0), cached under `.upgrade/replant/maps/` here
(`scripts/replant/maps.mjs`). The path map gives each 0.x file its 1.0 homes, through the same
`createHomes` the inventory uses: git's renames checked against the layout, with a pin path followed
through git up to the layout's base first, so a file the kit moved before the layout was written
(`agents/tools/*`) is placed where 1.0 has it. Deprecated `export *` stubs are followed to their
target. The symbol map says what each name a 0.x module exported is in 1.0: a package entry (where
several export it, the one 0.x's app-facing plugin barrels re-export),
kit-internal, private, renamed (a ledger deprecation with the same hash), or gone (with the
replacement where one is known).

Then, for each own code file (read from the copy at `--from`, by default the commit the replant
branched from, as its state records it), it rewrites every import: a moved module to its entry, a split module to one import per
entry, a renamed name at the import and every use (refused where a binding shadows it), relative
imports into kit files, `export *`, namespace and type-only imports, dynamic `import()`, `vi.mock`
and `require`. It gives back the kit's own names the rename turned into the app's (the package
scope, the fixed names, the `rocketflare.` namespace), moves a file out of a folder 1.0 emptied to
`apps/web/src/<slug>/`, and formats what it wrote with the app's Biome. What it cannot settle is an
item with a stable id (`internal`, `private`, `gone`, `app-added-to-kit-module`, `ambiguous-split`,
`mock-of-sealed` naming the test-kit helper to use, `unsafe-rename`, …), listed in the plan and in
`.upgrade/replant-<version>/rewrite.json` in the worktree, beside the state. It prints a plan; `--apply` writes. A second
run changes nothing, and a carried file edited since the last run is reported `edited` and left
alone. Its tests: `apps/web/tests/kit-only/replant-rewrite.test.ts`, on the git fixtures in
`apps/web/tests/kit-only/fixtures/replant-fixture.ts` that the inventory's tests share.

### <a name="kit-only-text"></a> Kit-only text stays in kit-only files

A copy receives `KIT.md`, `docs/CONCEPTS.md` and every other doc that is not `kitOnly`, and `kit:upgrade` replaces each one the app has not changed. Text about a tool whose
files are all `kitOnly` (`pnpm kit:boundaries` above, the release scripts) would describe
something the copy does not have. Describe such a tool here. `tests/kit-only/kit-only-mentions.test.ts` fails a received markdown file that
names a kit-only root script or `scripts/` path beyond the counts it allows, each with its reason
(mostly the release flow, marked "kit repository only"); lower a count when a mention goes. It
reads markdown only, not code comments or config, and released porting notes are exempt. The one
kit-only file an agent loads by itself is `.claude/rules/kit-maintainer.md` (no `paths:` front
matter, so always loaded in the kit, and never in a copy): it holds the short rules and points
here for the rest. Of the maintainer tools, `KIT.md` names only `pnpm kit:release`.

### <a name="architecture-guidelines"></a> Architecture guidelines

- **One Worker, one target.** Everything ships as a single Cloudflare Worker; no Node-only APIs in
  `apps/web/src/` or a server package (`pnpm web build`, ending in a dry-run deploy, catches what `tsc` cannot).
- **Postgres is the truth.** Realtime events are nudges that make the UI re-query; job and run state
  lives in rows; vectors live in pgvector under the tenant predicate.
- **Drizzle only, parameters only.** SQL goes through Drizzle or the `sql` tag with bound parameters;
  never string concatenation. Two drivers (D35) — Neon serverless or postgres.js — behind
  `openDatabase`; code outside `packages/kit-core/src/db/client.ts` never sees which, and reads raw results through
  `rows()` / `affected()`.
- **Optional bindings degrade loudly or silently by design.** A missing binding either no-ops
  (rate limit, tracing, realtime) or throws/503s (queue, storage, workflows) — the service header says
  which; a new binding must choose.
- **Frozen names.** Cube members, job `type` strings and realtime event types are contracts stored or
  consumed elsewhere — add, never rename.
- **Agent-readable by default.** If you change a convention, change the `.claude/rules/kit/*.md` or
  directory `CLAUDE.md` that states it; a future contributor's coding agent reads those first.

## Getting help

- 📖 `docs/CONCEPTS.md`, `SETUP.md`, `docs/DEPLOY.md`
- 🐛 [Existing issues](https://github.com/rocketflare-dev/rocketflare/issues)
- 💬 [Discussions](https://github.com/rocketflare-dev/rocketflare/discussions)

Thank you for contributing to Rocketflare! 🚀
