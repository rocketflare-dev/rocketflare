# @rocketflare/kit-tools

The tooling an app runs: one command per pnpm script in `bin/`, and the libraries they share in `src/`.

**Not here:** the app's own script entries (`apps/web/scripts/`), which hand these libraries what only the app
knows. What each command does for a person: root `KIT.md`, "Commands".

## Where it sits

Imports: `@rocketflare/kit-agents`, `@rocketflare/kit-ai`, `@rocketflare/kit-contracts`,
`@rocketflare/kit-core`, `@rocketflare/kit-sdk`.

It runs in Node only, so it may read files and spawn processes.

A `.mjs` module carries its types beside it in a `.d.mts`: change both.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the registry its own typecheck compiles against (`registry.test-d.ts`) |
| `checks/` | the source scanners the kit checks run over a checkout (`packages/kit-testkit/checks/config/`): each returns findings, and its rules are tested here over fixtures |
| `database/` | migrations, the database roles, SQL helpers, the migration check, and the `with:` rule a package’s queries keep |
| `deploy/` | the deploy bundle the deploy workflow packs, attaches and fetches, and the Worker startup budget: the build report, the check, `pnpm startup` and the deploy’s reading of the startup figure |
| `design/` | the UI and brand tools: the design lint, contrast, the design documents and their renderer, a brand being tried, the page identity, the UI build report |
| `dev/` | local development: the tunnel and cloudflared, the agent replay and the tool egress report the app’s entries call, the ids-only check over job payloads |
| `gate/` | the gate and the test run: its steps, what a change reaches, Biome, the test database per checkout |
| `guard/` | the edit guard the agent hooks run: its tiers (generated, package, open, steer), rules and the seam advice the package note gives |
| `integrations/` | `pnpm integration new`: the plan for a new integration (its declaration, its test, the operator’s secret names) and the write that never overwrites |
| `map/` | the build map `pnpm map` keeps: its state folder, the verbs and phase checks, the brief per ticket kind |
| `plugins/` | installing, checking, converting and removing units: the plugin library and its checks (shape, order, surface, dev wiring), turning a tree plugin into a package, the rules a unit’s source keeps (boundaries, binding reads, thin routes and pages), and the examples |
| `provision/` | creating what a deployment needs: Cloudflare resources and DNS, Neon, Resend, R2 uploads, tokens and secrets, the toml patches |
| `repository/` | reading and writing the checkout: the manifest, where kit files and sources are, what a module exports, the module specifiers in a source and their rewriting, git, a path that came from elsewhere, the small JSON, TOML and YAML readers |
| `seed/` | the seed library the app’s `apps/web/scripts/seed.ts` hands its database and units to: demo data, features, run events |
| `setup/` | a new checkout: the bootstrap’s steps, its prerequisites, the rename, the local dev port, the Workers AI switch and the Vite plugin options the Worker runs under |
| `upgrade/` | the update check, the release manifest and `kit:verify`, the retired lock read once, the unified diffs the reports write, `kit:upgrade` (a release fetched and checked, the plan, the run, the report and the rules for the files that run code), the upgrade library the other commands share (release notes, globs, the rename’s kit-only stripping) and the guidance split |

The commands in `bin/` are run by path, never imported:

