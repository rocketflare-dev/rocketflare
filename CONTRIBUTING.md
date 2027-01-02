# Contributing

Thanks for your interest in Rocketflare. It is maintained by [Clifton Cunningham](https://github.com/cliftonc) and
community contributors; the maintainer reviews every contribution. This file exists only in the kit repository.

- [Submitting a bug report](#bug-report)
- [Submitting a feature request](#feature-request)
- [Providing feedback](#feedback)
- [Contribution guidelines](#contribution-guidelines)

## <a name="bug-report"></a> Submitting a bug report

Open an [issue](https://github.com/rocketflare-dev/rocketflare/issues/new) with a title starting "Bug: ". Include the
command you ran, its output, and whether a fresh clone following `SETUP.md` Part 1 reproduces it. **Report a security
issue through [`SECURITY.md`](SECURITY.md), never in a public issue.**

## <a name="feature-request"></a> Submitting a feature request

Open an [issue](https://github.com/rocketflare-dev/rocketflare/issues/new) with a title starting "Feature Request: ".
Name the subsystem, and check the **Known gaps** of its section in `docs/CONCEPTS.md` first.

## <a name="feedback"></a> Providing feedback

Start a thread in [Discussions](https://github.com/rocketflare-dev/rocketflare/discussions), or mention the maintainer
on [BlueSky, @cliftonc.nl](https://bsky.app/profile/cliftonc.nl).

## <a name="contribution-guidelines"></a> Contribution guidelines

| To | Read |
|---|---|
| make a first change | [Setup](#setup) · [Repository structure](#repository-structure) · [What a change must include](#what-a-change-must-include) |
| test it | [Running tests](#running-tests) · [Every CI job, locally](#ci-local) · [The divergent copy](#kit-divergent) |
| send it | [Commit message guidelines](#commit-message-guidelines) · [PR guidelines](#pr-guidelines) |
| edit a kit package | [The release manifest](#release-manifest) · [Changing the public surface](#public-surface) · [Generated files](#generated-files) · [Package boundaries](#kit-boundaries) · [The ledger](#kit-ledger) · [Thin pages](#kit-thin-pages) |
| work on plugins | [Adding a plugin slot](#plugin-slot) · [Plugins in the kit's CI](#ci-plugins) · [Cutting a plugin release](#plugin-release) |
| release | [Upgrade rehearsals](#rehearse-upgrade) · [Cutting a release](#cutting-a-release) |
| move a 0.x app to 1.x | [The replant](#replant) |

`.claude/rules/kit-maintainer.md` holds the rules; this file holds the steps and the lookups. Each script under
`scripts/` documents its flags and exit codes in its header.

### <a name="setup"></a> Setup

Prerequisites: `SETUP.md` Part 1 (Node 26, pnpm, Docker; on Windows, WSL2).

```bash
git clone https://github.com/rocketflare-dev/rocketflare.git && cd rocketflare
bash packages/kit-tools/bin/bootstrap.sh   # install, database, demo data, then the dev server, signed in
pnpm test                                  # the full suite; starts its own Postgres on :5433
```

No external credentials are needed. Flags, the steps by hand and running without Workers AI (`--offline`): `SETUP.md`
Part 1. Without Docker, `pnpm web test:config` and `pnpm --filter @rocketflare/cli test` still run; the `api` and
`driver` suites need the database.

### <a name="repository-structure"></a> Repository structure

`KIT.md` maps the workspace, and each package's `README.md` says what it holds and where a new thing goes.

What only the kit repository has is `kitOnly` in `packages/kit-tools/kit.json`, which the rename deletes from a copy. A
new kit-only file outside its globs needs its own line there.

- **Keep the path of `scripts/upgrade.mjs`**: released 0.x upgraders run it, and it answers with the replant guide.
- A plan in `docs/plans/` is deleted once the work ships and the documents describe it.

### <a name="what-a-change-must-include"></a> What a change must include

The non-negotiables are in `KIT.md`. For a pull request to the kit:

1. **A green `pnpm gate`** before every commit, and the `pnpm ci:local` job a risky change could break before the
   first push ([Every CI job, locally](#ci-local)).
2. **A porting-note fragment**, `docs/upgrades/unreleased/<slug>.md`, for any behaviour change. CI fails a pull
   request that changes behaviour under `apps/` or `packages/` without one. The shape: `docs/upgrades/README.md`, "Writing one".
3. **Regenerated files** after an edit under `packages/kit-*`: `pnpm kit:regen` ([The release manifest](#release-manifest)).
4. **The documents that describe the change**: the table in `.claude/rules/kit/code-quality.md`, "Docs in sync".
5. **Tests**, in the project [Running tests](#running-tests) names. A new permission subject also updates the kit's matrix
   test, beside `pnpm web roles:table`.

### <a name="running-tests"></a> Running tests

Commands, conventions and where a test lives: `.claude/rules/kit/testing.md`. The suites only the kit has:

| Suite | Holds | Run |
|---|---|---|
| `kit-only` (no database) | claims about this checkout: releases, the rename, the maintainer tools, the kit's exact composition | `pnpm test kit-only [file…]` |
| `kit-only-ui`, `kit-only-ui-isolated` (jsdom) | the kit's own pages, in `apps/web/tests/kit-only/ui/` | `pnpm test kit-only [file…]` |
| `kit-only-api` (database) | the kit's own routes and schema assembly, in `apps/web/tests/kit-only/api/` | `pnpm test kit-only [file…]` |
| `pkg-*` | a kit package's tests, `packages/<id>/tests/`, over the fixture app `packages/kit-testkit/kit-app/` | `pnpm test pkg packages/<id>` |

- **On a Mac a full run uses a Linux container too** (`scripts/lib/test-container.mjs`; its header says why): the steps
  on no database run in it, on a copy of the working tree, while the database steps run on the Mac. The tests of the
  upgrader and the plugin commands start git thousands of times, about 15 times faster there. A run
  narrowed to files stays on the Mac. `TEST_CONTAINER=off pnpm test` runs everything on the Mac: use it before a
  release that changes the upgrader, whose users have Macs.
- A test of a kit page, a kit route or a kit default is kit-only. `app-tests-scope.test.ts` fails one under
  `apps/*/tests/`, and `package-tests-scope.test.ts` fails a package test that reads this checkout.
- The fixture app is generated. After changing scaffold it holds, or a kit table, run
  `node scripts/codemod/kit-app-fixture.mjs`; `--check` names what is stale.
  It wires kit-examples' examples (the codemod's `STUBS`), so a new example (its subpaths also in
  `EXAMPLES_ENTRIES`, `scripts/lib/kit-packages.mjs`) or a changed table of one regenerates it too. `apps/web/tests/kit-only/examples-imports.test.ts` holds every import
  in kit-examples to what `pnpm examples add` can carry.
- kit-evals' tests run in `apps/evals` (`apps/evals/vitest.unit.config.ts`), not in `pkg-*`.
- **The MCP conformance suite** (`@modelcontextprotocol/conformance`, pinned): `pnpm mcp:conformance` runs its client
  scenarios against kit-integrations' MCP client (through
  `apps/web/tests/kit-only/fixtures/mcp-conformance-client.ts`) at every revision the client speaks, offline, and
  `apps/web/tests/kit-only/mcp-conformance.test.ts` runs it in `kit-only`.
  A known failure is a line in `scripts/mcp-conformance-baseline.yml` with its reason; bump the pin on purpose.
- **The local Neon proxy** (`ghcr.io/rocketflare-dev/local-neon-proxy`) is our image, for `pnpm dev:db:up --neon` only.
  It is pinned by digest in `apps/web/docker-compose.dev.yml`. Its start script is baked in: edit `apps/web/docker/neon-proxy-start.sh`, rebuild and
  push with the command in the header of `apps/web/docker/Dockerfile.neon-proxy`, then put the new digest there. Never
  bind-mount the script: some Docker contexts cannot see the checkout, and mount an empty directory.

### <a name="real-neon"></a> Real Neon (`pnpm kit:neon <project>`)

The gate and CI run on one plain Postgres, so nothing there meets the driver most apps deploy on. Run this on your own
laptop after a change to `packages/kit-core/src/db/client.ts`, to the driver checks or their suites, or to the version of
`@neondatabase/serverless`, and before a release that holds one. **Never in CI**: no workflow or secret for it.

It needs a Neon project kept for this, with nothing in it, and `NEON_API_KEY` exported or in `apps/web/.provision.env`.
It runs `pnpm test driver` on a throwaway branch and deletes the branch. If it says it could not, delete the
`gate-driver-…` branch in Neon's console.

### <a name="load-test"></a> Load test (`scripts/load-test/load.mjs`)

Run it by hand when a change could make a list, the session or the database slower. Nothing runs it for you.

```bash
DATABASE_URL=… node scripts/load-test/load.mjs seed    # one large organisation, many small ones
node scripts/load-test/load.mjs run --url http://localhost:3000    # half a minute of mixed traffic
DATABASE_URL=… node scripts/load-test/load.mjs clean
```

- Compare two runs from the same machine, before and after. A route that is slower for the large organisation
  than for the others reads more than its page
- The rest is in the script's header: the flags, a deployed app, what the numbers cannot tell you

### <a name="ci-local"></a> Every CI job, locally (`pnpm ci:local`)

`pnpm gate` is one job of a pull request. The others, in `.github/workflows/kit.yml`, gate a copy made from the tree:

| Job | Tree |
|---|---|
| `kit-checks` | this one: porting note, generated files, boundaries, the plugin check |
| `copy-jobs` | this one: which of the jobs below the change reaches |
| `renamed` | renamed to `my-app`; then every example removed |
| `exit` | renamed, a kit-core file edited; every kit package's tests run. Only for a change to the test kit, the test runner or the rename, and on every release |
| `plugins` | this one with the CI plugins installed |

**CI first.** Push on a green `pnpm gate` and let the pull request run these jobs: GitHub gives each its own machine,
and here they share one. Never push a red gate for CI to judge. Run a job here first only when the change could break it:

| The change | Run first |
|---|---|
| the rename, `kitOnly`, or a test or script that reads the app's name, ports or paths | `pnpm ci:local renamed` |
| an example, its recipe or `pnpm examples` | `pnpm ci:local renamed` |
| what an app may edit in a kit package: `kit:verify`, the manifest, the upgrader's merge | `pnpm ci:local exit` |
| a plugin entry (`docs/plugin-api.md`), a plugin slot, the plugin commands | `pnpm ci:local plugins` |
| `.github/workflows/`, the copy jobs, the gate or the test runner | `pnpm ci:local` |
| a release, or a wide change whose reach you cannot name | `pnpm ci:local` |

A job that failed on GitHub is reproduced here by its name, before the fix is pushed.

```bash
pnpm ci:local                  # every job the change reaches
pnpm ci:local plugins renamed  # these jobs, whatever changed
pnpm ci:local --failed         # only what failed last time
pnpm ci:local --all-jobs       # every copy job, whatever changed
pnpm ci:local --dry-run        # which jobs would run, and why (--list: the steps of each)
pnpm ci:local --keep           # keep the worktrees (--clean removes them)
```

- **It tests HEAD plus your uncommitted and untracked files.** CI tests the merge with `main`: rebase first when `main`
  has moved.
- **After a failure**: fix, then `pnpm ci:local --failed` before the push.
- **A job that fails on time limits alone** usually means a busy machine. Run that job by itself, or with
  `TEST_LATENCY_FACTOR=2`, before you read it as a regression.
- It waits while another checkout's tests hold the shared test servers (`--no-wait` fails instead). It skips ci.yml's
  `pnpm gate` when the gate already passed on the same tree (`--no-reuse` runs it).
- Logs stay in `rf-ci-local-<run>/` in the system's temporary folder. The secrets scan is skipped, with a note, when
  `gitleaks` is not on PATH. `evals.yml` is never run here: it spends money on real models
  (`.claude/skills/rf-evals/reference.md`).

**When you change CI itself:**

| You add | Then |
|---|---|
| a step, action, `${{ }}` expression or runner variable to a pull-request workflow | map it in `scripts/lib/ci-local.mjs`, or `ci-local.test.ts` fails |
| a kind of file a copy job depends on | add it to that job's rule in `scripts/lib/job-paths.mjs` |
| a copy job | declare its tests in `scripts/lib/copy-tests.mjs` and its rule in `job-paths.mjs` |
| a fix for something a copy job caught and the gate passed | add the test to `CAUGHT` in `copy-tests.mjs`, and make the job's list select it |

### <a name="kit-divergent"></a> The divergent copy (`pnpm kit:divergent`)

It makes a copy that takes every legitimate app choice in `scripts/lib/divergent-recipe.mjs`, then requires the copy's
own `pnpm gate` to pass and each expected `⚠ [kit-check] <id>` line to print. `pnpm kit:release` runs it; no CI job does.

```bash
pnpm kit:divergent --list             # the recipe
pnpm kit:divergent                    # or: pnpm ci:local --divergent
pnpm kit:divergent --only <id,…>      # some choices, with what they need
pnpm kit:divergent --no-gate          # apply the recipe and keep the copy, to write an entry
```

**A failure is a kit defect.** Fix the kit, never the recipe: make the check warn in an app (`kitChoice`), read the
app's own value, or move the pin to `apps/web/tests/kit-only/`.

To add a choice, append `{ id, reason, source, apply, needs?, expect?, absent?, blocked? }`. The file's header defines
each field.

### <a name="rehearse-upgrade"></a> Upgrade rehearsals (`scripts/rehearse-upgrade.mjs`)

Before a release, see what its upgrade asks of real apps:

```bash
node scripts/rehearse-upgrade.mjs --out <dir> <app checkout>[@<ref>]…
node scripts/note-gates.mjs [--from <tag>] [--edit <path>]…   # the pending notes alone, over an untouched copy
```

The first cuts a scratch release from HEAD, so **commit first**: uncommitted work is not rehearsed. It upgrades a
throwaway worktree of each app, runs its gate, and writes `rehearsal.md` and `rehearsal.json` to `--out`, which may be
neither in the kit nor in an app. The app checkout is only read. Use `--env TEST_DB_PORT=<port>` when another server
holds an app's test port.

An app that already holds an unreleased kit takes a later one from the commit it holds, not from the release its stamp
names: `pnpm kit:upgrade --to X.Y.Z --repo <kit clone> --base <commit>`, over a scratch release (`buildScratchRelease` in
`scripts/lib/rehearse-upgrade.mjs`) or the real one. A commit the app does not hold is refused where the
app's files show it (`--own <path>` for a file taken from the kit on purpose). The report still lists the porting notes
since the stamp.

### <a name="commit-message-guidelines"></a> Commit message guidelines

The subject is imperative, under 72 characters, with no trailing period. After a blank line, the body says why, and what
a reader should know:

```
Queue the access-request decision email

The route answered only after Resend returned, so a provider outage failed
the approval. Enqueue email.send instead: the consumer retries with backoff.
```

[Sign your commits](https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification)
before opening a pull request.

### <a name="pr-guidelines"></a> PR guidelines

1. Title: `[<area>] <subject>`. The area is `web`, `cli`, `shared`, `docs`, `ci`, or a subsystem such as `auth` or `ai`.
2. Say what changed, why, and how you verified it: the gate, and any manual check.
3. One concern per pull request. A rename or refactor travels apart from a behaviour change.

### <a name="cutting-a-release"></a> Cutting a release

Maintainers only, from an up-to-date `main`, with `gh` logged in and Docker running.

1. **Cut it**: `pnpm kit:release X.Y.Z` (`--dry-run` first, to see what it would write). It folds the fragments into
   `docs/upgrades/X.Y.Z.md`, then writes `CHANGELOG.md`, every version and the release manifest. It writes nothing until
   each of these passes:

   | It stops on | Do |
   |---|---|
   | a CI plugin whose pin is missing, or whose `kit` range does not admit X.Y.Z | release the plugin and repin it ([Plugins in the kit's CI](#ci-plugins)) |
   | a stale ledger, an undeclared export change, or a patch that adds or deprecates a public export | `pnpm kit:regen`, declare it, or cut a minor ([Changing the public surface](#public-surface)) |
   | a malformed fragment | fix the fragment |
   | an untracked file under `packages/kit-*` or `packages/plugin-*` | commit or delete it |
   | a file renamed by case only | give it a different name: an app on macOS or Windows cannot take a case-only rename |
   | a published plugin whose `kit` range does not admit X.Y.Z | release the plugin with a wider range |
   | `pnpm ci:local plugins exit`, then `pnpm kit:divergent` | fix the kit, then run the release again |
   | the plugin matrix on `main`: a plugin that fails, no verdict in time, no `gh`, or local commits a plugin can reach | decide whether the plugin or the kit is fixed first, push, then run the release again |

   Nothing tests the tag afterwards, so `--skip-matrix "<reason>"` is only for a release that cannot wait for a plugin.
   `--skip-plugin-check`, `--skip-plugins-gate "<reason>"` and `--skip-divergent "<reason>"` are for a rehearsal's
   scratch release, never a real one.
2. **Read its warnings.** They do not stop it:
   - changes that touch authentication, tenancy, row-level security, the identity or plugin seams, or the tools given to a
     model: run `/rf-security standard <previous>..HEAD`
     before you tag, once its budget is agreed (`.claude/skills/rf-security/guide.md`, "Cadence")
   - a summary of several sentences: cut it to one, in the note and in `CHANGELOG.md`
   - a note over 150 lines: fold each additive feature into one block (`docs/upgrades/README.md`, "Writing one")
3. **Verify**: `node packages/kit-tools/bin/release-check.mjs --tag X.Y.Z && pnpm gate`. When the release changes the
   database client or the Neon package, `pnpm kit:neon <project>` too ([Real Neon](#real-neon)).
4. **Commit, check, tag and push** with the line the release prints:

   ```bash
   git add docs/upgrades/X.Y.Z.md && git commit -am "Release X.Y.Z" \
     && node packages/kit-tools/bin/upgrade.mjs --verify-release . \
     && git tag -m "Release X.Y.Z" X.Y.Z && git push origin main X.Y.Z
   ```

   The note is a new file, so `commit -a` alone leaves it out of the tag. **Never move a pushed tag**: every app's
   upgrade refuses the release. The tag tests nothing again: the
   release did. `deploy.yml` skips the kit.
5. **Publish the GitHub Release**, with the note as its body and without the front matter:

   ```bash
   gh release create X.Y.Z --title X.Y.Z --verify-tag \
     --notes-file <(awk 'f>=2; /^---$/{f++}' docs/upgrades/X.Y.Z.md)
   ```
6. **Update the website.** Nothing triggers it. In a `rocketflare-www` checkout beside this one, **on a branch, because a
   push to its `main` deploys**: `npm run sync:releases`, replace the `TODO` summary with one line in the site's voice,
   then `npm run check:releases && npm run build`, and open a pull request. Merging deploys rocketflare.dev.

**What a release is held to.** With zero credentials, a fresh agent runs `bash packages/kit-tools/bin/bootstrap.sh`, lands
signed in on a populated workspace, and can: rename the copy, provision and deploy it to staging; sign in by magic link
and through the CLI; invite a member, switch tenants and approve an access request, in `single` mode too; see a live
refresh, a queued email and an uploaded avatar; stream a chat with its usage recorded; run, watch, cancel and answer an
agent across a dev restart; ingest a text and a PDF, search them and restrict one by group; add and remove the analytics
plugin; and take a later release with its deleted examples left deleted.

### <a name="plugin-release"></a> Cutting a plugin release

From a kit checkout, run the kit's release script against the plugin repository:

```bash
node scripts/release.mjs X.Y.Z --repo-root <plugin repository>                         # the plugin is the root
node scripts/release.mjs X.Y.Z --repo-root <plugin repository> --plugin plugins/<id>   # one of several; repeatable
```

It folds that plugin's fragments into `docs/upgrades/X.Y.Z.md`, which `pnpm plugin upgrade` reads, and prepends the
repository's `CHANGELOG.md`. **It stamps the version into every plugin manifest in the repository, not only the one
named.** Then run the commit and tag line it prints, and repin the plugin here when it is a CI plugin.

### <a name="plugin-slot"></a> Adding a plugin slot

1. Add the field to `ServerPlugin` or `UiPlugin` (`packages/kit-sdk/src/plugin-types.ts`), `SharedPlugin`
   (`packages/kit-contracts/src/plugins/types.ts`) or `CliPlugin` (`packages/kit-cli/src/plugins/types.ts`). Its doc
   comment says what it merges into and what the host does not do.
2. Read it in the consumer, as the kit's own list followed by the plugins'.
3. Test it over a fixture plugin, in the consuming package's tests or
   `packages/kit-testkit/checks/config/plugins.test.ts`. A check that runs only when a plugin is installed proves
   nothing here.
4. Update the matching `.claude/rules/kit/*.md`, `.claude/skills/rf-plugin/reference.md` and the gaps in
   `docs/CONCEPTS.md` §16, then run `pnpm kit:regen`.

Never add a slot that lets a plugin revoke a grant (`cannot`), write a migration or edit a toml.

### <a name="ci-plugins"></a> Plugins in the kit's CI

kit.yml's `plugins` job installs published plugins into the kit and runs the gate, so a kit change that breaks an
installed plugin fails here. It runs when the change reaches a plugin path (`scripts/lib/job-paths.mjs`), and on every
`pnpm kit:release`. It installs two lists, read by `scripts/default-plugins.mjs --ci`:

| List | Meaning |
|---|---|
| `defaultPlugins` in `.rocketflare.json` | what a fresh clone installs. Keep it `[]`: `ci-plugins.test.ts` requires it |
| `plugins` in `.github/ci-plugins.json` | CI only. An id in both lists is installed once, at the `defaultPlugins` pin |

To add or repin one:

1. Edit `.github/ci-plugins.json`:

   ```json
   { "id": "analytics", "repo": "https://github.com/rocketflare-dev/rocketflare-plugins.git",
     "ref": "analytics-v4.1.0", "subdir": "plugins/analytics" }
   ```

   `id` and `repo` are required. `subdir` is the plugin's folder when it is not the repository's root. `ref` is a release
   tag, or a full commit sha on a pushed branch while the plugin's release waits. Always set it: without one CI installs
   the newest release, so a plugin release can break an unrelated pull request. List a plugin after the ones it requires.
2. `node scripts/default-plugins.mjs --ci` checks the entries' shape.
3. `pnpm ci:local plugins` installs them and runs the gate.

**Never commit a plugin's wiring in the kit repository**: every copy would receive it.

Two other workflows test plugins. `plugin-ci.yml` is the one a plugin repository calls (`.claude/skills/rf-plugin/reference.md`,
"CI in a plugin's own repository"): **an input renamed or removed there breaks every plugin's CI**, because callers use `@main`.
`plugin-matrix.yml` tests the newest release of every published plugin against one kit ref, before each release and by hand:
`gh workflow run plugin-matrix.yml -f kit_ref=<ref> -f plugins=<id,…>`.

### <a name="kit-boundaries"></a> Package boundaries (`pnpm kit:boundaries`)

It places every source file in one package, the app's shell, a domain or a plugin, and checks each import against the map
in `scripts/lib/kit-packages.mjs`. kit.yml runs the whole command. The gate repeats the import, context and binding
checks in `kit-boundaries.test.ts`, but **not the conformance and actor rules: run the command yourself**.

```bash
pnpm kit:boundaries            # check
pnpm kit:boundaries --update   # after removing a crossing: rewrite the baselines
pnpm kit:boundaries --report   # sizes, crossings, entries by tier (--matrix: imports between groups; --json)
```

**`--update` also records a new import, binding, context or internal crossing.** Run it only after fixing one, and check
that the baselines lost lines and gained none.

| A failure says | Do |
|---|---|
| `new import(s) cross a future package boundary` | import from an earlier package (the order is `KIT_PACKAGES`), or move the code |
| `new binding read(s) in a package file` | take it from the platform the caller hands you, or pass `env` along unread |
| `new import(s) from a context to a later one` | take the value as a parameter, or publish an event. The order: `packages/kit-ai/README.md` |
| `new import(s) of a package file that is not one of its public modules` | import a public module, or list this one ([Entries](#entries)) |
| `file(s) not classified exactly once` | place the file: give it a package or the shell in the map |
| `takes the whole Database` / `AppConfig` | type the parameter with the package's view or slice; `CARRIERS` in `scripts/lib/kit-wide-params.mjs` is for a function that only hands it on |
| `takes the units and the contracts as two parameters` | take one `host: HostSlice<K>`; a route passes `hostOf(c)` |
| `touches a tenant's data with no actor` | [The actor rule](#actor-rule) |
| a contract without a suite, or a path no contract owns | [A contract and its suite](#conformance) |
| `baseline line(s) no longer occur` | `--update`, and commit the shorter file |

An installed plugin's crossings are listed and never fail here; `pnpm plugin check` judges them.

**What it does not see**: a Cloudflare type reached through an inferred type or a namespace import, a dynamic import with
a computed path, and a binding read from an object not named like one (`const e = c.env; e.FILES`).

A new guard that scans source takes its roots from `sourceRoots()`, or `sourceFiles()` in tests
(`packages/kit-tools/src/repository/source-roots.mjs`), and proves the package case on a fixture tree.

#### <a name="actor-rule"></a> The actor rule

A public function whose parameters reach a database and a tenant also takes an `Actor`: a scope picking `'actor'`, a
context, or an `Actor`. When one truly needs none, add it to `ACTOR_EXEMPT` in `scripts/lib/kit-actor-rule.mjs`:

| Kind | The checker confirms |
|---|---|
| `read-only` | its body writes nothing |
| `by-design` | a reason in words |
| `deprecated` | it carries `@deprecated` |

`pnpm kit:ledger --actors` prints every function it measures, the kit-internal ones it does not judge included.

#### <a name="conformance"></a> A contract and its suite

A contract another package calls has a suite. To add one:

1. Declare it in `CONFORMANCE_CONTRACTS` (`scripts/lib/kit-conformance-contracts.mjs`), whose header defines the fields.
   The callers are derived from the imports and must match what you declare.
2. Write the suite in `packages/kit-testkit/src/conformance/`, wrapped in `conformance('<id>', title, body)`, as a
   function of the implementation. A platform suite imports only the neutral interface.
3. Call it from a test file, or it does not count: a platform capability's in `apps/web/tests/kit-only/platform/`, over
   the Cloudflare implementation and the in-memory fake. How a route suite works: `packages/kit-testkit/README.md`.

- A suite that belongs to a unit says so once, `{ unit: KIT_UNIT_IDS.chat }`; a single case that needs another unit uses
  `whenComposed`. The app calls every suite and keeps no list. A pin of the kit's own makeup is a kit test, not a case.
- A new route case joins `packages/kit-testkit/src/conformance/routes/cases.ts` with what it guards. **A case id is a
  public name**: a rename keeps the old key in `ROUTE_CASE_ALIASES`.

A route contract (`route:<area>`) is covered only when its suite imports every route another package calls. kit-cli and
kit-ui call routes only through contracts: a path literal there fails.

### <a name="kit-thin-pages"></a> Thin pages (`pnpm kit:thin-pages`)

It marks each file under `apps/web/src/ui/pages/` thin or fat, with the reasons; the gate runs it as
`kit-thin-pages.test.ts`. What a page may hold: `.claude/rules/kit/ui.md`. The reasons and limits:
`packages/kit-tools/src/plugins/thin-rules.mjs`, which `pnpm plugin check` shares.

1. `pnpm kit:thin-pages --report` shows why a page is fat.
2. Move the work into kit-ui (`packages/kit-ui/src/hooks/`, `components/` or `display/`).
3. Run `pnpm kit:thin-pages --update` when a recorded line went away.

A page that waits on a decision goes in `AWAITING_DECISION` (`scripts/lib/kit-thin-pages.mjs`), with the decision in words.

### <a name="kit-ledger"></a> The ledger (`pnpm kit:ledger`)

`packages/kit-tools/ledger/<package>.json` has one row per export of each listed module: its key
(`<package>/<subpath>#<name>`), kind, tier, a hash of its shape, and its deprecation. `pnpm plugin check` and
`kit:upgrade` read it in every app. `pnpm kit:regen` writes it.

```bash
pnpm kit:ledger --diff [<ref>]   # rows added, removed, changed, deprecated since the last release
pnpm kit:ledger --shapes <text>  # the shape behind a row's hash
pnpm kit:ledger --registries     # exit 2 when a row depends on the app's own types
pnpm kit:ledger --stats          # rows per package and tier
```

- **A `--registries` failure** means an inferred type reaches the app's members: write the kit type the function returns.
- **`@deprecated` starts with `Use X.` or `No replacement: …`**, with no version. On a statement that exports several names
  it deprecates none of them: give the name its own statement, as an import and a local `export { a as b }`, because
  Biome merges re-exports of one module.
- **A change to how shapes are computed** (`scripts/lib/ledger-hash.mjs`) updates `ledger-hash.test.ts`, and bumps
  `SHAPE_VERSION` when a shape's meaning changes.

### <a name="release-manifest"></a> The release manifest (`pnpm kit:manifest`)

`packages/kit-tools/release.json` holds the hash of every package file and the dependency versions the lockfile resolves.
`pnpm kit:verify`, the gate's first step, fails while it is stale.

**After any edit under `packages/kit-*` (a README included), to the lists in `scripts/lib/kit-packages.mjs`, or to a
dependency:**

1. When you edited the example plugin's scaffold, make both copies the same, byte for byte: the app's, and the one under
   `packages/plugin-example-feature/scaffold/`.
2. `pnpm kit:regen` writes every generated file, in the order that works, and commit what it wrote.
3. `pnpm gate`, then what kit.yml's `kit-checks` adds:

   ```bash
   pnpm kit:regen --check && pnpm kit:ledger --registries && pnpm kit:boundaries
   node packages/kit-tools/bin/release-check.mjs --unreleased --base origin/main
   pnpm plugin check
   ```

   `release-check` reads committed changes only. `pnpm ci:local kit-checks` runs them all.

### <a name="public-surface"></a> Changing the public surface

Change the source, run `pnpm kit:regen`, then:

| A public export is | Declare in the fragment's `exports` | May ship in |
|---|---|---|
| added, or promoted from kit-internal | nothing | a minor, never a patch |
| deprecated | nothing | a minor, never a patch |
| changed, every caller still compiles | `change: compatible` | any release |
| changed, a caller may break | `change: breaking`, and `breaking: true` | at least one minor after the release that deprecated it |
| removed, or made kit-internal | `change: removed`, and `breaking: true` | at least one minor after the release that deprecated it |

```yaml
exports:
  - row: kit-contracts/./routes/contract#RouteError
    change: compatible
```

`pnpm kit:ledger --diff` prints the row keys. A major release lifts the wait, never the
declaration. Nothing proves `compatible`: it is your word. The release's notes end with a table of the exports it changed, deprecated or removed, one row each, and its additions counted per new package or subpath. The full rule, with
members: `docs/upgrades/unreleased/README.md`. `release-check --unreleased` enforces the declarations on a pull request and
only prints which release may ship them; `pnpm kit:release` enforces the version.

#### <a name="entries"></a> Entries

A package's modules have three tiers, set by two lists in `scripts/lib/kit-packages.mjs`:

| Tier | List | Who may import it |
|---|---|---|
| public | `PACKAGE_ENTRIES` | an app's shell, its domains and the kit; a plugin, only the declared plugin entries |
| kit-internal, in an `internal/` folder | `INTERNAL_ENTRIES` | other kit packages |
| private | neither | its own package |

Moving a file between packages usually means changing the map (`scripts/lib/kit-packages.mjs`), not the path. To add a
module:

1. Create the file in its package. When no rule of the package's `LAYOUT` (`scripts/lib/kit-layout.mjs`) traces it to a
   0.x path, which is the case for new code, add it to that package's `added` there.
2. When something outside the package imports it, add it to one of the two lists, in the commit of that first importer. A
   kit-internal module no other package imports fails `kit-boundaries.test.ts`.
3. `pnpm kit:regen`.

Prefer kit-internal: making a module public later is free, and taking one back is a removal. A name a plugin needs goes
through a kit-sdk entry, or the contracts' or the CLI's plugin entry. `node scripts/kit-used-set.mjs --plugins <dir>` lists
the public modules nothing uses; one kept on purpose goes in `DELIBERATE_PUBLIC`, with its reason.

#### <a name="generated-files"></a> Generated files and the command that writes them

Never edit one by hand. `pnpm kit:regen` runs the first five, in this order:

| File | Command |
|---|---|
| `scripts/codemod/layout-0x-paths.json`, `exports` in `packages/kit-*/package.json` | `node scripts/codemod/layout.mjs --write` |
| `packages/kit-tools/ledger/<package>.json` | `pnpm kit:ledger` |
| `packages/kit-tools/plugin-surface.json`, `docs/plugin-api.md` | `node packages/kit-tools/bin/plugin-api-doc.mjs` |
| `uses` in `packages/plugin-example-feature/plugin.json` | `pnpm plugin export example-feature --in-place` |
| `packages/kit-tools/release.json` | `pnpm kit:manifest` |

`kit:regen` does not run these:

| File | Command |
|---|---|
| `scripts/kit-boundaries-*baseline.txt`, `scripts/kit-conformance-baseline.txt`, `scripts/kit-actor-baseline.txt` | `pnpm kit:boundaries --update` |
| `scripts/kit-thin-pages-baseline.txt` | `pnpm kit:thin-pages --update` |
| `packages/kit-testkit/kit-app/`, `packages/kit-testkit/migrations/`, `scripts/codemod/kit-app-snapshot.json` (drizzle's newest schema snapshot: it never ships) | `node scripts/codemod/kit-app-fixture.mjs`, then `pnpm kit:regen` |
| `packages/kit-testkit/ROUTE-CASES.md` | `ROUTE_CASES_WRITE=1 pnpm test config packages/kit-testkit/tests/config/route-cases.test.ts`, then `pnpm kit:regen` |
| `docs/roles-table.md` | `pnpm web roles:table` |
| `apps/web/worker-configuration.d.ts` | `pnpm typecheck` |
| `apps/web/migrations/` (one drizzle snapshot, the newest: `apps/web/tests/kit-only/rolling-snapshot.test.ts`) | `pnpm db:generate` |
| `docs/upgrades/<version>.md`, `CHANGELOG.md` | `pnpm kit:release <version>` |

A new one that nobody reviews gets a line in `.gitattributes`, so GitHub collapses it. The baselines stay open.

### <a name="replant"></a> The replant

Moving a 0.x app to 1.x. Its tool, tests and guide are frozen at the tag 1.19.0 and are not on `main`; `docs/REPLANT.md`
and `/rf-replant` say how to run it from there. 0.x releases come from the `0.52` branch, which takes security fixes only.

- **To fix it**: branch from the tag 1.19.0, where its tests are (`apps/web/tests/kit-only/replant-*.test.ts`), and
  release from that branch. Then point `REPLANT_KIT`, `docs/REPLANT.md` and the skill at the new tag.
- The refusal a 0.x app sees is `replantGuide()`, kept identical in `packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs`
  and `scripts/lib/replant.mjs` (`upgrade-replant.test.ts`). A 0.x app fetches the second from the newest release, so it stays.

## Getting help

`docs/CONCEPTS.md`, `SETUP.md` and `docs/DEPLOY.md`; the
[existing issues](https://github.com/rocketflare-dev/rocketflare/issues); the
[Discussions](https://github.com/rocketflare-dev/rocketflare/discussions).