| Command | Run by |
|---|---|
| `bin/bootstrap.mjs` | `pnpm bootstrap`, `pnpm preflight` |
| `bin/bootstrap.sh` | `install.sh`, and a machine with no Node yet |
| `bin/bundle.mjs` | the deploy workflow |
| `bin/cf-provision.sh` | `pnpm provision cloudflare <env>` |
| `bin/cfld.mjs` | `pnpm dev:tunnel`, `pnpm web cfld` |
| `bin/check-ui-bundle.mjs` | `pnpm build` |
| `bin/check-worker-bundle.mjs` | `pnpm build` |
| `bin/db-generate.ts` | `pnpm db:generate` |
| `bin/db-roles.ts` | `pnpm web db:roles`, `db:migrate` |
| `bin/deployer.mjs` | the deploy workflow, for an external deployer |
| `bin/design-docs.mjs` | `pnpm design:docs` |
| `bin/design-lint.mjs` | `pnpm design:lint` |
| `bin/detach.sh` | `install.sh`, `/rf-start`, `/rf-setup` |
| `bin/dev-db.mjs` | `pnpm dev:db:up`, `dev:db:down`, `dev:db:status` |
| `bin/dev-server.mjs` | `pnpm dev`, `dev:stop`, `dev:status` |
| `bin/examples.mjs` | `pnpm examples` |
| `bin/gate.mjs` | `pnpm gate`. With eight cores and no terminal, typecheck runs beside the tests (`stepsSideBySide`) |
| `bin/guard.mjs` | the hooks in `.claude/settings.json` |
| `bin/integration.mjs` | `pnpm integration new <id>` |
| `bin/kit-app-typecheck.mjs` | the gate's typecheck step |
| `bin/map.mjs` | `pnpm map` |
| `bin/map-hook.mjs` | the hooks in `.claude/settings.json`, while a build is open |
| `bin/migrate.ts` | `db:migrate`, `db:migrate:ci` |
| `bin/plugin-api-doc.mjs` | a person, after a change to the plugin surface or a kit-sdk export (it writes `docs/kit-sdk/` and `docs/kit-testkit/` too) |
| `bin/plugin-builds.mjs` | `pnpm build` |
| `bin/plugin-convert.mjs` | `pnpm plugin convert <id>` |
| `bin/plugin.mjs` | `pnpm plugin` |
| `bin/provision.ts` | `pnpm provision` |
| `bin/release-check.mjs` | the deploy workflow |
| `bin/rename.mjs` | `/rf-adapt` |
| `bin/security-sandbox.mjs` | `pnpm security:sandbox` |
| `bin/startup.mjs` | `pnpm startup` |
| `bin/test-db-connection.ts` | `pnpm web db:check` |
| `bin/test-db-up.mjs` | `pnpm test:db:up` |
| `bin/test-db-prune.ts` | `pnpm test:db:prune` |
| `bin/test-tiers.mjs` | a person, with `--write`, after a package is added or removed |
| `bin/test.mjs` | `pnpm test` |
| `bin/tunnel-dev.mjs` | `pnpm dev:tunnel`, as cfld's child |
| `bin/unit-doors.mjs` | a person, after a unit's published functions change |
| `bin/update-check.mjs` | the `SessionStart` hook |
| `bin/upgrade.mjs` | `pnpm kit:upgrade` |
| `bin/verify.mjs` | `pnpm kit:verify`, the gate's first step |
| `bin/wrangler-deploy.mjs` | `pnpm run deploy`, `deploy:staging`, the deploy workflow |

## How it works

A command parses its arguments, finds the repository from its own path and calls its library. It reads the
app's names from `.rocketflare.json` and `apps/web/src/brand.ts`, never from a literal.

### Timings

`pnpm gate` and `pnpm test` write where their time went, one JSON object a line, for any CI or program to read:
always to `.test-results/timings.ndjson` (git-ignored, started afresh by each run), and to the file `RF_TIMINGS_FILE`
names when it is set. That one is only appended to, so the commands of one CI job can share it. Its folder must
exist; a relative path is from the repository root. `src/gate/timings.mjs` writes it.

| Field | Holds |
|---|---|
| `v` | `1`. A change to what a field means raises it; a new field or `kind` does not |
| `key` | unique in the file, across processes and repeated runs |
| `parent` | the key of the part it ran inside, or null |
| `kind` | `gate`, `step`, `package`, `suite`, `phase`, `file`, `test` |
| `name` | the step's id, the package's folder, the suite's label, the file's path, the test's full name |
| `start`, `seconds` | epoch milliseconds; the length, to a thousandth |
| `result` | `passed`, `failed`, `skipped` (had nothing to do, or the run stopped before it or during it) |
| `file` | on a file and a test: its path from the repository root |
| `message` | on a failure, when there is one: its first line, 300 characters at most |
| `tests`, `files` | on a suite, how many ran; a file has `tests` |
| `ran` | on a suite, and on the `test` step: `all`, `some` (a selection) or `none` |
| `kit` | on a part with no parent: the kit release |

- The tree: gate → steps → packages (`typecheck`, `build`) or suites → phases (`startup`, `setup`, `files`) → the files,
  inside `files` → tests. `pnpm test` by itself starts at the step `test`. Only the 50 slowest tests of a run and every
  failed one have a line
- **A part is written when it ends, so after the parts inside it.** A run that was killed leaves parts whose parent never
  came, and may leave half a line: skip what does not parse
- Parts overlap: packages, suites and files run side by side, and so may `typecheck` and `test`, so a part's children can add up to more than it
- A file is timed from its first test to its last, without its imports. A test's `start` is worked out from the tests
  before it, since Vitest reports only its length
- Every run that `bin/test.mjs` starts has its files and tests: a full run from Vitest's `json` reporter, any other from
  `runReport()` (`src/gate/run-report.mjs`), a plugin in the run's Vitest config. **A workspace package with tests of its
  own gets them only with `plugins: [runReport()]` in its config**, as `apps/cli/vitest.config.ts` has
- The suite `the other packages` is a run for each package, so its files are directly inside it, with no phases.
  Packages in `typecheck` and `build` are told apart only where stdout is no terminal
- **No secret in a line**: every text has the values of the run's secret-like variables (`*_KEY`, `*_TOKEN`, `*SECRET*`,
  `*PASSWORD*`, a URL with a password) replaced before it is cut. A secret the run never had in its environment is not known
- **Writing never fails, delays or changes the run.** An error is dropped. A test never inherits either variable, so a gate
  it starts is not mixed in

### The release manifest and `kit:verify`

`release.json` lists every file of every package the kit ships, with its hash. It is generated, never edited.
Format, hash and file rules: the header of `src/upgrade/release-manifest.mjs`. An installed plugin package
carries its own, in the same format.

- **An app's edit to a package is reported, never failed.** Only a conflict marker left in a file fails
  (exit 1; under `--strict` any difference does); exit 2 means it cannot verify
- It counts git-ignored files too: an ignored `x.js` beside `x.ts` would shadow it. A dependency that resolves
  to another version than the release's is named as drift, never a failure
- An app's record is `.rocketflare.json` and its `release.json` files. Nothing writes a lock: the old
  `.rocketflare.lock.json` is read once, by the upgrade that deletes it
- A reader keeps keys it does not know and refuses a newer `format`. Changing what a key means raises it

### `kit:upgrade`

The stages are in the headers of `src/upgrade/upgrade-run.mjs`, `upgrade-plan.mjs` and `package-merge.mjs`. What
a change there must keep:

- **Every decision, check and merge comes before the first write**, each file is replaced whole, and nothing
  is written outside the tree but `.upgrade/`. So git is the complete undo, at any point
- **It never touches a database, runs the gate or commits**
- **The target release's own upgrader plans and writes**, from a fetched tree with no `node_modules`: import only
  `node:` modules and relative files. An optional parser may be absent
- **A path from a release is hostile until checked** (`src/repository/repo-paths.mjs`): no `..`, no `.git`, nothing
  absolute, nothing through a symlink. Each tree is checked against its own `release.json`, and a release tag
  that moved is refused
- A package file both sides changed is merged; a conflict is written with markers, and one that cannot be
  marked keeps the app's file. **A scaffold file never gets markers**: the app's stays and the kit's change is a
  suggestion. A clean merge that breaks what neither side broke (`mergeBreaks`) counts as a conflict
- **A file is deleted only when the app left it untouched**, and one the app deleted stays deleted. A file under
  a target surface with `copyFrom` (an example `pnpm examples add` copies) is never deleted: it is the app's domain
- The plan lists the files that run code on their own before `--apply` is offered
- A plugin's package is never written; a plugin the release breaks is an item, not a refusal
- Refuse only when it cannot act safely. Each refusal has its way out in
  `.claude/skills/rf-upgrade/refusals.md`: add the row with the code

**Fixed, because an older release's upgrader runs a newer one:** the path `bin/upgrade.mjs`, `KIT_UPGRADE_ROOT`
with `--no-fetch`, the layout of `.upgrade/`, how the old lock is read, a plugin's manifest shape, and the report
JSON's fields (added to, never renamed). `tests/config/golden-formats.test.ts` holds the file formats.

### Plugin packages

`plugin add`, `upgrade` and `remove` share the upgrader's pieces (`src/plugins/package/plugin-package.mjs`): extend
those, never copy them. Deletes are written first and records last. An add refuses a scaffold path the app
already holds with other bytes. A plan's commands read the whole tree, never one plugin's part of it:
`plugin finish` runs them once for every plugin `add --no-checks` copied. A plugin outside the kit's range is a warning; a kit name it uses that is gone
fails.

### The tree lock

**Every command that writes the checkout takes `takeTreeLock` (`src/upgrade/tree-lock.mjs`) before its clean-tree
check.** Two of them at once would both pass the check. The lock's place and its refusal are fixed across
releases.

### The guard

One Claude Code hook (`bin/guard.mjs`), its path map in `src/guard/internal/kit-guard-rules.mjs`:

| Tier | An edit |
|---|---|
| generated | is refused, naming the command that writes the file |
| package | goes through with a note, once per file and session |
| steer (the Worker entry, `api/index.ts`, the kit's routes and guidance) | is refused once with the seam that usually fits; the same edit again goes through |
| open (everything else) | goes through |

At the end of a turn it lists changed package files and design-lint findings. An app turns it off with
`guard.enabled: false` in `.rocketflare.json`, or `ROCKETFLARE_GUARD=0`.

### The build map

`pnpm map` (`bin/map.mjs`) holds one build per checkout in `.rocketflare/build/`, git-ignored: `state.json`,
the person's words in `request.md`, a report per ticket. The phases and their checks are in the header of
`src/map/map-lib.mjs`; the briefs are `src/map/map-briefs.mjs`.

- **Only the command writes `state.json`** (and the hook its owner): whole, through a temporary file and a rename, under `state.lock`
  (one older than a minute is broken). Never hold the lock across a long command: run it, then lock and re-read
- `next` alone moves the phase, and only when the current phase's check passes
- Finishing or `stop` moves the folder to `.rocketflare/builds/<date>-<slug>/`; nothing closes a build by itself
- **The hooks (`bin/map-hook.mjs`) run on every turn**: each exits before Node starts when no build is open. The
  session that last ran `pnpm map start` or `next` owns the build; Stop holds the owner's turn only when the build
  is `--unattended`, and gives an interactive one a status line

### Provisioning code

Every printed line passes `redact()` (`src/provision/redact.ts`), and a secret goes to wrangler over stdin,
never as an argument. `plugin-resources.ts` names resources: changing a name makes the next run create a second
resource and point the toml at it.

## Where a new thing goes

- **A command:** `bin/<name>.mjs` (or `.ts`, run with `tsx`), thin, over a library in its concern's folder; a pnpm
  script of the same name; a row in the table above
- **A kind of file that runs code on its own:** a rule in `src/upgrade/runs-code.mjs`, and its test case
- **A class of file an upgrade treats apart:** `planScaffold` and a section in
  `src/upgrade/upgrade-report.mjs`. A generated file: `GENERATED_FILES`, or `GENERATED_PACKAGE_FILES` when
  it is inside a kit package, and its command in `upgradeCommands`
- **A scanner a kit check runs:** `src/checks/`, returning findings, its rules tested here over fixtures
- **Anything a Worker or a browser runs:** not here

## Rules you must not break

- **Nothing a Worker, the UI or a plugin runs imports this package**
- **No secret in output or in an argument** ("Provisioning code", above)
- **The rename never changes a kit package's file**: every app holds the same bytes
- Build a path from the file's own place or the repository root, never from `process.cwd()`
- A command is renamed only with its script, and `bin/` holds nothing but commands and their types

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config packages/kit-tools/tests` (in an app: `pnpm test --kit kit-tools`)
- `pnpm --filter @rocketflare/kit-tools typecheck`
