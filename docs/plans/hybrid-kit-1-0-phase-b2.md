# Rocketflare 1.0, Phase B2: tools, tests, ownership and the upgrader

The design for B2 of `hybrid-kit-1-0.md` (§18 "Phase B"). It covers the three packages B1 left in
place (kit-tools, kit-testkit, kit-evals), where every test lives afterwards, the ownership
commands, the guard's sealed tier, the upgrader after 1.0, and the 82 deprecated stubs. Written
2026-12-03 from `kit/1.0-phase-b` at `0748a4ed`. Nothing here has moved a file on the branch. The
prototypes ran on a scratch clone under `/private/tmp`, which was then deleted, together with its
test database (`rocketflare_test_d31403cf`, dropped by name).

**Words.**
- *Sealed package*: a `packages/kit-*` package, vendored as source and byte-identical in every app.
- *Scaffold*: copied code the app owns (routes, pages, assembly files, the app's tests).
- *Owned piece*: a sealed package, or one file of one, that the app has taken some ownership of.
- The three ways to own a piece (§9 of the plan):
  - *Copy-out*: one file copied into the app's tree and imported from there.
  - *Patch*: a recorded diff over a sealed package, with a reason.
  - *Eject*: a package unsealed in place, so it is the app's from then on.
- *Host test*: a test that runs a whole app (the database, `@/` shell imports).
- *Unit test*: a test that runs package code alone.
- *Conformance test*: a test over the app as composed, which every copy runs.
- *Summed file time*: the sum of vitest's per-file durations. Files run in parallel, so this is
  not wall time.

Every count names its command. The throwaway scripts behind them (`/tmp/b2-scratch/*.mjs`) were
deleted after the counts were taken. Their rules are given in full where a count depends on them.

---

## Part 0. Decisions for the owner

Each decision can be answered in one line. All are measured or prototyped unless marked *judged*.

**Settled on 2026-12-04:** the owner agreed the recommendation in every row, Q1 to Q15, "for
now". Read each Recommendation cell as the decision.

| # | Decision | Options | What was measured | Recommendation |
|---|---|---|---|---|
| **Q1** | How many ownership commands? | (a) the plan's four: `kit:verify`, `kit:copy-out`, `kit:patch`, `kit:eject`; (b) two: `kit:verify` and `kit:own <piece> copy-out\|patch\|eject\|release` | All three ways write the same record (a piece, a mode, a reason, a version), so the upgrader reads one key either way. | **(b) two commands.** One verb to learn, one record, one undo (`release`). The names are fixed in 1.0.0 (Part 6). |
| **Q2** | How finely can an app eject? | (a) a whole package only; (b) any folder or file (the plan's "partial eject at any layer") | 785 package files in 9 packages (`git ls-files 'packages/kit-*'`). A patch already covers "change a few files of a package". | **(a) whole package in 1.0.** For a few files, use a patch, or copy one file out. Partial eject can be added in 1.1 as a new mode without breaking the record. |
| **Q3** | What does `kit:verify` check against offline? | (a) a release manifest shipped inside kit-tools; (b) the kit's git tag (needs the network) | Hashing every package file: 785 files, 5.42 MB, **57 ms** (sha256, after 17 ms of `git ls-files`); 46 ms walking the folders without git. The manifest is 52 KB with 16 hex digits per file (`verify-proto.mjs`). | **(a) the manifest, `packages/kit-tools/release.json`**, swapped whole on every upgrade. `kit:verify --online` can also compare with the tag; that is a 1.1 nicety. |
| **Q4** | Where do an app's own hashes live (its scaffold files as born, its packages' digests)? | (a) `.rocketflare.json`; (b) a generated `.rocketflare.lock.json` beside it | 362 tracked files outside packages, docs, tests, migrations and the examples (`git ls-files` with excludes), plus 125 app-resident test files: about 33 KB of hashes. | **(b) the lock file**, written only by `rename`, `kit:own` and `kit:upgrade`, and refused to agent edits by the guard's generated tier. `.rocketflare.json` keeps only what a person writes or reads: versions, ownership with reasons, overrides. |
| **Q5** | Where do package tests run? | (a) they join the app's existing vitest projects through `testDirs`; (b) one vitest project per package | Prototyped (a). Two kit-mcp tests were moved into `packages/kit-mcp/tests/{api,config}`, and `testDirs` was extended by 8 lines. Both pass under `--project api --project config` against the scratch checkout's own test database: **2 files, 18 tests, 4.6 s**. The web typecheck exits 0 with `../../packages/kit-*/tests/**/*` in its include. | **(a)**. The isolation markers, the database per checkout, the Workers aliases and the latency factor keep working unchanged, because they are project settings. (b) would copy those settings nine times. |
| **Q6** | Package tests in a copy: run when? Over what? | (a) shipped in the package, run only when that package is patched or ejected, over the copy's own app; (b) never run in a copy | 218 of the 339 package test files are host tests. They import the shell: 172 imports of `@/db/schema`, 121 of `@/config`, 73 of `@/kit` across `tests/api` (`classify.mjs`). | **(a), and accept that a patched package's host tests can fail where the copy removed a unit it tests.** A `requires: ['kit:knowledge']` skip is dropped (owner, 2026-12-05). *Judged*: an app that patched kit-ai and removed knowledge is rare in 1.0. |
| **Q7** | The guard already has a tier called `sealed`, for generated files. | (a) rename it `generated` and add a new `sealed` tier for packages; (b) keep `sealed` and call the package tier something else | `TIER_ORDER = ['sealed', 'open', 'steer']`. 6 rules carry `tier: 'sealed'`: worker types, plugin-api doc, unit doors, migration journal, lockfile, barrels (`kit-guard-rules.mjs`). | **(a)**. "Sealed" is the plan's word for packages everywhere else. |
| **Q8** | The exit test (§19: "a fully ejected scratch app passes the gate **with kit tooling removed**") | (a) keep it as written; (b) every package ejected, kit-tools included, with the guard's core half and the update check off | Prototyped removing `scripts/` and `apps/web/scripts/`. App files outside `tests/kit-only` then give **161 type errors in 56 files**: 26 importing `kit-files`, 11 `source-roots`, 6 `plugin-lib`, and `db-roles`, `migrate`, `seed`, `sql`, `test-db`… Migrate, database roles, seed and the test database are things an app needs at runtime, not upgrade machinery. | **(b)**. An ejected kit-tools is the app's own tooling. Removing it is not an exit; it breaks the app. |
| **Q9** | Provisioning (`apps/web/scripts/provision*`, 13 files): sealed in kit-tools, or scaffold? | (a) sealed; (b) scaffold | In the private copies' histories, own commits touch kit provision files (`provision.ts`, `provision/{resend,neon,config,tokens,patch-toml}.ts`), `seed.ts` and `lib/sql.ts`. Most of their script commits add the copy's own new scripts in `apps/web/scripts/` (read-only `git log` over copies A–I; edits not counted per copy). | **(a) sealed.** The edits read as fixes, which belong upstream or in a patch. `apps/web/scripts/` becomes the app's own folder, which is how copies already use it. |
| **Q10** | An upgrade finds a patch that no longer applies. | (a) abort the whole upgrade before writing anything; (b) upgrade the package and leave it unpatched with a warning | — (*judged*) | **(a)**. Every patch is applied to the target in the mirror (`.upgrade/<version>/`) first. If any patch fails, nothing is written, and the report names the patch and its failing hunks. |
| **Q11** | The 0.x upgrader's fixture suite | (a) delete it when `scripts/upgrade.mjs` becomes the refuser; (b) keep it | 11 kit-only files (`upgrade-{apply,continue,domains,egress-decision,field-report,guidance,lib,merge,note-paths,notes,repairs}`): **349 tests, 121 s summed file time** (`rest.json`). | **(a)**. `upgrade-replant.test.ts` stays and pins the handover. What carries over is in §5.6. |
| **Q12** | The brief says "`launch.kit.json` must keep working". | — | `launch.kit.json` and `scripts/kit-check.mjs` do not exist. Phase A step 10 removed them (commit `9575cd9c`, "Remove the Launch kit contract"). | **Nothing to keep working.** The pnpm script names are the contract (Part 6). |
| **Q13** | Where do the default nav and Home pins go? | (a) kit-only: "the kit ships these entries"; the renderers' tests go to kit-ui with a fixture nav; (b) app scaffold | `assembly-nav`, `assembly-units`, `navigation-entries`, `home`: **4 files, 84 tests**. These fail in every copy that removes a feature (B1 removal table). | **(a)**. A copy's nav is the copy's; the kit pins its own default. |
| **Q14** | kit-tools entry points | (a) one bin per command at a fixed path, `packages/kit-tools/bin/<name>.mjs`; (b) one dispatcher, `rocketflare-kit <command>` | The paths are named by `.claude/settings.json` (4 hooks), `deploy.yml` (3), root `package.json` (14 of 47 scripts), `apps/web/package.json` (27 of 44), `apps/evals/package.json` (3 of 5). | **(a)**. Each command stays a plain `node <file>`. The pnpm script names stay as they are, so people and agents notice no change. |
| **Q15** | The test kit's public API | (a) public = what the app's own tests import; internal = what the kit's packages' tests import (`internal/`); (b) all public | Of the 125 app-resident test files, 33 import 15 distinct helpers by relative path: entry-points 11, db 8, fixture-agents 7, auth 6, roles 5, platform 5, source-files 4, request 4, ai 4, plugins 3, and one each for server-plugins, mcp, knowledge-facts, kit-name, isolation. 31 use `@testkit/*`. | **(a)**. These 15 helpers become public entries. Plugins already rely on `@testkit/*` (B1 §3.3: 89 and 23 imports). The alias name stays and points into the package. |

---

## Part 1. The three packages

### 1.1 What they hold (measured)

`node scripts/codemod/b1.mjs` plans the three with the folder roots in `scripts/lib/kit-packages.mjs`
(`PACKAGE_ROOTS`). The split between shipped and kit-only uses the `kitOnly` globs of `.rocketflare.json`
(`matchesAny`, the upgrader's own matcher).

| Package | Files | Lines | Made of |
|---|---|---|---|
| kit-tools | 203 | 65,954 | `scripts/` and `apps/web/scripts/`, minus the 4 app entries (`seed.ts`, `agent-replay.ts`, `tool-egress.ts`, `roles-table.ts`) |
| kit-testkit | 76 | 12,713 | `apps/web/tests/kit/` (44 files, 9,128 lines), `tests/helpers/` (30 files, 3,558 lines), `setup.ts`, `api-setup.ts` |
| kit-evals | 18 | 3,276 | `apps/evals/kit/` |

kit-tools splits as follows:

| | Files | Lines |
|---|---|---|
| kit-only `scripts/*` | 21 | 3,960 |
| kit-only `scripts/codemod/` | 7 | 2,372 |
| kit-only `scripts/lib/` | 28 | 10,480 |
| **shipped** `scripts/*` | 21 | 11,573 |
| **shipped** `scripts/lib/` | 89 | 27,154 |
| **shipped** `apps/web/scripts/*` | 26 | 7,121 |
| **shipped** `apps/web/scripts/lib/` | 11 | 3,497 |

So **147 shipped files (49,345 lines) go into kit-tools**, and **56 kit-only files (16,812 lines)
stay in `scripts/`**. Both counts include `.d.mts` types, baselines and shell files.

Import closures of the main bins (`b2-closure.mjs`, following relative imports):

| Bin | Files | Lines |
|---|---|---|
| upgrade | 21 | 17,209 |
| plugin | 20 | 19,280 |
| kit-guard | 11 | 5,789 |
| bootstrap | 9 | 5,613 |
| kit-update-check | 7 | 4,069 |
| rename | 6 | 4,341 |
| test | 6 | 1,249 |
| gate | 4 | 492 |

kit-tools needs these third-party packages as its own dependencies:

| Package | Used by |
|---|---|
| `oxc-parser` (loaded lazily) | `examples-lib`, `kit-with`, `module-exports`, `surface` |
| `typescript6` (loaded lazily) | `plugin-lib` |
| `zod` | `examples-lib` |
| `postgres` | `db-generate`, `sql`, `migrate` |
| `drizzle-orm` | `seed`, `seed-features`, `migrate`, `agent-replay` |
| `wrangler` | `agent-replay` |

Outside `scripts/`, 175 files import `scripts/lib`: 104 kit-only tests, 41 config tests, 6 api,
3 ui, 3 helpers, and the configs. The most imported libraries are `kit-files` (59),
`plugin-lib` (36), `upgrade-lib` (33), `rename-lib` (23), `source-roots` (21), `manifest` (18),
`kit-packages` (16) and `test-db` (14).

### 1.2 kit-tools: layout

The B1 §1.4 shape, plus `bin/`: a tools package's public face is its commands, not its modules.

```
packages/kit-tools/
  package.json  tsconfig.json  README.md  CLAUDE.md (@README.md)  release.json (written by kit:release)
  bin/          one thin file per command; FIXED PATHS (Part 6)
                bootstrap gate test plugin rename guard update-check upgrade verify own
                design-lint design-docs examples release-check deployer bundle unit-doors
                plugin-api-doc security-sandbox detach.sh
                dev-server wrangler-dev dev-db migrate db-generate db-roles provision cf-provision
                cfld tunnel-dev test-db-connection test-db-prune check-ui-bundle plugin-builds
  src/
    manifest/   manifest kit-files surface source-roots repo-paths module-exports git-lib
                json-format toml-lite yaml-lite markdown-lite
    plugins/    plugin-lib plugin-shape plugin-sort plugin-surface plugin-dev units examples-lib
    gate/       gate-lib gate-changed gate-changed-git test-plan biome-run test-db
    guard/      kit-guard-lib kit-guard-rules thin-rules guidance-split
    upgrade/    the new upgrader, update-check-lib, egress-decision, ownership, release manifest
    setup/      bootstrap-lib prereqs rename-lib dev-ports dev-ai brand
    design/     ui-lint contrast design-docs-lib page-identity svg-sanitize ui-build-report binding-reads
    deploy/     bundle-lib kit-with
    database/   migrate db-roles sql migration-check db-generate
    provision/  the 11 provision modules + config
    seed/       seed seed-features seed-run-events   (the library; the app's entry stays in apps/web/scripts)
    dev/        tunnel cloudflared wrangler-dev agent-replay tool-egress (libraries)
  tests/        kit-tools' own tests (§2.2)
```

Twelve folders, each under 20 modules, all named with nouns. This replaces the flat `scripts/lib`
of 113 files. The 4 app entries (`seed.ts`, `agent-replay.ts`, `tool-egress.ts`, `roles-table.ts`)
stay in `apps/web/scripts/`, which becomes the app's own folder. They import
`@rocketflare/kit-tools/{seed,agent-replay,tool-egress}` (the three `TOOLS_ENTRIES` B1 declared).

**What stays in `scripts/`** (kit repository only, all `kitOnly`, deleted by `rename`):
- the 56 maintainer files: release, codemod, ledger, boundaries, nudges, matrix, baselines;
- `scripts/upgrade.mjs`, cut down to the permanent 0.x refuser (§5.7);
- `scripts/lib/replant.mjs`, self-contained.

**How a copy invokes the tools afterwards.** Every pnpm script keeps its name. Only its target
changes: `"gate": "node packages/kit-tools/bin/gate.mjs"`. The same goes for the other
app-owned files that name a path:
- `.claude/settings.json` hooks;
- `deploy.yml`;
- `apps/web/package.json`;
- `apps/evals/package.json`;
- the configs: `vitest.config.ts`, `vite.config.ts`, `apps/evals/vitest*.config.ts`,
  `tests/setup.ts`.

These configs import the package by name (`@rocketflare/kit-tools/manifest`, `…/gate`,
`…/design`), never by relative path.

### 1.3 kit-testkit: layout

```
packages/kit-testkit/src/
  integration.ts  unit.ts            the two front doors (today @testkit/integration|unit)
  conformance/                       database, 10 platform suites, 27 route suites (incl. host, roles, units-hooks)
  fixtures/                          PUBLIC (Q15): test-app entry-points db auth roles platform request
                                     source-files ai plugins server-plugins mcp knowledge-facts kit-name
                                     isolation fixture-agents fixture-events
  internal/                          the rest of tests/helpers: agent-runs sweeps uploads ws-pg-relay
                                     latency network-guard db-safety startup-error oauth pins events …
  setup/                             setup.ts, api-setup.ts (vitest setupFiles, imported by path from the app config)
tests/                               its own 10 test files (§2.2)
```

Two fixes ride along:
- **The one boundary escape.** `tests/kit/integration.ts` imports the app's
  `tests/ui/helpers/renderWithProviders.tsx` (B1 §1.2). The provider wrapper is passed in
  through the existing hand-in, `provideTestApp`, as `kitUi` already is.
- **`@testkit/unit` and the platform.** It builds its platform with `cloudflarePlatform` at six
  sites. Instead it takes the platform from the same hand-in, so the test kit no longer imports
  kit-platform-cloudflare's internals.

The test kit imports kit-tools in 8 places (B1 §1.6: `test-db`, `kit-files`). It does so by
package name.

### 1.4 kit-evals: layout

The 18 files of `apps/evals/kit/` become `packages/kit-evals/src/`:
- targets: `agent-target`, `chat-target`, `skill-target`;
- `judges`, `judge-harness`, `scoring`, `dataset`, `corpus`, `retrieval`, `facts`,
  `conflict-chat`, `providers`, `spend`, `transcript`, `fixtures`, `env`, `describe`;
- `index`, the front door.

The `EVALS_ENTRIES` are `.`, `conflict-chat` and `facts`. `apps/evals` keeps:
- its suites, datasets and baselines (app content);
- vitest 4. The evals config is untouched apart from the `kit-files` import.

kit-evals' 8 unit-test files (45 tests) go to `packages/kit-evals/tests/`. They run under the evals
vitest, through the same `testDirs` idea applied to `apps/evals`.

### 1.5 Package manifests

- Each package that moves tests in (§2.1) gains `devDependencies` on `@rocketflare/kit-testkit`,
  `vitest`, and kit-platform-cloudflare when it uses the test bindings. **This was found by the
  prototype:** `packages/kit-mcp/tests/api/mcp-settings.test.ts` failed with
  `Cannot find package '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'` until
  kit-mcp declared it. Node resolves from the test file's own package.
- kit-tools declares the third-party dependencies of §1.1, through the pnpm `catalog:`.

---

## Part 2. Where tests live

### 2.1 The rules, and the counts per destination

There are 655 test files and **9,051 tests**. The counts come from the vitest JSON reporter
(`api.json`, `rest.json`) for apps/web, and from the static `it(` count for cli (126) and
evals (45). Each file gets one destination by these rules, in order (`classify2.mjs`):

1. A file named in an example surface's `paths` goes with the example (app content, deleted with it).
2. The cli suite goes to kit-cli, except `example-commands` (example). The evals tests go to kit-evals.
3. `driver/*` is conformance.
4. In `api/`, these are conformance:
   - `route-conformance`, `roles-conformance(-matrices)`, `units-hooks-conformance`;
   - `rls-coverage`, `schema-invariants`.

   These are scaffold: `health` and `spa-catch-all` (they test the app's assembly). These are
   tooling: `testkit` and `test-database` go to kit-testkit; `db-roles(-concurrency)` and
   `seed-features` go to kit-tools. Every other api file is a host test of the highest kit
   package it imports (ignoring kit-platform-cloudflare's test bindings, which nearly every file
   imports). Where it imports none, it goes by its name.
5. In `config/`:
   - 42 guards over the composed app are conformance: `driver-results`, `unscoped-allowlist`,
     `shared-imports`, `node-apis`, `wrangler-parity`, `units`, `ui-sources`, the
     `platform-*-conformance` runners, and others.
   - 8 testkit self-tests go to kit-testkit.
   - 10 tool tests go to kit-tools.
   - 4 read the app's own files and are scaffold: `agent-directory`, `plugin-list-agents`,
     `run-timeline`, `units-import-order`.
   - The rest are unit tests of the highest package they import.
6. In `ui/`:
   - a file in a surface's `paths` is scaffold;
   - the four default nav/Home pins are kit-only (Q13);
   - a file that imports `@/ui/pages`, `@/ui/App`, the brand or `app-ui`, and every
     `route-pins-*`, is scaffold;
   - the rest are kit-ui unit tests.
7. `kit-only/`:
   - the 11 0.x upgrader files are deleted (Q11);
   - 47 tests of shipped tools go to kit-tools;
   - the other 81 stay kit-only.

| Destination | Files | Tests | Summed file time |
|---|---|---|---|
| kit-core | 63 host + 19 unit | 875 + 149 | 42 s |
| kit-ai | 61 + 21 | 655 + 291 | 53 s |
| kit-agents | 55 + 6 | 842 + 94 | 67 s |
| kit-mcp | 15 + 2 | 277 + 23 | 41 s |
| kit-sdk | 18 + 9 | 188 + 105 | 7 s |
| kit-platform-cloudflare | 5 + 9 | 20 + 277 | 6 s |
| kit-ui | 1 + 49 | 14 + 456 | 6 s |
| kit-contracts | 6 unit | 73 | 0 s |
| kit-cli | 16 | 126 | (1.5 s wall today) |
| **9 code packages, total** | **339 + 16 cli** | **4,339 + 126** | |
| kit-tools | 60 | 991 | 110 s |
| kit-testkit | 10 | 54 | 0 s |
| kit-evals | 8 | 45 | (1.0 s wall today) |
| **App: conformance** | **51** | **1,264** | 26 s |
| **App: scaffold** | **58** | **657** | 14 s |
| **App: examples** | **17** | **69** | 10 s |
| kit-only (stays) | 81 + 4 nav/Home pins | 1,073 + 84 | 244 s |
| deleted with the 0.x upgrader | 11 | 349 | 121 s |
| **Total** | **655** | **9,051** | |

Read by origin, the files move like this:

| Origin | Package host | Package unit / own | App | Kit-only | Deleted |
|---|---|---|---|---|---|
| `api` (236) | 218 | 5 (tools 3, testkit 2) | 13 | — | — |
| `config` (138) | — | 92 (74 + tools 10 + testkit 8) | 46 | — | — |
| `ui` (106) | — | 47 | 55 | 4 | — |
| `kit-only` (139) | — | 47 tools | — | 81 | 11 |
| `driver`, `example-*`, cli, evals (36) | — | 24 | 12 | — | — |

The rules are written so the move slice can turn them into data (`scripts/lib/test-homes.mjs`,
kit-only). The slice reviews the ~20 files that sit on a rule's edge, such as `kit-units-governance`
(kit-core host) and `actor-record-pins` (kit-core host). The per-package split of those few may
shift; the app's share does not.

### 2.2 How package tests run

- **Location:** `packages/<pkg>/tests/{api,ui,config}/`, with the same three kinds the app uses.
  This path is fixed in 1.0.0 (Part 6).
- **Projects:** `testDirs` (`apps/web/tests/helpers/isolation.ts`) lists the package folders after
  the app's and the plugins'. Package tests therefore join the existing projects: `api`,
  `api-isolated`, `api-fixtures`, `ui`, `ui-isolated`, `config`, `config-isolated`. They are
  split by the same `// @vitest-isolate` and fixture-agents markers, and they get the same
  database per checkout, Workers aliases (`cloudflare:workers`), network guard and latency
  factor. The 8-line change was prototyped (Q5).
- **Which packages are listed:**
  - in the kit repository, every package;
  - in a copy, only the packages that `.rocketflare.json` `ownership` names as patched or ejected
    (the §12 tiers);
  - a sealed, verified package's tests are never collected.

  The test runner (`bin/test.mjs`) runs `kit:verify` first, which takes about 0.1 s.
- **Both drivers:** unchanged. The suite runs under `postgres`, then the `driver` project under
  `neon` through the proxy. Package tests are in the `postgres` run only; the driver conformance
  suite stays app conformance.
- **Imports:**
  - a package's tests reach their own package by relative path (its private modules included,
    since they are inside the package);
  - they reach other packages by name, public or `internal/` (the B1 rule for kit packages);
  - they reach the test kit by `@rocketflare/kit-testkit/...`;
  - host tests also reach the app shell through `@/`, so they run over whichever app collects
    them (Q6).

  Measured import tiers in the moved files (`private.mjs`):

  | Kind of import | Imports | Files |
  |---|---|---|
  | own package, public | 462 | 228 |
  | own package, internal | 257 | 151 |
  | own package, private (becomes relative, allowed) | 143 | 95 |
  | other package, public | 457 | 209 |
  | other package, internal | 441 | 217 |
  | **other package, private** | **45** | **33** |

  The last row is the work list. Each of those imports gets an `internal/` entry in its target
  package, or the test moves to that package.
- **Typecheck:** the web `tsconfig.json` include gains `../../packages/kit-*/tests/**/*`. The
  prototype exits 0. In a copy, a sealed package's tests are typechecked by the kit release, not
  by the copy: the copy's include lists only owned packages, through the same glob written per
  package by `kit:own`.

### 2.3 A copy's gate, today and after (measured)

All runs were in this worktree with the test database up and a load average of about 4–6.
`api.json` and `rest.json` are the per-file reports from the full gate run.

| Step | Today (the copy runs everything except kit-only) | After B2 (only the app-resident files) |
|---|---|---|
| lint · typecheck · build | 1 + 9 + 5 s | same (package typecheck: 0.4–0.9 s each when owned) |
| api project | 21.5 s (190 files) | **5 s** (12 files, 167 tests) |
| the other web projects, kit-only excluded | **25 s** (312 files, 4,410 tests, measured) | **12 s** (109 files, 1,794 tests) |
| driver under neon | 3.8 s | 3.8 s |
| cli · evals | 1.5 + 1.0 s | ~0.5 s (example-commands) + 0 |
| `kit:verify` | — | 0.06 s |
| **Test step** | **≈ 53 s** | **≈ 21 s** |
| **Gate** | **≈ 68 s** | **≈ 36 s** |

The kit repository's own gate today is **153 s** (lint 1, typecheck 9, test 138, build 5;
`pnpm gate`, `/tmp/b2-gate.log`). After B2 it runs the same tests minus the 349 deleted ones,
which is about 121 s of summed file time spread across the workers.

A copy's own tests come on top of the "after" column. The private copies' histories show own
commits touching tests, per copy: 92, 4, 297, 157, 0, 1, 0, 31 and 30. The "today" column
was measured in the kit repository, which has more examples than a copy, so a real copy's saving
is somewhat smaller.

### 2.4 The removal tests: acceptance

B1's removal proofs (renamed scratch copies, B1 "The removal, proved on renamed copies") failed
these numbers of api files: **24 for chat, 64 for knowledge, 76 for both**. There were also
config, ui and driver failures. Every failing file was a kit test of the removed feature. After
B2, all but these leave a copy's gate:

| Failing file today | B2 destination | What B2 does |
|---|---|---|
| `api/route-conformance` | app conformance | Runs `describe<Area>Routes` only for the areas whose unit the app composes (each route suite names its unit) |
| `api/rls-coverage` | app conformance | The pin "platform-read tables are exactly `chunks` and `documents`" becomes "exactly the tables the composed units declare platform-read" |
| `driver/driver.test.ts` | app conformance | The hybrid-retrieval case runs only when `kit:knowledge` is composed |
| `example-sales/api/prompt-visibility` | example | Uses a prompt of its own instead of the `chat` prompt, so removing chat leaves it green |
| `ui/{assembly-nav,assembly-units,navigation-entries,home}` | kit-only (Q13) | Not in a copy |
| everything else in the B1 lists | a package's tests | Not collected in a copy |

**Acceptance:**
- `pnpm examples remove feature-chat`, then `feature-knowledge`, then both, each on a renamed
  scratch copy;
- in each, the copy's gate passes with **0 failures**;
- the same removal with kit-ai patched (so its tests run) fails only in kit-ai's own host
  tests of the removed unit. That is the accepted 1.0 limit (Q6).

### 2.5 Default nav and Home pins

- The renderers (`SideNav`, the Home section host) keep their tests in kit-ui, over a fixture nav
  and fixture Home sections. Those are in the 49 kit-ui unit files.
- "The kit ships these nav entries and Home parts" is a property of the kit's own app. Its four
  files (84 tests) are kit-only.
- A copy that wants to pin its own nav writes its own scaffold test. `rf-how-do-i` says so.

---

## Part 3. Ownership commands

### 3.1 The record

`.rocketflare.json` gains one key, `ownership`. It replaces `localEdits`, which `kit:own`
converts on the first run.

```jsonc
"ownership": {
  "kit-ai":                     { "mode": "patch", "kind": "fix", "reason": "…", "since": "1.0.0" },
  "kit-ui":                     { "mode": "eject", "reason": "…", "since": "1.0.0" },
  "kit-ui/src/components/Card.tsx": { "mode": "copy-out", "to": "apps/web/src/ui/components/Card.tsx", "since": "1.0.0" }
}
```

- `kind` keeps the `localEdits` shape: `fix` is a kit bug worth reporting, `change` is the app's choice.
- A patch lives in `patches/<package>.patch`: a unified diff from the shipped package, written by
  `kit:own <pkg> patch --save`. pnpm's own `patches/` files are named `<name>@<version>.patch`,
  so the two never collide. pnpm's patching cannot be used here because it applies only to
  installed dependencies, not workspace packages.
- `.rocketflare.lock.json` (Q4) holds every package's digest as shipped and as patched, and the
  hash of every scaffold file as born. It is written by `rename`, `kit:own` and `kit:upgrade`.

### 3.2 `kit:verify`

- **Inputs:** `packages/kit-tools/release.json` (the per-file hashes the release shipped), the
  lock file, `ownership` and `patches/`.
- **Checks:**
  1. Every file of every sealed package hashes as shipped.
  2. A patched package hashes as shipped plus its patch. The patch is applied in memory to the
     shipped bytes, and the result must equal the tree.
  3. An ejected package is skipped.
  4. Resolved dependency versions (`pnpm-lock.yaml`) match the release's catalog, except
     `overrides`.
- **Writes:** nothing, unless run as `--save` by `kit:own` and the upgrader.
- **Output, an agent-readable report:** each differing file, its package, and the three ways
  out (copy-out, patch, eject) with the exact command.
- **Exit codes:** 0 clean, 1 differences, 2 cannot read the manifest.
- **Cost:** 57 ms for the 785 files (Q3).
- **Failure modes:**
  - the manifest is missing (kit-tools was ejected and edited): exit 2, saying so;
  - CRLF checkouts: hash the bytes as git stores them (`git ls-files --eol`), and refuse with
    advice when `core.autocrlf` rewrites them;
  - an untracked extra file in a package: reported as a difference.
- **The first `kit:verify`:** `rename` must skip packages (B1 Part 6), so a renamed copy's package
  digests equal the kit's. The rename slice adds a test for this.

### 3.3 `kit:own <piece> copy-out|patch|eject|release`

| Mode | Input | What it writes | What the upgrader then does |
|---|---|---|---|
| `copy-out` | a package file (a public module, or a kit-ui component) and an optional `--to` | Copies the file to the app's tree, with its relative imports turned into package names. Rewrites the app's imports of that module to the copy. Records it. | Swaps the package as usual. Reports when the original changed between the two releases, with the diff (§21 Q6: **report only**, never a silent refresh). |
| `patch` | a package and `--reason`; then the edits | Unlocks the package for edits: the guard allows edits to it while `ownership` holds the record. `--save` writes `patches/<pkg>.patch` and the lock digest. | Applies the patch to the target in the mirror. If it fails, nothing is written (Q10). Re-saves the patch with the new context lines. Runs the package's tests in the gate. |
| `eject` | a package (`--all` for every one) and `--reason` | Records `{mode: eject, since}`. The package leaves `release.json` checks and Biome's skip list; its tests join the app's gate. | Never touches it. Reports the kit's diff for that package between the two releases (`.upgrade/<version>/diffs/<pkg>.diff`). |
| `release` | an owned piece | Copy-out: no change to files, the record goes. Patch: reverts to shipped and deletes the patch. Eject: re-seals when the tree equals what shipped, otherwise refuses and shows the diff. | — |

- Copy-out of server exports (§21 Q3): allowed for any public module, because the copy is just
  an app module importing package names. A module whose identity matters (a class used in
  `instanceof`, a registry) is refused, and the refusal names patch instead. The list is the
  existing class-identity list (`HttpError`, the registries).
- Eject is per package in 1.0 (Q2).

### 3.4 Proofs

1. **Tamper:**
   - a hand edit to a sealed file fails `kit:verify` and names the file and the three ways out;
   - an agent's edit is refused by the guard (Part 4).
2. **Patch round trip:** patch kit-mcp; the gate runs kit-mcp's tests; upgrade across a release
   that touches another line of the same file; the patch re-applies; `kit:verify` is green.
3. **Exit (Q8, b):**
   - a renamed scratch copy runs `kit:own --all eject`, with the guard's core half off and the
     update check off;
   - `pnpm gate` passes, running every package's tests over the copy's app;
   - **acceptance:** green, and its time is reported.
4. **Ejected package still typechecks:** checked as part of proof 3. The ejected packages' tests
   join the copy's typecheck include. Prototyped for one package (§2.2), not for all.

---

## Part 4. The guard's sealed tier

- **Tiers:** `generated`, `sealed`, `open`, `steer`, checked in that order. `generated` is
  today's `sealed`, renamed (Q7).
- **`sealed` covers** `packages/kit-*/**` and `packages/plugin-*/**` (B3), including the
  packages' `CLAUDE.md`. That closes the B1 gap where `app-guidance` let a package's `CLAUDE.md`
  through. The tier refuses always. Unlike steer, a second attempt does not pass.
- **Refusal text:**

  > `packages/kit-ai/src/chat/…` is part of the sealed kit-ai package: every app has the same
  > bytes, and an upgrade replaces it whole. To change it, choose one: copy the module into your
  > app (`pnpm kit:own kit-ai/src/chat/… copy-out`), record a patch with a reason
  > (`pnpm kit:own kit-ai patch --reason "…"`, then edit, then `--save`), or take the whole
  > package as yours (`pnpm kit:own kit-ai eject --reason "…"`). First check whether a seam fits:
  > `docs/CONCEPTS.md` §13.

- **Silent cases:**
  - the package is ejected;
  - it is open for a patch (an `ownership` record with `mode: patch`);
  - the path is a copied-out file's app copy, which is in the app's tree anyway.
- **Not by agent edits:** the upgrader and `kit:own` write packages through node, not through
  the agent's Edit tool. The guard hooks agent tools only, so they need no exemption.
- **The six steer rules** naming moved paths (middleware, auth, tenancy-seam, permissions,
  observability, ui-primitives) are replaced by `sealed`. Their seam advice moves into the
  refusal through the existing advice lookup.
- **`Stop` check:** asks for `ownership` records with reasons, instead of `localEdits`.
- **In the kit repository:** the core half is off (`app == null`), as today. Maintainers edit
  packages freely. `ROCKETFLARE_GUARD=1` turns it on for testing, as today.
- **Hooks:** `.claude/settings.json` calls `node packages/kit-tools/bin/guard.mjs` and
  `…/update-check.mjs`. That file is `manual` today: the replant (B4) writes the new paths once.

---

## Part 5. The upgrader after 1.0 (§16)

### 5.1 Steps

1. **Preconditions:** a clean tree, and `kit:verify` exits 0 or 1. Differences are fine where
   they are owned; an unowned difference stops the upgrade with the three ways out.
2. **Fetch** the target release into `.upgrade/<version>/`, the mirror kept from 0.x.
3. **Swap kit-tools first**, then re-run from the target's `packages/kit-tools/bin/upgrade.mjs`.
   The handover passes `KIT_UPGRADE_ROOT`, the variable kept from 0.x. If kit-tools is patched,
   its patch is applied to the target first; if it is ejected, the upgrade refuses, since the
   app owns its own upgrader.
4. **Sealed packages:**
   - unowned ones are replaced whole;
   - patched ones are replaced, then patched (all patches checked in the mirror first, Q10);
   - ejected ones are left alone, with their diff reported;
   - copied-out files are reported when their original changed.
5. **Scaffold files:** each is compared with the lock (its hash as born or last upgraded):
   - **untouched**: replaced with the target's file, translated into the app's names with
     `rename-lib`, the 0.x translator;
   - **changed by the app**: left alone; the kit's diff is written and reported;
   - **deleted by the app**: skipped and listed (`retiredSurfaces` as today);
   - **new in the target**: added, unless its surface is retired.

   No three-way merge in 1.0.
6. **Generated files:** regenerated (plugin-api doc, unit doors, worker types, barrels).
7. **Dependencies:** the target's `catalog:`, the app's `overrides` re-applied, then `pnpm install`.
8. **Database:**
   - `pnpm db:generate` writes the migration for table changes;
   - SQL supplements are code inside the packages (§5.2), so they arrive with the swap;
   - if a supplement belongs to a patched package, or touches its tables, the report warns.
9. **Check:** `kit:verify --save` (lock rewritten), then the gate.
10. **Report** (§5.4).

### 5.2 SQL supplements and migrations (§11)

- A unit declares `sqlSupplements`. Today's shape is `{name, sql}` and every statement is
  idempotent (`packages/kit-agents/src/supplements.ts`, one statement).
- `migrate` runs the composed units' supplements after the drizzle migrations on every run,
  in unit order. The existing `schema-supplements.test.ts` becomes the kit-core host test that
  checks each one exists.
- The supplements run as the migration owner, like the migrations; the grants phase then gives
  the app role access to what they create. (This line first said they run under the app role;
  that role cannot create objects. Corrected when the slice was built: see "As built: SQL
  supplements".)
- Migrations stay the app's (`apps/web/migrations/`, carried by the replant). A package never
  ships a migration.

### 5.3 Patched, copied-out, ejected: summary

| Piece | Swapped | The app's change | In the gate |
|---|---|---|---|
| sealed | yes | — | `kit:verify` only |
| patched | yes | re-applied (fail → abort) | its package's tests |
| ejected | no | kept | its package's tests |
| copied-out file | the package yes, the app's copy no | kept | the app's own tests |

### 5.4 The report

The report is `.upgrade/<version>/report.md`, plus a JSON twin for agents. One section per class:
- swapped packages;
- patches re-applied, with any context drift;
- ejected packages, with their diff paths;
- copied-out files whose originals changed;
- scaffold files replaced, changed by the app (reported, with the diff), skipped and added;
- regenerated files;
- dependency changes;
- the migration written, and supplements;
- export changes per package, from the ledger (B1's `kit:ledger` data);
- the release's porting-note steps that need a person.

"Registry keys added or removed" (§16's #290 table) is dropped (owner, 2026-12-05): the ledger does not record registry
keys yet (B1 Part 5.2).

### 5.5 Porting notes

They stay. The kit repository keeps `docs/upgrades/unreleased/<slug>.md` fragments, and the
report embeds the manual steps of every note between the two versions. Their meaning narrows:
they describe what a person must do, never what to merge.

### 5.6 Testing the new upgrader

What carries over from the 0.x fixture suite:
- the git fixture builders (a kit at two tags, a renamed copy);
- the note parser;
- the guidance-split tests (they move with `guidance-split-lib` to kit-tools);
- the report-shape style.

The merge, continue, repairs and egress-decision cases go: there is nothing to merge.

The new suite is kit-tools' own `tests/config/upgrade-*.test.ts`. Its central fixture is §19's
acceptance: a renamed scratch app with
- one touched and one untouched scaffold file;
- one patch;
- one copy-out;
- one eject;

which takes a release with **no merge**, and whose report lists exactly the touched items. Each
failure mode gets a case:
- a patch that no longer applies (nothing written);
- an ejected kit-tools (refused);
- an unowned difference (refused);
- a deleted scaffold file (skipped).

### 5.7 `scripts/upgrade.mjs`: the permanent 0.x refuser

A 0.52.x copy's upgrader hands every run to the target's `scripts/upgrade.mjs`. That file must
name `KIT_UPGRADE_ROOT` and import only `scripts/lib/` (pinned by
`tests/kit-only/upgrade-replant.test.ts`). B2 cuts it to:
- a refuser that prints the replant guide (`REPLANT_RELEASE`, `REPLANT_GUIDE`);
- `scripts/lib/replant.mjs`, self-contained.

`upgrade-lib.mjs` (1,878 lines) and the 2,286-line upgrader leave the shipped tree. `scripts/` is
kitOnly, so a copy born from 1.0 never has either.

---

## Part 6. Fixed in 1.0.0 (cannot be added later)

These are named by app-owned files, by older releases' upgraders, or by a person's habits.
Changing any of them later breaks every copy that came before.

1. **Bin paths:** `packages/kit-tools/bin/<name>.mjs` for the names in §1.2. The swap-first step
   runs the *target's* `bin/upgrade.mjs` from an older release's code, so `upgrade`, `verify`
   and `own` can never move.
2. **pnpm script names:**
   - today's names: `gate`, `test`, `bootstrap`, `preflight`, `plugin`, `design:lint`,
     `design:docs`, `examples`, `kit:upgrade`, `dev*`, `db:*`, `seed`, `security:sandbox`;
   - new: `kit:verify` and `kit:own`.
3. **`.rocketflare.json` keys:**
   - kept: `kit {name, repo, version, commit}`, `app`, `defaultPlugins`, `retiredSurfaces`,
     `guidance`, `history`;
   - new: `ownership`, `overrides`, `format: 1`;
   - left with the 0.x upgrader: `localEdits` (converted), `neverPort`, `manual`, `core`, and
     `kitOnly` in a copy. A copy's file drops these; the kit repository keeps `kitOnly` for
     `rename`.
4. **Files:**
   - `.rocketflare.lock.json` (with a `format` field);
   - `packages/kit-tools/release.json`;
   - `patches/<package>.patch`;
   - `.upgrade/<version>/`.
5. **Test locations:** `packages/<pkg>/tests/{api,ui,config}`. The `@testkit/*` alias name (B1
   §3.3: plugins import it 112 times).
6. **The handover:** `KIT_UPGRADE_ROOT`, and `scripts/upgrade.mjs` as the refuser.

---

## Part 7. The 82 deprecated stubs

The stubs are:
- 77 in `packages/shared/src/`, each `export * from '@rocketflare/kit-contracts/<module>'`;
- `apps/web/src/plugins/api/ui-wiring.ts` and `plugins/types.ts`;
- `apps/web/src/db/schema/kit.ts`;
- `apps/cli/src/plugins/{api,types}.ts`.

They exist for published plugins built against 0.52.

**B2 must:**
- keep every stub byte-identical;
- treat them as scaffold. They sit in app-owned trees, and `packages/shared` also holds app
  files (`app.ts`, `contracts.ts`, the example contracts), so `packages/shared` is not a sealed
  package. Their hashes go into the lock like any scaffold file, so a later release that removes
  them deletes them where untouched and reports them where edited.
- re-point `@testkit/*` at `packages/kit-testkit/src/`. There is no stub, and `example-feature`'s
  tests use the alias. The B1 plan run reported 13 problems for exactly these imports.

**B2 must not:**
- remove a stub;
- add a new one: the test kit's move is covered by the alias.

**What removes them:** a `removed` row in `plugin-entries.json` in the first minor after the last
published plugin's 1.0 major (B1 §3.3; B3 schedules it, with the plugin majors). The sites plugin's `vi.mock`
crossing (`@/db/client`) is B3's.

---

## Part 8. Slices

| # | Slice | Size | Risk | Depends on | Runs beside | Proved by |
|---|---|---|---|---|---|---|
| S1 | **Move** kit-tools, kit-testkit, kit-evals: the codemod with folder roots, then the layouts of §1.2–1.4; scripts, hooks, workflows and configs re-pointed (§1.2); `scripts/` keeps the kit-only files | L | medium | — | — | Full gate green, same 9,051 tests; every pnpm script `--help`s; `bootstrap --check` on a renamed scratch copy; `upgrade-replant.test.ts` green |
| S2 | **0.x upgrader cut** to the refuser over `replant.mjs`; delete the 11 test files | S | low | S1 | S3, S4 | `upgrade-replant.test.ts`; a 0.52.3 scratch copy's `kit:upgrade --to 1.0.0` is refused with the guide |
| S3 | **Tests into packages** by §2.1's rules: `test-homes.mjs` data, `testDirs` and tsconfig, devDependencies, 45 private cross-package imports resolved, `@testkit` re-pointed | L | medium | S1 | S2, S4 | Kit gate: same per-file test counts before and after (the JSON reports diffed) |
| S4 | **Release manifest and lock, `kit:verify`**; `rename` skips packages and writes the lock | M | low | S1 | S2, S3 | Tamper case; renamed copy's first `kit:verify` green; 785-file timing in the test |
| S5 | **Copy's gate tiers** and composition-aware conformance (§2.4) | M | medium | S3, S4 | S6 | The removal acceptance on three renamed copies, 0 failures; the copy's gate time measured against §2.3 |
| S6 | **`kit:own` and the guard's sealed tier** (Parts 3, 4), `localEdits` conversion | M | medium | S4 | S5 | Guard tests (refusal text, silent cases, kit repo off); patch round trip without an upgrade |
| S7 | **SQL supplements in migrate** | S | low | S1 | S3–S6 | `schema-supplements` host test; migrate twice is a no-op |
| S8 | **The new upgrader** (Part 5) | L | high | S4, S6, S7 | — | The §19 acceptance fixture and the four failure cases (§5.6) |
| S9 | **Exit proof** (Q8 b) | S | medium | S5, S6 | S8 | A renamed scratch copy, all packages ejected, gate green |
| S10 | **Docs:** CONCEPTS §13 (ownership, tiers, the new upgrader), the package READMEs' "Testing it", SETUP, `rf-how-do-i`, `rf-upgrade` (its 1.x half), rules | M | low | S5, S6, S8 | — | `rf-agent-docs` check; doc tests green |

**Critical path:** S1 → S3 → S5, and S1 → S4 → S6 → S8. With two agents, about five steps long.

**1.0 needs:** S1–S8 and S10. S9 is the exit proof the plan requires (§19), so 1.0 too.

**Not in 1.0, and dropped** (owner, 2026-12-05: nothing waits for a later minor by name; the actor-baseline
functions still shrink when touched):
- partial eject (Q2);
- the `requires` skip for package tests (Q6);
- `kit:verify --online`;
- registry-key diffs in the report;
- three-way help for changed scaffold files;
- the demotion signal (§21 Q8);
- kit-agents removal (B1);
- the 33 actor-baseline functions (they shrink when touched).

---

## Part 9. Every "for B2" item, with a disposition

| Item (source) | Disposition |
|---|---|
| kit-tools, kit-testkit, kit-evals move together (B1 §1.6) | S1 |
| `scripts/lib` is 113 files flat (B1 §1.1) | S1, §1.2's twelve folders |
| kit-testkit's public API is wrong: 87 app API test files import private helpers (B1 §1.1) | S3. Most of those files become package tests; the 15 helpers the app-resident tests use become public (Q15) |
| `tests/kit/integration.ts` → app `renderWithProviders` escape (B1 §1.2) | S1, through the hand-in (§1.3) |
| `@testkit/unit` builds its platform with `cloudflarePlatform` at six sites (B1 5.2) | S1, through the hand-in |
| Tests import the test kit by name (B1 5.2) | S3 |
| Package database tests stay in the app's `api` projects; "B2 decides" (B1 5.2) | Decided: they live in packages and join the existing projects (Q5) |
| kit-ui's own tests move with the package (B1 5.2) | S3: 49 kit-ui unit files |
| 234 relative imports from 154 test files (B1 guards entry) | S3. They become relative-within-package (allowed) or package names; 45 imports in 33 files need an `internal/` entry or a different home |
| README "Testing it" says tests live in apps (B1 docs entry) | S10 |
| `.claude/settings.json` hooks become kit-tools bins (B1 5.2, plan §13) | S1 (kit), B4 (copies: the file is `manual`) |
| Registry keys not in the ledger; the upgrader's export scan (B1 5.2) | Export scan: S8 report. Registry keys: dropped |
| The 1.0.0 handover (B1 5.2, §1.6, O7) | S2 |
| `rename.mjs` must skip packages; the first `kit:verify` (B1 Part 6) | S4 |
| `packages/kit-*/**` is steer, not sealed; package `CLAUDE.md` passes as app guidance (B1 docs entry) | S6 (Part 4) |
| `kit-guard-rules.mjs`' 78 path advices re-keyed; sealed tier is B2 (B1 Part 6) | S6 |
| Biome lints the packages (B1 2.1; plan §16: sealed packages leave lint) | S5: a copy's `biome.json` ignores sealed packages. Owned packages and the kit repository lint them |
| Surfaces' six entries left in kit-tools and kit-evals: agent replay, evals tree, demo seed (B1 surfaces entry) | S1. The entries point at the app files that stay (`apps/web/scripts/{seed,agent-replay}.ts`, `apps/evals/suites`). `surfaces-off-packages.test.ts` drops to 0 |
| The removal failure lists (B1 AI split) | S5 acceptance (§2.4) |
| kit-agents removal not built (B1 AI split) | Dropped (owner, 2026-12-05) |
| The `example-recipes` / `examples-removed` CI job | S5. Its expected failures fall to 0 |
| 33 actor-baseline functions (B1 5.2) | Not B2; they shrink when touched |
| The 82 stubs (B1 §3.3) | Part 7; removal with the plugin majors (Stage 8) |
| Sites `vi.mock` of `@/db/client` (B1 §3.3) | B3 |
| Plugin packages are surfaces (B1 5.2) | B3 |
| §21 Q3, copy-out of server exports | Allowed, except identity-bearing modules (§3.3) |
| §21 Q4, the composition smoke | It is the conformance set (51 files, 1,264 tests, 26 s summed); no new smoke |
| §21 Q6, refresh an untouched copied-out file | Report only (§3.3) |
| §21 Q8, demotion signal | Dropped (owner, 2026-12-05) |
| §12 `tests/config` splits three ways | §2.1: 46 app, 92 package/tooling, 0 kit-only (the kit-only share comes from `kit-only/`) |
| §11 SQL supplements; warn when a supplement touches a patched package | S7, S8 |
| §16 dependency `catalog:` and recorded overrides | S8 (`overrides` key fixed in 1.0.0) |
| §18 replant items (role rename, entity-type supplement, theme and brand names, runtime names, guidance split, migrations carried, agent-key check, older-release normaliser, subscriber ids) | B4. The pieces B2 hands over are in Part 10 |
| Brief: "`launch.kit.json` must keep working" | Removed in Phase A (Q12) |

---

## Part 10. What `/rf-replant` (B4) needs from B2

1. **The 1.0 records:**
   - the `.rocketflare.json` 1.0 format (Part 6);
   - a library call that writes it, and the lock, from a replanted tree.
2. **`localEdits` → `ownership` conversion.** Measured over copies A–I (all at kit 0.51.4):
   12 local edits.
   - 9 of them are the same `fix` of `tests/config/ui-sources.test.ts`. That file is app
     conformance in 1.0, so these simply stay app files: no patch needed.
   - The other 3 are `change`s to the kit uploads service and targets, which become kit-core
     patches.
3. **The test classifier as data** (`test-homes.mjs`), so the replant can sort a copy's test
   files:
   - kit tests the copy did not change: deleted, since they now live in the package;
   - kit tests the copy changed: kept as the app's own, with a note;
   - the copy's own tests: kept, imports rewritten by the B1 codemod.
4. **`kit:verify` green** on the result: the replant's last step.
5. **`rename-lib` exported from kit-tools**, for translating scaffold files into the copy's names.
6. **The refuser and `replant.mjs`** (S2): the entry a 0.52 copy reaches.
7. **The guard:** the replant writes through node, so the sealed tier does not get in its way.
   The new hook paths go into `.claude/settings.json` once.
8. **The migrate supplement runner** (S7): the replanted copy's first `db:migrate` applies them.

---

## Part 11. What was not verified

- **The whole test move.** Only 2 files (kit-mcp: one host test, one unit test) were moved and run
  from a package. The other 405 follow the same rules. The 45 private cross-package imports were
  counted, not resolved.
- **The classifier's edges.** About 20 files near a rule's boundary were not read one by one. The
  app-resident set (125 web files plus 1 cli file) was run: **121 files, 1,961 tests, all
  green**. Four files of the list matched no project in the way the two runs were split, so
  they were not run.
- **The "after" gate.** These were vitest runs over the app-resident files in the kit
  repository, not a renamed copy with packages sealed. Lint, typecheck and build were assumed
  unchanged. No copy's gate was measured: their own tests were not run (read-only).
- **`kit:own`, the sealed tier, the new upgrader and the release manifest** were not built.
  Only the hashing was timed, by a throwaway script, not by a `kit:verify` implementation.
  Line-ending and symlink cases are reasoned, not tested.
- **An ejected package typechecking.** Shown only through the package-tests include (§2.2, exit
  0). Ejecting all nine and running the gate is S9.
- **Removal acceptance after B2** (§2.4). Derived from B1's measured failure lists and this
  doc's destinations; not re-run.
- **Provisioning edits in the copies** (Q9). Seen in `git log` file lists, not read or counted
  per copy.
- **Scratch-proof caveat.** A checkout under `/tmp` on macOS typechecked with
  `SystemActor` reported as two different types: once as `/tmp/…` and once as
  `/private/tmp/…`, because the symlinked path gives two module identities. The same tree under
  its real path typechecks clean. Scratch proofs must run from a real path.
- **kit-evals tests running under the evals vitest from the package.** Not prototyped. The evals
  config has no `testDirs`, so S1 adds one.

## As built: kit-tools, kit-testkit and kit-evals moved

Slice S1, on `kit/b2-move` from `kit/1.0-phase-b` at `9c78df69`.

**What moved.** The codemod moved 241 files (`scripts/codemod/b1.mjs --packages
kit-tools,kit-testkit,kit-evals --private-relative --apply`, on a scratch clone, committed as it
wrote them):

- kit-tools: 146 files, from `scripts/` and `apps/web/scripts/`;
- kit-testkit: 77 files, from `apps/web/tests/{kit,helpers}`, `setup.ts` and `api-setup.ts`;
- kit-evals: 18 files, from `apps/evals/kit/`.

Commit 1 is the tool's output alone. The tool was fixed five times on the way, each fix
committed before a re-run from clean:

- self-built paths in files that stay;
- the move's own inputs are left alone;
- a path written from `apps/web` is followed anywhere;
- migrations are never rewritten;
- a `./`-relative path inside `apps/web` gets the path from its file.

The 0.x upgrader's 38 library files are copied back byte-identical under `scripts/lib/`.
`scripts/upgrade.mjs` is untouched. `scripts/` now holds 56 kitOnly files, the upgrader and its
38 copies, and nothing else (checked by script).

**Commands (Q14).** There are 32 commands in `packages/kit-tools/bin/`, one per file. Every pnpm
script kept its name:

- 105 scripts before, 117 after;
- 72 unchanged;
- 33 re-targeted to `packages/kit-tools/bin/<name>`;
- 12 added, each a package's own `typecheck`.

The migrator and the roles step gained their own commands, `bin/migrate.ts` and
`bin/db-roles.ts`; their `src/` modules export a function and no longer run on import.

A probe ran every harmless script and statically resolved the rest (105 of 105). Each script
gave the same exit status and resolution as on the base.

**Test kit (Q15).** The 15 helpers the app's tests import are public under `fixtures/`; the rest
are under `internal/`. `@testkit/*` keeps its name and resolves into `packages/kit-testkit/src`,
so the whole src is reachable through the alias.

The boundary escape is closed: the app hands in `renderWithProviders` through `provideTestApp`.
`@testkit/unit` takes its platform from `testHost.platform`, which the base already did.

**Hooks, CI and install.**

- The hooks run `packages/kit-tools/bin/{guard,update-check}.mjs`. Each hook in
  `.claude/settings.json` was invoked with realistic stdin JSON: exit 0, under 0.11 s.
- `plugin-ci.yml` finds the plugin tool in either place, kit-tools from 1.0 or
  `scripts/plugin.mjs` in a 0.x tag.
- `install.sh` runs `packages/kit-tools/bin/bootstrap.sh`, and falls back to `scripts/` for an
  older tag.

**Guards and scans.**

| Guard | Before | After |
|---|---|---|
| `package-readmes` | 9 packages, 46 tests | 12 packages, 62 tests (adds a check that the kit-tools README names every `bin/` command) |
| `source-comment-paths` | 9 packages | 12 packages |
| `kit-package-manifests` | 12 tests | 15 tests |
| kit ledger | 5,085 rows | 5,280 rows |

`source-comment-paths` found 95 stale paths or decision numbers in the moved comments, all fixed.
It now skips a conformance suite's case labels.

These scans exclude the Node-only packages by name:

- node-apis;
- driver-results;
- theme-names;
- ui-sources;
- actor-constructions;
- role-name-comparisons.

**Proofs.**

- `pnpm gate` is green.
- Per-file test counts: 666 files before and after; 9,280 tests passed before, 9,298 after (+18):
  - `package-readmes` +16;
  - `kit-package-manifests` +3;
  - `plugin-ci` +1;
  - `kit-files` −1 (its in-place fixture test was removed with the in-place table);
  - `surfaces-off-packages` −1 (its "move later" test was removed: all 12 are sealed).
- These checks are green: `kit:ledger --check`, `kit:ledger --registries`, `kit:boundaries`,
  `kit:thin-pages`, `plugin-api-doc --check`, `release-check --unreleased --base
  kit/1.0-phase-b`.
- `pnpm plugin check example-feature` passes, and `db:generate` reports no changes.
- The 0.x upgrader's 13 test files (366 tests, replant included) are green.
- Two renamed scratch copies were gated, each on its own test database, dropped afterwards by
  exact name:
  - kitOnly removed: full gate green;
  - examples also removed: full gate green.
- `pnpm preflight` in both copies stops at the same two steps as the base, `.dev.vars` and the
  dev database (neither is created here).
- In a scratch clone, both CI plugins (analytics-v3.18.0, web-knowledge-v3.18.0) were installed
  the way `kit.yml` does it. Their 22 `@testkit` imports resolve, and the full gate is green.

**Two defects only the scratch copies found.**

- A `./tests/setup.ts` in the vitest config was rewritten as a repository path; fixed in the
  tool.
- The rename skipped `tests/config/kit-manifest.test.ts`, whose imports are now package names.
  Its exclusion dates from before the token map kept the manifest's name, and is gone.

**Not verified.**

- `plugin-ci.yml` against a real 0.x tag in Actions.
- `install.sh` from the published site.
- `pnpm bootstrap` past preflight (it would create a dev database).
- The test kit still imports kit-platform-cloudflare's testing internals in 12 files (the
  binding fakes and the Workflow step double). Only the platform is taken from the hand-in.

## As built: SQL supplements

Slice S7, on `kit/b2-sql` from `kit/1.0-phase-b` at `47c59232`.

**Before.** One supplement existed: kit-agents' foreign key from `ai_usage.agent_run_id` to
`agent_runs.id` (`packages/kit-agents/src/supplements.ts`), a plain array no code read except one
test. Nothing applied it as a supplement. It reached databases only because its statement had been
pasted by hand into migration `0046_kit-ai-usage-run-fk.sql`, in place of the `DROP CONSTRAINT`
drizzle-kit wrote. So on every path (dev `db:migrate`, the test and eval setups, `db:migrate:ci` on
deploy and `provision migrate`, a renamed copy, which carries the journal) it was the journal that
applied it, once. The unit contract had no `sqlSupplements` field; no plugin or domain could declare
one, and nothing would have run it. The test checked that each supplement's text appeared verbatim
in some migration. A copy that applied the generated `DROP` unedited lost the key silently, and a
later change to a supplement would have needed another hand-pasted migration.

**Now.**

- **Declaration.** `@rocketflare/kit-core/db/supplements` (public, new): `sqlSupplements(unitId,
  [{ name, sql }])` returns a declaration branded with `Symbol.for('rocketflare.sqlSupplements')`.
  A unit exports it from its schema slice beside its tables; kit-agents' `schema.ts` now
  re-exports `./supplements` (`AGENTS_SQL_SUPPLEMENTS`, unit `kit:agents`).
- **Which units.** The migrator reads the app's schema barrel, `apps/web/src/db/schema/index.ts`,
  which `drizzle.config.ts` already reads and which loads under plain Node with no aliases and no
  `cloudflare:` imports (checked with tsx from `/tmp`). That barrel is already the line a copy
  removes with a unit ("its tables leave with its line"), so a removed chat or knowledge unit takes
  its supplements with its tables, by the same edit. `src/kit.ts` is not read: it imports the
  platform. This is the one mechanism. The supplements are not a unit-object field, because the unit
  objects are only reachable through `kit.ts`.
- **Order.** The kit's units in `KIT_UNIT_ORDER` (the order of `KIT_UNIT_IDS`, which is the order
  `src/kit.ts` composes them), then every other declaring unit by id; within a unit, as declared. A
  plugin or a domain may declare supplements the same way, since the migrator reads the whole
  barrel. But no plugin entry exports `sqlSupplements` yet (B3's engines will import it as a
  package), and a domain's own objects belong in the app's journal as a custom migration.
- **Applying.** `runMigrations` loads the supplements before it connects (a barrel that does not
  load fails the run before it migrates). After the drizzle migrations it applies them in one
  transaction, on every run, over the same driver as the run: postgres.js, or the Neon `Pool`
  through `openScriptSql`. Nothing in the change is driver-specific outside
  `kit-tools/src/database/internal/sql.ts`, which already was the scripts' seam.
- **Where the barrel is found.** `schema` defaults to `src/db/schema/index.ts` in the folder holding
  the migrations folder (drizzle.config.ts's layout), so every existing caller gets it with no
  change: `db:migrate`, `db:migrate:ci` (deploy, the deployer, `provision migrate`), the testkit's
  setup, the driver conformance suite, the eval setup and `db:generate`'s scratch check. A missing
  file is an error. `schema: false` skips the supplements; only the kit-only test that applies a
  0.36.1 history first passes it.
- **Failure.** The run fails with `SQL supplement '<name>' of unit '<unit>' failed, so none was
  applied: <Postgres message>`, and the transaction rolls every supplement back. The migrations
  themselves stay applied; they are already committed by drizzle's own transaction. `db:migrate`
  then stops before the grants phase, and a deploy stops before `wrangler deploy`.
- **Composition checks.** A unit declared twice, a name repeated in a unit, or an empty name or
  statement is refused.

**The idempotency rule** (`kit-core/src/db/supplements.ts` and `.claude/rules/kit/database.md`):

- One statement per supplement.
- Running it again on a database that has its object changes nothing.
- A changed statement in a later release changes the object: use `CREATE OR REPLACE` for a
  function, view or trigger; `IF NOT EXISTS` for an extension or index; a `DO` block that checks
  the catalogue for a constraint. A kind with no `OR REPLACE` takes a new name and drops the old
  one `IF EXISTS`.
- Nothing Postgres refuses in a transaction (`CONCURRENTLY`, `VACUUM`).
- It may rely on every table, and on the supplements of earlier units only.

This is checked mechanically in the only way that holds for arbitrary SQL. The test runs
`runMigrations` again, and then every composed supplement again, over the migrated test database,
and compares a catalogue fingerprint: constraints, indexes, non-extension functions, triggers,
views, policies, extensions, and the app role's grants. A non-idempotent statement either errors
(the test fails) or changes the fingerprint (the test fails).

**Retiring a supplement.** Nothing drops the object of a supplement a release stops declaring, or
of a unit a copy removed; this is the same as a table whose drop nobody writes. A release that
retires one ships a dropping supplement in its place. For 1.0 this does not matter: the only
supplement is kit-agents', and kit-agents is not removable.

**Roles.** The design said supplements run "under the fixed role `rocketflare_app`". They cannot,
and do not: that role has DML only (no DDL) and is subject to RLS. They run as the migration owner
(`DATABASE_URL`'s user), like the migrations, so the owner owns their objects as it owns the tables.
Between the role phase and the grants phase of `db:migrate`, the grants phase gives the app role
whatever a supplement makes among tables, views and sequences; functions are executable by PUBLIC
by default. The role is `APP_ROLE`: `rocketflare_app` in the kit, and `<snake>_app` in a renamed
copy (translated by the rename, open question 14). A supplement that names it must use `APP_ROLE`.
The rule also forbids `SECURITY DEFINER` over a tenant table, since the owner bypasses RLS. No role
was renamed.

**Measured.**

- Catalogue equality. On this checkout's test database (`rocketflare_test_c2310058`), a
  `pg_catalog` dump was taken after migrating with the base code: extensions, functions, triggers,
  views, matviews, policies, RLS flags, table and sequence grants, owners, constraints, indexes,
  default ACLs, schema ACLs and the migration count, 1,160 lines. It was identical (sorted) after
  the new migrator ran, and after the full `pnpm test`.
- A fresh scratch database (`rf_b2sql_scratch`, created and dropped by exact name) was migrated
  twice by the real commands: `db-roles --phase=role` → `bin/migrate.ts` → `--phase=grants`. It
  printed `SQL supplements applied (1)`. The second run's dump equalled the first's, and both
  equalled the test database's.
- On the same scratch database, the foreign key was dropped by hand and `bin/migrate.ts` re-run
  under `DATABASE_DRIVER=neon` through the local Neon proxy. The key came back, and the dump again
  equalled the original. This is the case of a copy that once applied drizzle's `DROP`.
- `drizzle-kit generate`: "No schema changes, nothing to migrate".
- `schema-supplements.test.ts`: 7 tests (was 4), 1.6 s for the file. It passes under `postgres`,
  and under `neon` through the proxy (`GATE_SUITE_DRIVER=neon`). The "verbatim in a migration"
  test is gone, because the migrator now applies the statement. New tests cover:
  - the composed list and its order;
  - the composition refusals;
  - the missing-barrel error;
  - migrate-twice and supplements-twice;
  - a failing supplement named and rolled back.
- Full `pnpm test`, four steps, all green:
  - web: 451 files, 6,738 tests;
  - config: 190 files, 2,230 tests;
  - cli: 283 tests;
  - evals: 50 tests;
  - the driver pass under `neon`: 3 files, 20 tests.
- `pnpm test kit-only`: 139 files, 2,328 tests.

**Where the test lives.** `apps/web/tests/api/schema-supplements.test.ts`, beside where it was.
`packages/kit-core/tests/` and its `testDirs` wiring do not exist on this base; the tests slice
(`kit/b2-tests`) carries the file to `packages/kit-core/tests/api/`.

**Other changes.**

- Generated files, each regenerated by its command:
  - `pnpm kit:ledger`: 5,280 → 5,292 rows. Added are kit-core's `db/supplements` module (7 rows),
    kit-agents' two schema constants, and kit-tools' `applySqlSupplements`,
    `loadSqlSupplements` and `schemaBesideMigrations`. Changed are the `RunMigrationsOptions`,
    `AgentsSchema` and `@/plugins/api/peers#AllTables` hashes.
  - `node scripts/codemod/layout.mjs --write`: the tree and kit-core's `exports`.
  - `pnpm plugin export example-feature --in-place`: the `AllTables` hash.
- `scripts/lib/kit-layout.mjs` (an `added` entry, and the `db/` purpose) and
  `scripts/lib/kit-packages.mjs` (`db/supplements` among kit-core's public entries).
- `tests/kit-only/schema-slices.test.ts` lists the two new barrel names as added since the split,
  and counts `supplements.ts` among the files a slice re-exports.
- `tests/kit-only/knowledge-chunk-migration.test.ts` passes `schema: false` for its part-way history.

**Not verified.**

- A real Neon branch (`TEST_DATABASE_BRANCH`) and a real deploy. The Neon path is proven only
  through the local proxy.
- `pnpm eval`'s setup at runtime (it typechecks, and the barrel loads from any cwd).
- A renamed scratch copy was not gated in this slice.
- Two `db:migrate` runs at once against one database. The supplements' transaction does not
  serialise them, as before for `CREATE EXTENSION` and drizzle.
- Published plugins that recorded `@/plugins/api/peers#AllTables` will see `plugin check`'s
  "changed since the plugin was exported" warning, because the barrel's type gained two constants.

## As built: tests in their packages

Slice S3, on `kit/b2-tests` from `kit/1.0-phase-b`, which was merged in twice: at `5b852bc9`
(the gitleaks allowlist) and at `5a915cfb` (the SQL slice; the tree doc regenerated by
`layout.mjs --write`, the ledgers by `pnpm kit:ledger`).

**The rules (Q5, Q13, Q15).** `scripts/lib/test-homes.mjs` (kit-only) places every test file by
the code whose behaviour it asserts, first match wins: an example surface's file goes with it; a
kit-only file stays unless `KIT_TOOLS_FROM_KIT_ONLY` names it; the named lists (`CONFORMANCE`,
`SCAFFOLD`, `KIT_ONLY`, `SUBJECT`), each entry with its reason; the CLI's tests are kit-cli's and
the eval kit's unit tests kit-evals'; the driver suite is conformance; a ui test of the app's
pages, shell or brand is scaffold; every other test belongs to the highest kit package it
imports, not counting the harness (the test kit, the Cloudflare `testing/` fakes, kit-tools'
`repository/` readers). The classifier throws on a file it cannot place.
`scripts/codemod/b2-tests.mjs --apply` wrote the table (`scripts/lib/test-homes.json`, 655 rows,
each with its rule and reason) and moved the files.

| Home | Files | Design (§2.1) |
|---|---|---|
| kit-core | 91 host + 29 unit = 120 | 82 |
| kit-ai | 57 + 21 = 78 | 82 |
| kit-agents | 43 + 3 = 46 | 61 |
| kit-mcp | 9 + 2 = 11 | 17 |
| kit-sdk | 6 + 4 = 10 | 27 |
| kit-platform-cloudflare | 6 + 9 = 15 | 14 |
| kit-ui | 51 | 50 |
| kit-contracts | 5 | 6 |
| kit-cli | 16 | 16 |
| kit-tools | 61 (47 from kit-only) | 60 |
| kit-testkit | 11 | 10 |
| kit-evals | 6 | 8 |
| app: conformance | 46 | 51 |
| app: scaffold | 65 | 58 |
| app: examples | 17 | 17 |
| app: left for S-sql (`schema-supplements`) | 1 | — |
| kit-only (incl. the 4 nav/Home pins in `kit-only/ui/`, and the 11 0.x upgrader files S2 deletes) | 96 | 96 |
| **Total** | **655** | **655** |

Why the split differs from the design's: the design placed a test by the highest package it
imports. The `SUBJECT` list (100 entries) overrides that where the imports misplace a test, and
that moves most of the difference:

- 30 import no kit package at all (they drive routes and parse responses with the contracts):
  12 to kit-core, 8 to kit-testkit, the rest to the package whose route they drive;
- 70 import a higher package they use as a tool, not a subject: the Workflow class that runs an
  agent (`kit-platform-cloudflare` → kit-agents or kit-core, 12), the plugin contexts (`kit-sdk`
  → kit-core, kit-ai, kit-agents, 11), the MCP caller (`kit-mcp` → kit-core, 6), an agent run
  under a core rule (`kit-agents` → kit-core, 9), knowledge under a core rule (`kit-ai` →
  kit-core, 10), and so on.

By origin, against the design's second table (package host / package unit / app / kit-only):

| Origin | Design | As built | Why |
|---|---|---|---|
| `api` (236) | 218 / 5 / 13 / — | 212 / 5 / 19 / — | six more stay as scaffold: the app's assembly (`health`, `spa-catch-all`), its schema relations (`schema-relations`, `-chat`, `-knowledge`, each listed by its feature surface), its `inventory-public-functions` and `agent-recordings` (the app's recordings, moved back after the move); `schema-supplements` stays for the SQL slice |
| `config` (138) | — / 92 / 46 / — | — / 94 / 44 / — | two fewer in the app than the estimate; each file's rule and reason is its row in `test-homes.json` |
| `ui` (106) | — / 47 / 55 / 4 | — / 50 / 52 / 4 | three fewer in the app than the estimate (the `ui-app` rule: a page, shell, brand or `app-ui` import, or a feature surface listing it); each row says why |
| `kit-only` (139) | 47 tools, 81 + 11 stay | 47 tools, 92 stay | as designed (the 11 0.x upgrader files are S2's to delete) |
| driver, examples, cli, evals (36) | 24 / 12 | 22 / 14 | the eval app's `datasets` and `compare` test its datasets and script: scaffold, not kit-evals |

The design's per-file list was not kept, so these are explained by rule and by count, not file by
file.

One split after the scratch copies: two `surface.test.ts` cases judge this checkout against the
kit's plugin ledger (the reference plugin's freshness), which a renamed copy never matches. They
are kit-only, `kit-only/reference-plugin-manifest.test.ts`; the rest of `surface.test.ts` ships.

**The move.** Commit `2bf34f89` is the codemod's output alone: 449 files moved (the tests and
14 helpers and pin files that move with them), 404 rewritten (specifiers only). Then config
(`ea50ae19`), then hand fixes, each with its reason (`dd891016`):

- `testDirs` lists `packages/kit-*/tests/<kind>`; `kit-only-ui` (jsdom, `tests/kit-only/ui/`) is
  registered with `kit-only`, only while the directory exists; the gate's kit-only suite is both;
- typecheck: the web tsconfig includes `packages/kit-*/tests/{api,ui,config}`, the CLI's
  `packages/kit-cli/tests`, the eval app's `packages/kit-evals/tests`, so every test is in exactly
  one program (checked: 412 package test files in the web program, cli and evals clean);
- `apps/cli`'s vitest collects `packages/kit-cli/tests/cli`, `apps/evals`' unit config
  `packages/kit-evals/tests/evals`;
- devDependencies: each package names the kit packages its tests import beyond its dependencies
  (`kit-package-manifests` holds it; `.npmrc` `ignore-workspace-cycles=true`, since a test's
  devDependency may point back up);
- `kit:boundaries` ignores `packages/*/tests/**` (the tests have their own rule, below); a
  kit-internal module reached only by another package's tests counts as reached;
- `gate --changed`: `fsHelpers()` finds the file-reading helpers where the tests now live
  (`fixtures/db` is one again, as before S1);
- 11 tests built paths from `__dirname` that assumed `apps/web` or `apps/cli`; the role pins take
  their folder.

**No private module of another package (Q15).** Every case was fixed without making anything
public for a test:

- 47 modules became kit-internal entries by the recipe (`scripts/codemod/b2-internal.mjs` moves
  each to its area's `internal/` and rewrites every specifier and mention; then
  `INTERNAL_ENTRIES`, `layout.mjs --write`, `pnpm kit:ledger`): kit-agents 7, kit-ai 10, kit-core
  7, kit-mcp 2, kit-platform-cloudflare 3, kit-ui 7, kit-contracts 1, kit-evals 1, kit-tools 9;
- the test kit gained `fixtures/sse`, `fixtures/upload-routes` (public, the app's tests use them)
  and `internal/agent-keys`; `internal/startup-error` became private (no other package reaches it);
- `agent-recordings` moved back to the app (scaffold);
- app tests reach kit-ui through its public entries (`components/shared`, `queryKeys` from the
  app's `kitUi`), and the test kit through its public ones only.

`tests/kit-only/test-imports.test.ts` holds the rule over every package test, every app test and
every plugin test: no relative path out of a package, no other package's test file, no other
package's private module (static, dynamic and `vi.mock` specifiers), no app test into the test
kit's `internal/`. No exceptions: the one it started with (`schema-supplements` → kit-agents' private
`supplements.ts`) went with the SQL slice's merge, and the guard said so. Floor: more than 550 files and 2,000
cross-package imports (588 and 2,390 when written); a planted fixture proves each kind is found,
and a second case fails an exception that is no longer needed.

**Docs.** The 12 package READMEs' "Testing it" (every command run: 41 commands, all green),
`.claude/rules/kit/testing.md` (where a test lives; `paths:` gains `packages/*/tests/**` and the
eval app's tests) and `testing-api.md` (`packages/*/tests/api/**`), CONTRIBUTING (the projects
table, the boundary text), CONCEPTS (the kit-only entry), KIT.md's test line, and 63 mentions of
a moved test re-pathed across rules, guides, skills and comments. The porting note is
`docs/upgrades/unreleased/tests-in-their-packages.md`.

**Guards, measured before and after.**

| Guard | Before | After |
|---|---|---|
| network guard (api projects' setup) | 190 / 9 / 48 files (api / api-isolated / api-fixtures) | same |
| isolation markers (`api-isolated`) | 9 | 9 |
| kit-only (copy never has it) | 139 files, 1 project | 96 + 4 files, 2 projects |
| rename | deletes `tests/kit-only/`, unwires `--project kit-only` | same: `kit-only-ui` is never named in a script, only in the config's conditional |
| `kit-manifest` (a copy carries no kit-only path) | green | green (no kitOnly path names a moved file) |

**Proofs.**

- Same tests, per file: the gate's plan run with JSON reporters before (on the base) and after,
  each file mapped through `test-homes.json`, cli and evals included, the driver suite under both
  drivers. Before 669 files, 9,325 tests; after 671 files, 9,328 tests; 0 failed in either. The
  only differences: `surface.test.ts` 29 → 27 with its two freshness cases in the new
  `kit-only/reference-plugin-manifest.test.ts` (2), and the new `test-imports.test.ts` (3).
  (Measured before the last split and the SQL slice's merge; the full gate after both is below.)
- `pnpm gate` green on the branch, and on the base for timing, back to back, load average 11–14
  (other sessions' work on the machine): base 172 s (lint 2, typecheck 13, test 153, build 4),
  branch 171 s (1, 9, 158, 4). The kit's own gate runs the same tests, so the time is unchanged.
  An earlier run at load 17–19 timed out one test (`agent-run-settled` "the loop guard", 693 ms
  alone, 5 s at that load); it passes alone and in every later run.
- These are green: `kit:ledger --check`, `kit:ledger --registries`, `kit:boundaries`,
  `kit:thin-pages`, `plugin-api-doc --check`, `release-check --unreleased --base kit/1.0-phase-b`
  (with the porting note), `pnpm plugin check example-feature`, and `gitleaks git --no-banner`
  (no leaks; the moved CLI fixtures keep their former paths in `.gitleaks.toml` beside the new).
- The renamed scratch copy (as `kit.yml` makes it, its own test database dropped by name after):
  the full gate green, 103 s (test 87 s). With the packages' tests taken out of the copy (what a
  copy that collects no sealed package's tests runs, S5's tiers), the tests under `apps/` take
  **25 s** (cli 1 file, evals 2, api 29 files 6 s, the other projects 108 files 15 s, driver
  under neon 3 s), against the design's 21 s.
- The examples-removed copy (`pnpm examples remove --all --apply`, its migration generated):
  the full gate green, 97 s. Its first run found six cases in kit-tools' tests that read the
  vendored reference plugin; they are kit-only now (`reference-plugin-manifest.test.ts`), or take
  an inline manifest.
- The renamed copy's first gate found the reference plugin's two freshness tests, which judge
  the kit's ledger; they are kit-only.
- CI plugins in a scratch clone, as `kit.yml` installs them (analytics-v3.18.0,
  web-knowledge-v3.18.0, each `plugin add --apply` then `db:generate`): the full gate green,
  their 24 test files included (api 204 files, the rest 463).
- Feature removal on renamed copies, the tests under `apps/` only (package tests removed):

| Copy | Failing files (tests) | Beyond the allowed four |
|---|---|---|
| without chat | `route-conformance` (16), `example-sales/prompt-visibility` (2) | none |
| without knowledge (and the examples that need it) | `route-conformance` (46), `rls-coverage` (1), `driver.test.ts` (2 under postgres, 1 under neon) | `roles-conformance` (1), `roles-conformance-matrices` (4), `config/tool-egress` (2), `agent-run-workflow` (3) |
| without both | `route-conformance` (62), `rls-coverage` (1), `driver.test.ts` (2, 1) | the same 4 |

The four beyond the list (decisions for the owner below) are B1's knowledge failures that the
design expected to leave with the packages (§2.4 "everything else in the B1 lists"), but each is
about the app and stays in it: `roles-conformance` runs the roles suite over this app's matrix
and `-matrices` over the matrices an app may compose, and the suite seeds a document whether or
not knowledge is composed; `config/tool-egress` pins `get_document` as a sample tool;
`agent-run-workflow` belongs to `example-agent-summarize-text`, whose `index: true` option ingests
through knowledge, though its recipe does not need `feature-knowledge`. Each needs the fix
route-conformance needs (run only what the composed units declare), or a recipe edge.

The first run in two copies failed in the test database's setup (a migration re-applied):
the scratch copies had been made twice at the same path, and the database per checkout kept the
first copy's migration. Dropped by name and re-run; not a defect of the move.

**Not verified.**

- A copy that collects no sealed package's tests (S5): simulated here by deleting
  `packages/*/tests` in a scratch copy; `testDirs` still lists every package.
- `planChanged` (`gate --changed`) still selects a package's tests by path for packages with no
  test script of their own; not narrowed.
- The plugin's own test comments still name two kit tests at their former paths
  (`example-feature/tests/api/routes/{notes,sso-required}.test.ts`): editing them changes the
  plugin's recorded scaffold hashes, so they wait for its next export.
- Four mentions of a test that did not exist before this slice either (stale since
  earlier): `testing-plugins.md` (`tests/api/example-feature.test.ts`), `rf-how-do-i`
  (`knowledge-entity-type`), `rf-plugin/reference.md` (`identity`), and `units.mjs`
  (`tests/kit-only/units.test.ts`).

**For S5.** `testDirs` lists every package; a copy's tiers decide which it collects, and the
tsconfig includes follow. The web project's include is one glob over `packages/kit-*/tests`.

## As built: app tests follow the composed units

Slice S5's composition half, on `kit/b2-compose` from `kit/1.0-phase-b` at `315eb62c`. A copy
that removes chat, knowledge or both now passes every test under `apps/` with 0 failures. The
gate tiers (which package tests a copy collects) are not part of it.

**The principle.** An app test asserts over what the app composes, read from the composed units,
never over a hard-coded list of what the kit ships. A pin of the kit's own makeup is a kit-only
test. Written down in `packages/kit-testkit/README.md` and `.claude/rules/kit/testing.md`; the
database rule says how `rls-coverage` reads the platform-read tables.

**The helper.** One mechanism, the unit list the app already hands the test kit
(`provideTestApp`, `kit.units`); no second registry, no reading `kit.ts` as text.

- `@rocketflare/kit-testkit/fixtures/composition` (public): `composedUnits()` and
  `composes(unitId)`. Both load the app, so they work while a file is collected (vitest's
  `describe` takes an async factory). An id that is neither a kit unit's nor composed throws, so a
  misspelt id cannot turn a suite off.
- `conformance(contract, title, body, { unit })`: a suite names its unit once, where it is
  defined, and runs only when the app composes it. In its place an app without the unit sees one
  skipped test, `not run: the app does not compose kit:chat` (an empty `describe` fails its file).
  `whenComposed(unit, body)` gates one case. The driver-conformance guard allows that one skip,
  inside the marker's `notComposed`, and nowhere else, with a test of its own.
- Every route suite names its unit: chat `route:chat`; knowledge `route:documents`,
  `route:knowledge`; agents `route:agents`, `budgets`, `domain-grants`, `evals`, `feedback`,
  `traces`; ai `route:ai`; mcp `route:mcp`; the other 15 `kit:core`.
- `CoreUnit.platformReadTables` (public, kit-core): the tables every organisation may read. The
  knowledge unit declares `documents` and `chunks`.
- `@rocketflare/kit-testkit/fixtures/bindings` (public): the Worker bindings' fakes, re-exported
  from the Cloudflare package's kit-internal module, which `integration` now re-exports through it.

**Each file.**

| File | What it pinned | Now |
| --- | --- | --- |
| `tests/api/route-conformance.test.ts` | every route suite, the `answer` seed a chat message, `restrictTo` a document | calls every suite; each gates itself. `answer` rates an agent run when chat is absent; `restrictTo` answers `false` when knowledge is absent, and the groups suite's P7 then deletes without `force` |
| `tests/api/rls-coverage.test.ts` | the platform-read tables as `['chunks','documents']` | the live policies equal the composed units' `platformReadTables` |
| `tests/api/roles-conformance.test.ts`, `-matrices.test.ts` (the roles suite) | a document seeded and probed for D1 | the suite seeds and probes documents only with `kit:knowledge` |
| `tests/driver/driver.test.ts` (the database suite) | hybrid retrieval over `chunks` | the case is `whenComposed(kit:knowledge)` |
| `tests/config/tool-egress.test.ts` | `search_knowledge` and `get_document` by name | the report's tools equal the tools the composed units offer, in-process and through tsx |
| `tests/example-sales/api/prompt-visibility.test.ts` | the `chat` prompt as "a core prompt" | the first `core` prompt in the list |
| `tests/api/agent-run-workflow.test.ts` | (failed without knowledge) | unchanged: `example-agent-summarize-text` now requires `feature-knowledge` (it ingests its summary behind an approval, the ingester rule), so removing knowledge removes the example and its test |
| `apps/web/scripts/seed.ts`, `kit-tools/src/seed/seed.ts` | `--demo` wrote conversations and documents | `runSeed` takes `composedUnits`; conversations, documents, their activity and usage rows only when composed; usage rows only for the example agents still there |

**Kit-only pins added** (`tests/kit-only/app-tests-composition.test.ts`, 3 tests): the kit
composes every kit unit, so every suite runs in the kit exactly as before; every route suite
names a kit unit, chat's are exactly `route:chat` and knowledge's exactly `route:documents` and
`route:knowledge`; the platform-read declarations are exactly the knowledge unit's `chunks` and
`documents`. The tool names and the kit prompts were already pinned kit-only
(`tool-egress.test.ts` and `ai-units-removal.test.ts` there).

**The planted violations**, each in the full kit, then reverted:

| Plant | Caught by |
| --- | --- |
| a platform-read policy on `groups`, created in the test database | `rls-coverage`: 2 failures (the policy set, the platform-read set) |
| `chunks` dropped from the knowledge unit's declaration | `rls-coverage` and the kit-only pin, 1 each |
| `describeChatRoutes(host)` deleted | `kit:boundaries`: "conformance('route:chat') is never run" (and lint: the unused import) |
| the chat suite labelled `kit:knowledge` | the kit-only pin |
| the chat suite labelled `kit:chatt` | the route conformance file fails to collect, naming the id |
| `egress` dropped from `get_document` | `tool-egress`: 3 failures, naming the tool |
| `rulesToSql` answering "every row" for `Document` | the roles suite's D1: 5 failures (`member update Document`) |
| `apps/web/src/app.ts` importing `kit-core/db/internal/rls` | `test-imports` |
| a baseline line for an import no file has | `test-imports`: "fixed: delete these lines" |

**App files importing kit-internal modules.** Measured at `315eb62c`: 166 imports in 46 files
under `apps/`, none in app source. The 24 files that imported the bindings' fakes now use
`fixtures/bindings`, which brings it to 148 in 41. `test-imports` now holds every file under `apps/` (source too) to no
kit-internal import beyond `tests/kit-only/fixtures/app-internal-imports-baseline.json`: 148
imports in 41 files, all tests, which may only shrink (a fixed line must be deleted; the size is
capped at 148). The rest need a public fixture each or a move to their package; left for the
owner.

**Test counts in the kit** (per file, before at `315eb62c`, after at the final commit; 0 failures
both): `kit-only/app-tests-composition` new, 3; `kit-only/test-imports` 3 → 4;
`config/driver-conformance` 4 → 5. Every other file has the same count, `route-conformance`, the
roles suites, `rls-coverage`, `tool-egress` and the driver suite included. Web api 2,232; the
other web projects 6,747 → 6,752; driver under neon 20; cli 283; evals 50.

**Acceptance (§2.4).** Four copies under `~/work/`, renamed `my-app`, each with its own test
database (dropped by name after), recipes applied with `pnpm examples remove … --apply` and
`pnpm db:generate`. Knowledge took `example-agent-summarize-text example-agent-triage-research
example-sales example-agent-research-topic example-hr feature-knowledge`; both added
`feature-chat`. In each: lint, typecheck and build 0; the tests under `apps/` with
`packages/*/tests` moved aside; `pnpm db:migrate` and `pnpm seed --demo` on a scratch database of
the test server; then `pnpm test` with the package tests back.

| Copy | Tests under `apps/` (api · ui · config · driver · cli · evals), failures | `seed --demo` (documents · conversations · runs · usage rows) | `pnpm test` with package tests: failing files |
| --- | --- | --- | --- |
| renamed only | 581 · 561 · 639 · 20 · 1 · 12, **0** | 5 · 2 · 21 · 16 | 0 |
| chat removed | 567 · 545 · 638 · 20 · 1 · 12, **0** | 5 · none · 21 · 6 | 28, all under `packages/` (kit-ai 19, kit-agents 4, kit-core 3, kit-platform-cloudflare 1, kit-tools 1) |
| knowledge removed | 480 · 484 · 628 · 19 (+1 not composed) · 1 · 9, **0** | none · 2 · 0 · 10 | 62, all under `packages/` (kit-ai 39, kit-core 13, kit-mcp 6, kit-platform-cloudflare 2, kit-agents 1, kit-tools 1) |
| both removed | 466 · 468 · 627 · 19 (+1) · 1 · 9, **0** | none · none · 0 · 0 | 78, all under `packages/` (kit-ai 50, kit-core 14, kit-mcp 6, kit-agents 5, kit-platform-cloudflare 2, kit-tools 1) |

Runs are 0 without knowledge because both recorded demo runs belong to example agents the
knowledge recipe removes. The final round ran on the commit that adds this entry; the one before
it found the seed failing with both removed (an insert of no usage rows), fixed in `4696f2d4`.

Before this slice (`315eb62c`): chat removed failed `route-conformance` (16) and
`prompt-visibility` (2); both removed failed 74 tests in 7 app files (`route-conformance` 62, the roles suites 5, `agent-run-workflow` 3, `tool-egress` 2, `rls-coverage` 1, the driver suite 1).

The package tests fail in a copy without the unit they test, as expected until a copy's gate
collects only the packages it composes (the tiers): every failure is under `packages/`, none
under `apps/`.

**Not verified.**

- The gate tiers: a copy still collects every package's tests, so a copy's own `pnpm test` fails
  on the package tests of a unit it removed (the table's last column).
- The CI plugins (analytics 3.18.0, web-knowledge 3.18.0, installed as `kit.yml` does): typecheck
  and the host's conformance files pass with them; their own tests fail 9 (analytics
  `scheduled-facts`, an import-time unit-list cycle; web-knowledge's routes file, only in the
  shared registry) identically at `315eb62c`, so not from this slice.
- Three CLI tests that spawn `tsx` timed out at 5 s once under heavy machine load in one copy;
  alone they take 0.3 s, and the final round passed them.
- The 148 baselined imports.
- Plugin repositories: the public one uses none of the changed test kit names (it imports
  `@testkit/integration` and `@testkit/unit` only, `createTestEnv` through `integration`, which
  still exports it); the private one likewise, by count.

## As built: the 0.x upgrader cut to its refuser

Slice S2, on `kit/b2-cut` from `kit/1.0-phase-b` at `6ea57cbf`. The 2,286-line 0.x upgrader is
gone; `scripts/upgrade.mjs` is a 30-line refuser over one self-contained library.

**The refuser.** `scripts/lib/replant.mjs` (+ `replant.d.mts`) imports only `node:` modules and
names no kit token, because a 0.x copy translates every extracted `scripts/lib/` file through its
rename map and this file is on no copy's exclusion list. It finds the provenance file by shape
(a root `.<name>.json` with a `kit` block and an `app` key), reads only `--to` from the forwarded
flags and accepts every other flag. Whatever the flags it exits 1 and writes nothing:
- a 0.x copy: 0.52.3's own refusal text, word for word, plus "the 0.x line's fixes meanwhile:
  `pnpm kit:upgrade --to <newest 0.x> --apply`" when the mirror has a newer 0.x tag;
- a copy on 1.0 or later: "the 0.x upgrader is retired";
- the kit itself (`app: null`): nothing to upgrade.

`REPLANT_RELEASE` and `REPLANT_GUIDE` are duplicated in kit-tools' upgrade library (the update
check and the release cutter read them there); `upgrade-replant.test.ts` holds them equal.

**Who reaches it.** 0.52.3 refuses a tag target, or a branch whose manifest says 1.0 or later,
itself, before any hand-over. A 0.44.0–0.52.2 copy hands every run to it, and so does 0.52.3 for
an unstamped branch (a manifest still below 1.0). `--continue`, `--decide`, `--adopt`, `--help`
and an unknown flag are handled by the copy's own upgrader before any hand-over (the last exits 2
with its usage), so the refuser never sees them from a real copy; it is tested with them anyway.

**Deviation from §5.7: the refuser ships to copies.** `scripts/upgrade.mjs` and `replant.*` are
not `kitOnly`. Making them kitOnly strips `kit:upgrade` from every copy's `package.json` (the
rename's `stripKitOnlyWiring`) and turns every shipped mention of `kit:upgrade` into a kit-only
mention. So until S8 a copy made from 1.0 has `pnpm kit:upgrade` running the refuser, which says
the 0.x upgrader is retired. **S8 retargets `kit:upgrade` to the new upgrader and then makes
`scripts/upgrade.mjs` and `scripts/lib/replant.*` kitOnly** (the kit keeps them at that path for
0.x hand-overs). `kit-manifest.test.ts` pins today's state: a copy receives from `scripts/` only
those three files.

**Deleted.**
- `scripts/lib/`: all 38 duplicates of kit-tools modules. A scan of real imports found each used
  only by the old upgrader, its tests or `upgrade-replant`; every maintainer script already
  imported kit-tools' copy. 38 → 0. `scripts/` now holds 61 tracked files, 3 shipped (was 99, 41
  shipped: the 38, `upgrade.mjs`, `test-homes.{mjs,json}`, which are now kitOnly).
- `scripts/upgrade-drift.{mjs,d.mts}` (the 0.44.1 hop helper; it lives on the 0.x line) and its
  test.
- `packages/kit-tools/src/upgrade/egress-decision.{mjs,d.mts}` (private, imported by nothing
  else; `kit-layout.mjs` and the tree regenerated).
- Ten of the eleven test files Q11 named. The `kit:upgrade` describe of
  `plugin-path-containment.test.ts` (4 cases), which ran the old upgrader.
- `UPGRADER_0X` in `scripts/lib/test-homes.mjs`.

**Kept, deviating from Q11.** Two test files covered live code, not the upgrader:
- `upgrade-notes.test.ts` → `tests/kit-only/release-notes.test.ts` (195 tests): the release-note
  chain guard, which is release discipline.
- 41 cases of `upgrade-lib.test.ts` → `packages/kit-tools/tests/config/upgrade-lib.test.ts`
  (ships): globs, `isKitManifest`, the rename's kit-only stripping (`stripKitOnlyWiring`,
  `stripKitOnlyHooks`), `isVendored`, the default-plugin readers, `isDeployable` (release-check),
  `splitDiff` / `translateBlock` (`plugin upgrade`), `parseNote`, `mirror().isAncestor`,
  `stopBefore` (the update check), `notePath`.

**`upgrade-replant.test.ts`** (6 → 35 tests) runs the real released upgraders, extracted from
tags 0.52.2 and 0.52.3 with `git archive`, against a fixture kit whose 1.0.0 carries this
checkout's refuser: a 0.52.2 copy for `--to 1.0.0` with each flag set (none, `--apply`,
`--dry-run`, `--apply --apply-deletes --3way`, `--force`, `--json`, `--include-kit-tooling
--from 0.52.2`), exit 1, the guide, a clean tree, no `.upgrade/work`; the refuser carried
byte-equal through the copy's name map; a 0.52.3 copy refusing itself per flag set; 0.52.3
handing an unstamped branch over; the refuser run directly as a hand-over for every flag plus
`--continue`, `--decide`, `--adopt`, `--help` and an unknown one; the retired and the kit
messages; agreement with kit-tools; the import rule and no kit slug in `replant.mjs`.

**What S8 must re-cover** (§5.6). Gone with no 1.x counterpart yet: release-path containment
(`.git/config`, a climbing path, a symlink, an ordinary add — the four deleted cases); the report
shape; the git fixture builders (a kit at two tags and a renamed copy — `upgrade-replant`'s
`git archive` builder is the nearest). Kept: the note parser and the guidance-split tests (in
kit-tools). Gone by design: merge, continue, repairs, egress decision, field report, drift,
domains, note paths. kit-tools' `upgrade-lib.mjs` still exports the 0.x upgrader's pure
functions with no caller and no test now (`classifyPath`, `absentSurfaces`, `retiredManual`,
`localEditFor`, `dropAppliedRemovals`, `kitSiteRepairs`, `matchingRelease`, `upgraderLeftBehind`,
`manifestDefaults`, `withOwnLook`, `noteReportLines`, `upgraderHandoff` and kin): S8 reuses or
deletes them.

**References swept.** `.rocketflare.json` (kitOnly; `$retiredSurfaces` prose), `CONTRIBUTING.md`,
`docs/CONCEPTS.md` §13/§19 (the refuser, the 0.x upgrader named as the 0.x line's),
`docs/upgrades/README.md`, the `release-1-0-replant` fragment (its "within 1.x it upgrades as
before" was no longer true), `/rf-upgrade` (a 1.x copy has no upgrader yet), `.claude/rules/kit/tools.md`
and `testing.md`, `plugin-ci.yml`'s comment, kit-tools' README and upgrade-lib headers,
`release-check.mjs`'s message, `kit-only-mentions` (one allowance: `testing.md`'s "kit repository
only" mention of `test-homes.json`). Outside the slice, smallest edits: `rename-lib.mjs`'s
`EXCLUDED` lost four `scripts/lib/{rename,upgrade}-lib` entries for files that no longer exist
(the rename belongs to `kit/b2-verify`).

**Proof.** Scratch copies under `/tmp` cloned at tags 0.52.3 and 0.52.2, renamed
`my-app` (`node scripts/rename.mjs my-app --domain example.com --force --skip-install`), committed,
`kit.repo` pointed at a clone of this branch with `1.0.0` tagged on `68fd4c95` and an untagged
branch `next`. Every run exited 1 with nothing changed outside the git-ignored `.upgrade/` and no
`.upgrade/work`:

```
[0.52.3] $ pnpm kit:upgrade --to 1.0.0            (and the same with --apply)
✔ 1/6 kit       mirror .upgrade/kit.git ready (/private/tmp/rf-b2cut-proof/kit)
error: 1.0.0 is reached by replanting, not by `kit:upgrade`. This copy is on 0.52.3, and no
kit release from 1.0.0 on is ported into a 0.x copy.

Replant: `/rf-replant` (not shipped yet; until it is, read §18 "Replant: how an existing copy crosses" in the kit's docs/plans/hybrid-kit-1-0.md).

[0.52.3] $ pnpm kit:upgrade --to next --apply
  upgrader    next's, not this copy's (.upgrade/tool/ref/scripts/upgrade.mjs) — it knows every fix up to next
error: next is reached by replanting, … (as above)

[0.52.2] $ pnpm kit:upgrade --to 1.0.0            (and the same with --apply)
  upgrader    1.0.0's, not this copy's (.upgrade/tool/1.0.0/scripts/upgrade.mjs) — it knows every fix up to 1.0.0
error: 1.0.0 is reached by replanting, … This copy is on 0.52.2, …

The 0.x line's fixes meanwhile: `pnpm kit:upgrade --to 0.52.3 --apply`.
```

`--to 1.0.0 --apply --force --3way --bogus-flag` on 0.52.2 exits 2 with its own usage, before
any hand-over. The scratch tree was deleted.

**Numbers.** The files touched, run in a clone of `6ea57cbf` and then on this branch back to
back (`vitest --reporter=json`, file end minus start; machine load 20–30 from other gates, so
times run high against the design's 121 s):

| | Tests | Summed file time |
| --- | --- | --- |
| The 11 files Q11 named | 349 | 142.8 s |
| …of which kept (`upgrade-notes` → `release-notes`, 41 of `upgrade-lib`) | 236 | 0.6 s after |
| `upgrade-drift` | 11 | 4.0 s |
| `plugin-path-containment` | 31 → 27 | 59.4 → 27.7 s |
| `upgrade-replant` | 6 → 35 | 18.3 → 17.4 s |
| `kit-manifest` | 15 → 17 | 0.5 → 0.5 s |
| All touched files | 424 → 327 (−97) | 225.4 → 46.7 s (−179 s) |

The full gate on `68fd4c95`: green, 9,240 tests (web 2,232 + 6,655, driver 20, CLI 283, evals
50), test step 223 s, gate 244 s wall, at load 17–23. The base's gate count, 9,337, is derived
(this count plus the 97 above), not a second full run: the two would not have shared a load. A
first gate run at load 31 failed 11 api tests on the 5 s timeout, in files this slice does not
touch; alone they pass in 0.3–1.1 s.

**Not verified.**
- A copy made from 1.0 by `install.sh` (the published installer clones `main`, which this
  branch does not reach): the refuser's retired message is tested in a fixture only.
- 0.44.0–0.52.1 copies: only 0.52.2 and 0.52.3 are run; the older hand-over is the same code
  path (`upgraderHandoff`), not exercised here.
- The 0.x maintenance line (cut from 0.52.2 before 1.0 reaches `main`) still needs the deleted
  upgrader; nothing here touches the tags.

---

## As built: the copy's gate tiers

Slice S5's second half, on `kit/b2-tiers` from `kit/1.0-phase-b` at `6ea57cbf`. A copy collects,
typechecks and lints a kit package's tests only once it patches or ejects that package; the kit
repository runs every package's tests as before.

**The answer, once.** `packages/kit-tools/src/gate/test-tiers.mjs`, public
(`@rocketflare/kit-tools/gate/test-tiers`, in `TOOLS_ENTRIES` and `LAYOUT['kit-tools'].added`):

- `testTiers(root)`: in the kit repository (`app` null) every `packages/kit-*`; in an app, the
  packages whose `ownership` record has mode `patch` or `eject`. A `copy-out` record (a file key)
  does not count. A missing `ownership` key is no ownership; a missing manifest reads as an app
  that owns nothing.
- `ownershipProblems` validates the record's shape (keys a package id or a file in one, the
  package exists, `mode` one of the three, copy-out only on a file and with `to`, patch and eject
  only on a whole package, `kind` fix or change, string fields). A malformed record throws with
  every problem named: a run never guesses which tests to collect.
- The override is an environment variable, `TEST_SEALED_PACKAGES=<id>[,<id>…]|all`, because
  every collector is a vitest config in a child process; an unknown id throws. It changes one run
  only, never a file in git.
- `tiersLine` is the one line `pnpm test` (every form: full, `<suite> [file…]`, `--changed`),
  `pnpm gate` (after its timings, when the test step ran) and `pnpm gate --list` print.
  `--list --json` gains `packageTests: { collected, notCollected, override, line }` (optional in
  `gateListSchema`, so schema 1 still parses).

**Where it is asked.** `testDirs` (kit-testkit `setup/isolation`, so the web projects and the
isolation contract) through `kitPackageIds`; `apps/cli/vitest.config.ts` and
`apps/evals/vitest.unit.config.ts` through `packageTestDirs(root, 'cli'|'evals')` (apps/cli gains
the kit-tools devDependency). Nothing an app's or a plugin's test needs lives in a package's
`tests/`: no file under `apps/` or a plugin imports one (`test-imports` holds it); the `@testkit`
alias and the setup files point into `packages/kit-testkit/src`.

**Static JSON: a written form, checked.** tsc and Biome read static files, and `include` cannot be
merged across `extends`, so a generated tsconfig or per-tier projects would mean either a file a
person does not read or the whole app typechecked twice (package host tests import the app). The
simplest form that stays readable: the files say exactly what they check, and one test keeps them
honest.

- `TYPECHECK_PROGRAMS`: `apps/web/tsconfig.json` (kinds api, ui, config), `apps/cli` (cli),
  `apps/evals` (evals). In the kit, one `../../packages/kit-*/tests/<kind>/**/*` glob per kind
  (the cli and evals entries were rewritten to that form: the same files); in an app, one entry
  per owned package and kind it has, none by default.
- Biome: in an app, `files.includes` ends with `!packages/<id>` for every sealed package, so a
  copy lints no sealed package; an owned one leaves the list. None in the kit.
- `writtenFormEdits` rewrites only the entries it owns (package-test includes, `!packages/kit-…`
  skips), printed as Biome prints an array. `apps/web/tests/config/test-tiers.test.ts` (app,
  ships) fails when they disagree with the record, naming
  `node packages/kit-tools/bin/test-tiers.mjs --write` (a new command: prints the answer, exits 1
  on drift, `--write` rewrites). The rename writes the app's form when a copy is born: one block
  in `bin/rename.mjs` (the verify slice owns that file).
- Unit tests: `packages/kit-tools/tests/config/test-tiers.test.ts` (12, fixture checkouts,
  including Biome run over a fixture with the app's form: the sealed package skipped, the ejected
  one linted).

**`gate --changed` and the tree readers.** The missed tests read the tree through a library, not
their own `fs` import. The rule (`fsHelpers(root)`, moved from `bin/test.mjs` to
`src/gate/gate-changed-git.mjs`, fixture-tested): as before, the test kit's modules and the
helpers beside the tests that import `fs` or `child_process`; now also every tooling module —
kit-tools' `src/` and `bin/`, the root `scripts/` — that reads files itself or through another
tooling module by relative import (the test kit stays one level deep: its harness migrates from
the migration files, and following that would select every database test). 116 helper names
today. It adds 22 test files to every `--changed` run in the kit (among them the kit-only
`example-recipes`, `kit-host-pairs`, `kit-wide-params`, `ledger-hash`, `release-root`,
`tool-egress`, `ai-units-removal`; `health`, `dev-accounts`, `tool-governance`; the plugin-check
and provision tests): 285 tests, **10.1 s** run alone (`pnpm test api config ui kit-only <the 22>`,
load 5). Every kit-only test on every change was rejected: the kit-only suite alone takes 161 s.

**The gate file.** `GATE_STEPS` is untouched (the verify slice adds a step there). Hunks:
`gate-lib.mjs` gains an import of `test-tiers.mjs` above `GATE_LIST_SCHEMA_VERSION` and a
`tiers` parameter to `gateList`; `bin/gate.mjs` gains the import, a `packageTests()` helper and the
`--list` block's extra line, and one line after the timings.

**Proofs.** Renamed scratch copies under `/private/tmp`, made as `kit.yml` makes them (rename,
`pnpm install`, `plugin-api-doc`, `lint:fix`, version 1.2.3, committed; removals with
`pnpm examples remove … --apply` and `pnpm db:generate`), gated one at a time with `pnpm gate`
while other agents gated (load 15–25). Each copy's test database was dropped by name after.

| Copy | Gate | Test step | Files · tests (cli · evals · api · rest · neon) | Result |
| --- | --- | --- | --- | --- |
| renamed, before (`6ea57cbf`) | 190 s | 172 s | 17·283 · 8·48 · 190·2,232 · 355·5,217 · 3·20 | green on the second run; the first timed out `agent-run-settled` "the loop guard" at load 25 (the case S3 recorded) |
| renamed, after | **75 s** | **57 s** | 1·1 · 2·12 · 29·264 · 109·1,544 · 3·20 | green |
| chat removed | 90 s | 71 s | 1·1 · 2·12 · 28·263 · 107·1,515 · 3·20 | **0 failures** |
| knowledge removed (and the examples needing it) | 74 s | 44 s | 1·1 · 2·9 · 19·207 · 95·1,413 · 3·20 | **0 failures** |
| both removed | 61 s | 42 s | 1·1 · 2·9 · 18·206 · 93·1,384 · 3·20 | **0 failures** |

Against §2.3's "after" column (test ≈ 21 s, gate ≈ 36 s, measured idle in the kit): 57 s and 75 s
at load ~20, against 172 s and 190 s for the same copy before, back to back. The web typecheck of
the renamed copy reads 3,484 files instead of 3,942 (`tsc --noEmit --extendedDiagnostics`,
2.3 s against 3.4 s).

On the both-removed copy, with a hand-written record and `test-tiers.mjs --write`:

- `kit-mcp` patched: its tsconfig entries (`tests/api`, `tests/config`) and Biome's list follow;
  lint and typecheck green; its 11 files run (`pnpm test api ui config driver`: 122 files,
  1,731 tests). 6 files, 19 tests fail, every one in `packages/kit-mcp/tests/api`, every one on a
  knowledge tool or the documents route the copy removed (`search_knowledge`,
  `list_documents`, `/api/ai/documents/ingest`).
- `kit-ai` patched: lint, typecheck and build green; 189 files, 2,541 tests run; **50 files, 235
  tests fail, all in `packages/kit-ai/tests/api`** (chat, documents, knowledge, retrieval, the
  prompts and models of the chat surface); kit-ai's config tests and every app test pass. That is
  the accepted 1.0 limit (Q6); a `requires` skip is dropped (owner, 2026-12-05).

The kit repository runs the same tests (`/tmp/b2t/json-run.sh`: each `pnpm test` step with a JSON
reporter, the base in a clone at `6ea57cbf`, after in this worktree; per-file counts diffed):
cli 17 files · 283 tests, evals 8 · 50, api 190 · 2,232, the rest 454 → 456 files and
6,752 → 6,769 tests, neon 3 · 20. The only differences are this slice's tests:
`kit-tools/tests/config/test-tiers` (new, 12), `apps/web/tests/config/test-tiers` (new, 2),
`gate-changed` 28 → 30, `gate` 22 → 23. (The base run had 3 timeouts in the api project at load
30; the counts are unaffected.)

**The kit's own gate** on the final tree passed with `TEST_LATENCY_FACTOR=2` (lint 1 s, typecheck
17 s, test 370 s, build 5 s; load 20–27 from other agents' gates). Three runs without the factor at
the same load each timed out a different one to six api tests at 5 s (`roles-surfaces`,
`owner-of-record-pins`, `ai-routes-guards`, an invitations case, …), none touched by this slice;
`roles-surfaces` "owner" takes 2.2 s alone at load 20. The JSON run above (no factor) passed every
test. Also green: `kit:ledger --check` and `--registries`, `kit:boundaries`, `kit:thin-pages`,
`plugin-api-doc --check`, `release-check --unreleased --base kit/1.0-phase-a`,
`pnpm plugin check example-feature`, `gitleaks git`.

**Not verified.**

- The kit gate green without a raised latency factor, on an idle machine.
- `kit:own` (S6) writes the record and must call `writtenFormEdits` after; this slice only reads
  the record. An owned package's files were never linted in the copy, and the rename translated
  them, so the first `pnpm lint` after owning one asks for `pnpm lint:fix` (4 files for kit-mcp,
  33 for kit-ai). Once the rename skips packages (the verify slice) that goes away; S6 should run
  Biome over the package it unseals.
- `TEST_SEALED_PACKAGES` was tested by fixtures and by `--list`, not by a full gate over a copy.
- The plugin CI job (analytics, web-knowledge) was not re-run; plugins' tests are collected by
  `testDirs` as before.
- The package sources' own typecheck (`pnpm -r typecheck` over `packages/kit-*`) still runs in a
  copy (12 small programs); §2.3 counted it only for owned packages. Left as it is: it is the check
  that the copy's resolved dependencies still compile the packages. The owner may decide otherwise.
- `scripts/lib/test-homes.json` was not regenerated for the two new test files (it is the move's
  record).

---

## As built: the release manifest, the lock and `kit:verify` (S4)

Built on `kit/b2-verify`. The formats are frozen in 1.0.0 (Part 6); what follows is what they are.
Hashes are cut to 12 digits below; the files hold all 64.

**The release manifest, `packages/kit-tools/release.json`.** Generated by `pnpm kit:manifest`
(`scripts/kit-manifest.mjs`, kit-only; `--check` exits 1 when stale), written again by
`pnpm kit:release` after it stamps the version, and checked by a step of `kit.yml`'s Kit checks
job. The guard treats it as generated (`release-manifest`, regenerate with `pnpm kit:upgrade` in a
copy). Trimmed, from this branch:

```jsonc
{
  "$purpose": "The sealed packages as this kit release shipped them: read by `pnpm kit:verify`, replaced whole by an upgrade. Generated: never edit it.",
  "format": 1,
  "hash": "sha256",
  "kit": { "name": "rocketflare", "version": "0.52.3" },
  "packages": {
    "kit-mcp": {
      "name": "@rocketflare/kit-mcp",
      "version": "0.52.3",
      "digest": "873ed6a58f9c…",
      "dependencies": { "@modelcontextprotocol/server": "2.4.0", "drizzle-orm": "0.45.4", "hono": "4.13.16", … },
      "files": {
        "CLAUDE.md": "1e2727aa678c…",
        "README.md": "e3fed970a37f…",
        …
      }
    },
    …
  }
}
```

- **Which files count:** every file git lists under `packages/kit-*/` (tracked, or untracked and
  not ignored; a file deleted from disk but still in the index is not listed), tests, READMEs and
  `CLAUDE.md` included. Without git (no `.git`, or git failing) a walk lists the same files, less
  `node_modules`, `dist`, `.wrangler`, `coverage`, `.turbo`, `.DS_Store` and `*.tsbuildinfo`.
  `release.json` leaves itself out. Generation and verification use the same listing. A package
  is a folder matching `kit-[a-z0-9]+(-[a-z0-9]+)*`.
- **The hash rule:** sha256 of the bytes as git stores them, all 64 hex digits; a symbolic link
  hashes its target text. Sixteen digits would have been enough against accidents, but the format
  is frozen, a future `--online` check compares against a tag, and anyone can check a file with
  `shasum -a 256`. The cost is size: 171 KB for 1,504 files (the 16-digit prototype was 52 KB).
- **The digest:** sha256 of the package's `<hash>  <path>\n` listing in byte order, which is
  `git ls-files | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256` run inside the package
  (a test runs exactly that).
- **Dependencies:** each package's importer in `pnpm-lock.yaml`, dependencies and
  devDependencies, the resolved version without its peer suffix; `link:`, `file:` and workspace
  entries are left out. Read by a line scanner, not a YAML parser.
- **Committed and checked**, not written only at release. Churn, measured: 54 of the non-merge
  commits since the packages were cut touched `packages/kit-*`, so the manifest changes in about a
  third of kit commits. The kit's gate runs `kit:verify` against it too, so a stale manifest fails
  the gate with the names of the files that moved; the fix is `pnpm kit:manifest` (CONTRIBUTING.md,
  "The release manifest"). The 12 package versions are the kit's root version, stamped by
  `kit:release`; they are not bumped separately.

**The lock, `.rocketflare.lock.json`.** Written by the rename after its install (or by
`rename.mjs --lock` after `--skip-install`, as `kit.yml`'s renamed jobs do); `kit:verify --save`
rewrites its package half; `kit:own` and the upgrader will use the same module
(`packages/kit-tools/src/upgrade/release-manifest.mjs`: `bornLock`, `buildLock`, `readLock`,
`formatLock`, `shippedPackages`, `hashScaffold`). The kit repository has none. Trimmed, from the
renamed scratch copy:

```jsonc
{
  "$purpose": "This app as it was born or last upgraded: the release manifest it verifies against, its packages as shipped or patched, its scaffold files as born. Written by the rename, `kit:own` and `kit:upgrade`: never edit it.",
  "format": 1,
  "hash": "sha256",
  "kit": { "version": "0.52.3" },
  "manifest": "63b3d10af157…",
  "packages": {
    "kit-agents": { "shipped": "1f5c48317221…" },
    "kit-ai":     { "shipped": "3c0050319c43…" },
    …  // a patched package also has "patched": "<digest>"
  },
  "scaffold": {
    ".claude/rules/kit/api.md": "f5d335c51b73…",
    "apps/web/src/app.ts": "33af26262d75…",
    …  // 778 files in the scratch copy, 89 KB in all
  }
}
```

- `manifest` is the sha256 of `release.json`'s bytes; `kit:verify` checks it, so a manifest edited
  to match an edited file is caught.
- **The scaffold rule:** every file git lists outside `packages/kit-*`, less `.rocketflare.json`,
  the lock, `pnpm-lock.yaml`, `apps/web/migrations/` and `patches/`. That includes docs, tests and
  the examples (778 files in a renamed copy, not the design's 362): the upgrader decides what to
  merge; the lock only records what was born.
- Both formats: `format: 1`, keys sorted, unknown keys kept on rewrite, a newer format refused.
- gitleaks reads a path-keyed hash list as generic API keys (90 hits in `release.json`, 38 in a
  copy's lock): both paths are on `.gitleaks.toml`'s allowlist, which copies receive.

**`kit:verify`** (`packages/kit-tools/bin/verify.mjs`, `src/upgrade/verify-lib.mjs`,
`src/upgrade/unified-diff.mjs`). `--json`, `--save`, `--walk`, `--root`. Exit 0 clean, 1
differences, 2 cannot verify (no manifest, an unreadable or newer manifest or lock, CRLF).

- Check 1 reports `changed`, `missing`, `extra`, a removed package folder and an unknown
  `packages/kit-*` folder. A CRLF-only difference is told apart (an LF-normalised hash) and exits 2
  with the `core.autocrlf` advice.
- Check 2 applies `patches/<id>.patch` in reverse to the tree, strictly (no fuzz), and requires
  the result to hash as shipped; equivalent to applying it forward, and needs no shipped bytes.
  The patch must stay inside its package and rename nothing.
- Check 3 skips an ejected package. `ownership` is read, absent or not; a record of a mode it
  does not know is a note, and the package is checked as sealed.
- Check 4 compares each sealed package's resolved versions with the release's, except names in
  `.rocketflare.json` `overrides` (a key per name, provisional: S8 owns its shape) or in
  `pnpm-workspace.yaml` `overrides`.
- The report names each file, its package and the ways out, as exact commands: undo
  (`git checkout`, and `git clean -f -d` for new files), `pnpm kit:own <id>/src/… copy-out` for up
  to five changed modules, `pnpm kit:own <id> patch --reason "…"` then `--save`, and
  `pnpm kit:own <id> eject --reason "…"`. In the kit repository it points at CONTRIBUTING.md
  instead, so no kit-only command is named in a shipped file.
- **Git is not required:** with no `.git`, or git failing, it walks.
- **The gate:** a first step, `verify` (`pnpm kit:verify`, no database), one entry at the head of
  `GATE_STEPS` in `packages/kit-tools/src/gate/gate-lib.mjs`. **For the kit/b2-tiers merge:**
  that entry is the whole edit; `--list --json` gains a step (not a schema change). The design
  had `bin/test.mjs` run it first (§2.2); it is a gate step instead, so `pnpm test` alone does
  not run it. The kit's gate runs it too, against the committed manifest.

**The rename skips the sealed packages** (`SEALED_PACKAGE_PATH`, checked first in `isExcluded`).
Before, it rewrote 979 of the 1,493 package files, nearly all for the scope. Now a copy holds the
release's bytes under the kit's names, which made these names fixed in every app (`KIT.fixed`,
`KIT.fixedPatterns`): the scope `@rocketflare/kit-*`; **`@rocketflare/shared`**, because every
sealed package depends on it and 87 package test files import it; the RLS role
`rocketflare_app` (the app's migrations and `.env.test` name it with kit-core); the security
sandbox's image, compose project and `~/.rocketflare/security-runs`; and
`.rocketflare.lock.json` (preserved like `.rocketflare.json`). Package code that named the app
was fixed instead: bootstrap's CLI env prefix comes from `.rocketflare.json`, provision's default
`DATABASE_URL` from `.dev.vars(.example)`, the `pnpm --filter` hints name paths, and seven host
tests (keys, CLI login, email, MCP settings, queue dispatch, the CLI's names and entry) read the
app's slug and name from config instead of the kit's.

**Proofs, on a renamed scratch copy** (`/private/tmp/rf-b2v-copy`, the branch's tree renamed
`my-app`, 2,385 files):

- (a) the first `pnpm kit:verify` is green: `kit:verify: clean, every sealed package is release
  0.52.3 (1,504 files in 12 sealed packages, listed by git, 171 ms).` Five more runs: 157, 116,
  114, 107, 99 ms, at a load average of 17–20 (other agents running); the in-process hashing is
  about 65 ms and the git listing about 33 ms. A walk is about 90 ms.
- (b) `API_KEY_HANDLE_CHARS = 8` → `9` in `kit-core/src/crypto/internal/hash.ts`: exit 1, naming
  `changed packages/kit-core/src/crypto/internal/hash.ts` and the four ways out.
- (c) a new `packages/kit-ui/src/mine.ts`: exit 1, `extra packages/kit-ui/src/mine.ts`.
- (d) the copy's `pnpm gate`: verify, lint and typecheck pass; the test step failed 11 tests in
  three heavy files (`roles-surfaces`, `owner-of-record-pins`, `ai-routes-guards`), every one a
  5 s timeout. The same three files time out the same way in the kit worktree at the same load
  (load average about 19); they pass alone in the copy at a lower load. Everything else passed:
  2,219 web tests, the CLI's 283, the eval kit's 47.

**Not verified.**

- A copy's gate green end to end under normal load (above). The CI `renamed` job runs it.
- `kit:own` and the upgrader, which will write the lock's `patched` digests and read the scaffold
  half: the API exists and is tested on fixtures only.
- A Windows checkout: CRLF is detected and refused, not handled.
- A 0.x copy: it has no lock and its packages hold its own names; the replant must give it both.

**Unsure about the frozen formats.**

- The scaffold half: whether the upgrader wants docs, tests and the examples in it, and whether
  `apps/web/migrations/` should be excluded (a migration is app-owned once generated).
- `dependencies` includes devDependencies (`vitest`, `typescript`); a copy that bumps its test
  runner without an override fails check 4.
- `overrides` in `.rocketflare.json` is read as a key per package name; its value is not read.
- The `manifest` hash in the lock ties a copy to the exact bytes of `release.json`, so a
  regenerated manifest with the same file hashes (a reworded `$purpose`) fails the check, and
  `--save` refuses to record a failing tree: only the writer of a new manifest (the upgrader) may
  rewrite the lock. Hashing the parsed packages instead would be looser; it is a format choice.

## As built: `kit:own`, the guard's sealed tier and `ownership` (S6)

Built on `kit/b2-own`, from `kit/1.0-phase-b` at `a582f10c`.

**What was built.**

- **`pnpm kit:own`** (`packages/kit-tools/bin/own.mjs` over `src/upgrade/own-lib.mjs`, 1,270
  lines): `<package>/<file> copy-out [--to]`, `<package> patch --reason --kind` then `patch
  --save`, `<package>|--all eject --reason`, `<piece> release [--discard]`, and no arguments to
  list the records. Every mode is a plan until `--apply` (the `pnpm plugin` / `pnpm examples`
  convention; the guard's and verify's texts name the command without `--apply` and add one line
  saying to add it), `--json` prints the plan (`format: 1`), a second run is `unchanged`, the kit
  repository is refused. Exit 0 planned/applied/unchanged, 1 refused, 2 usage. An applied plan
  writes files, `.rocketflare.json`, the lock's package half (`setLockPackages`, never the
  manifest hash), the test tiers (patch and eject), runs Biome's formatter over what it wrote
  (and over an ejected package), then runs `kit:verify` and prints its verdict.
- **The record** (`src/upgrade/ownership.mjs`, the one schema, reader and writer; `kit:verify`,
  the test tiers, the guard and `kit:own` all read it; malformed → verify exits 2, the guard's
  Stop names the problem, `kit:own` refuses).
- **The guard**: tier `sealed` renamed `generated`; a new `sealed` tier from
  `SEALED_PACKAGE_GLOBS` (`packages/kit-*/**`, `packages/plugin-*/**`, built from
  `PACKAGE_KINDS`, so each package's CLAUDE.md and README.md are sealed too); the Part 4 refusal
  with seam advice looked up per path (`SEAM_ADVICE`: the advice of the removed middleware,
  tenancy, permissions, observability, UI-styles and queue rules re-keyed to the package folders,
  plus a default for every package file); silent for a package recorded as patch or eject and
  for the app's copy-out file (a copy-out leaves the package sealed). The steer rules
  `middleware`, `tenancy-seam`, `permissions`, `observability`, `ui-primitives`,
  `queue-dispatch` and `kit-packages` are gone (their files are in packages); `auth` narrowed to
  `auth-routes`; `plugin-seam` gained `db/schema/kit.ts`. Steer pauses once and needs no record.
  Stop holds once for sealed files changed (modified, new, deleted) in a package the app does not
  own, for a malformed record or a thin reason, and for a leftover `localEdits`. Off in the kit
  repository unless `ROCKETFLARE_GUARD=1`.
- **`kit:verify`**: dependencies split in `release.json` into `dependencies` (runtime, optional
  and peer: what the app runs the package on) and `devDependencies`; a sealed package is checked
  on the first only, a patched one on both unless its patch changes its `package.json` (then a
  note). `overrides` is `{ name: { version, reason, since? } }` and the version must match what
  the lockfile resolves (kind `override`). A package opened for a patch with no patch file is
  compared as sealed: clean with a note, and an edit is "not saved yet" with `--save`, undo and
  release as the ways out (never the sealed text). `'patch-missing'` is gone.
- **`unified-diff.mjs`** gained the writer: `createFilePatch` (Myers edit script, 3 lines of
  context, git headers incl. `new file mode`, `deleted file mode`, `\ No newline at end of file`),
  `formatPatch`, `isBinary` (git's rule: a NUL in the first 8,000 bytes).
- **`localEdits` → `ownership`**: converted on the first `kit:own` run (any mode; the plan shows
  it). Readers moved: the guard, `.rocketflare.json` (`$ownership`/`ownership: {}`,
  `$overrides`/`overrides: {}`, `$guard` reworded), `KIT.md` "Changing the core" (the root
  `CLAUDE.md` imports it), CONCEPTS §13 (seal, For an app, the guard, gaps), the kit-tools
  README, ADAPTING (3 places), KIT-API, ROLES, `rf-how-do-i`, `rf-upgrade` (its 0.x
  annotation kept, marked 0.x). The dead 0.x readers `localEditFor` and `manifestDefaults` left
  `upgrade-lib.mjs`. The rename never read `localEdits`. Count: 0 `localEdits` entries in the kit
  manifest (`[]`); 46 lines still say `localEdits` outside `docs/plans` and `docs/upgrades`, all in the
  converter, the guard's Stop check, their tests, the layout note and the rf-upgrade skill's 0.x
  wording (`grep -rn localEdits
  --exclude-dir=node_modules --exclude-dir=upgrades --exclude-dir=plans .`).

**The record, as frozen.**

```jsonc
"ownership": {
  "<package>":        { "mode": "patch", "kind": "fix"|"change", "reason": "≥20 chars, why", "since": "<kit version>" },
  "<package>":        { "mode": "eject", "reason": "…", "since": "…" },
  "<package>/<file>": { "mode": "copy-out", "to": "<app path>", "since": "…", "reason"?: "…" }
},
"overrides": { "<dependency>": { "version": "x.y.z", "reason": "…", "since"?: "…" } }
```

Field order as written: `mode, kind, reason, since, to`; unknown fields kept. Real examples from
the proofs below (scratch copy, kit 0.52.3):

```json
"kit-mcp": {"mode":"patch","kind":"fix","reason":"Fixes the listing order the MCP client shows after a reconnect","since":"0.52.3"}
"kit-mcp": {"mode":"eject","reason":"The MCP server is reshaped for this app's own client registry","since":"0.52.3"}
"kit-core/src/http/middleware/cors.ts": {"mode":"copy-out","since":"0.52.3","to":"apps/web/src/own/kit-core/http/middleware/cors.ts"}
```

Lock after `--save`: `"kit-mcp": {"shipped":"b510564a559c…","patched":"20cca20f87fd…"}`; after
release, `{"shipped":"b510564a559c…"}`.

**Decisions taken here** (the owner may overrule):

- **Default copy-out home**: `<home>/own/<package>/<file less src/>`, home `apps/web/src` (server
  and shared), `apps/web/src/ui` (kit-ui), `apps/cli/src` (kit-cli), `apps/evals` (kit-evals),
  `apps/web/tests` (kit-testkit), `apps/web/scripts` (kit-tools). `--to` overrides.
- **Identity rule** for copy-out, a source scan rather than a list: a class, a top-level `let`, a
  top-level `new Map/Set/WeakMap/WeakSet`, `declare module`/`declare global`. Private (not in
  `exports`) and kit-internal modules are refused, and so is a module importing one. Refusal
  names patch. Importers in another workspace than the copy are refused.
- **A patch record with no patch file** (the converted state, and the state between `patch` and
  `--save`) is legal: checked as sealed. So a converted 0.x `localEdits` entry is green until the
  edit is re-made, and B4's replant must re-apply the edit and `--save`.
- **Shipped bytes, offline**, in order: the file on disk when its hash matches; the saved patch
  reversed; the git index, then `HEAD` and history (each also with the patch reversed); the
  upgrade mirror `.upgrade/<version>/`. None → refused with the recovery line.
- **Binary**: `--save` refuses a binary change (a patch holds text only; eject instead).
- **Lock stranding**: `kit:own` never writes the manifest hash. The only way to change
  `release.json` in a copy is a release (or a hand edit the guard refuses as generated). Ejected
  kit-tools turns a manifest-hash mismatch into a note that `--save` records. Otherwise the
  advice is to restore `release.json` from git. So no `kit:own` command can strand an app.
- **Eject of a patched package** deletes the patch file and clears `patched`; eject of kit-tools
  is allowed with a note that `kit:upgrade` will refuse.

**Numbers.**

- Guard per call (`/tmp/rf-b2own-guardtime.sh <root> <rel> 20`, mean of 20 PreToolUse calls,
  load ≈ 5.6): before 37.5 ms; after 37.7 and 37.0 ms. Bare `node -e ''` ≈ 26 ms. No change.
- `kit:own` on the scratch copy: a plan 0.3–0.6 s; `--all eject --apply` 0.64 s wall
  (`/usr/bin/time -p pnpm -s kit:own --all eject --reason "…" --apply`), most of it the verify.
- Tests added: `own.test.ts` 17, `ownership.test.ts` 11, `unified-diff.test.ts` +13 (10 cases
  round-tripped through `git apply` too, 500 random edits), `verify.test.ts` +6,
  `kit-guard-lib.test.ts` rewritten (27), `kit-guard-hook.test.ts` (10, real `Edit` payloads).
  `pnpm test config packages/kit-tools/tests/config`: 65 files, 1,153 tests.
- The kit's `pnpm gate`: green, 265 s (`verify 0s · lint 1s · typecheck 12s · test 246s · build 6s`).

**Proofs**, on `/private/tmp/rf-b2own-copy` (this branch cloned and renamed `my-app` as kit.yml's
`renamed` job does, 2,358 files): see the S6 report for the full output.

- (a) `listing.ts` tampered: `pnpm kit:verify` exit 1 naming the file and the four ways out; the
  guard fed Claude Code's `Edit` payload refused twice with the Part 4 text.
- (b) `kit:own kit-mcp patch --kind fix --reason … --apply` → the hook allows the edit → verify
  exit 1 "not saved yet" → `patch --save --apply` writes a 1-file patch, verify clean, a second
  `--save` is "nothing to do" → the copy's gate: verify, lint, typecheck green, kit-mcp's tests
  collected (11 files, 132 tests pass), ONE failure, see below → `release --apply` restores the
  bytes, deletes the patch, verify clean.
- (c) copy-out of `kit-ui/src/components/agents/RunStatusBadge.tsx` (3 importers rewritten) and
  `kit-core/src/http/middleware/cors.ts` (2): verify, lint, typecheck green; the importers'
  tests pass (health 24, agents UI 53); the guard is silent on the copy; `errors.ts` refused
  (a class); each `release --apply` drops the record, the copy stays.
- (d) `eject kit-mcp`: guard silent, verify "ejected, the app's own (not checked)", kit-mcp's tests
  collected; `release` on the edited tree refused with the diff; untouched, re-sealed.
- (e) `--all eject --apply` (0.64 s): verify, lint and typecheck green; every package's tests
  collected. The copy's `pnpm gate`, 81 s: 5,365 web tests, the CLI's 283 and the eval kit's 47
  pass; 4 fail. Two were this slice's and are fixed on the branch: `units-lib` flagged the
  copy-out home `apps/web/src/own` (left by proof (c)) as a stray root (`own` joins
  `KIT_ROOT_NAMES`), and `verify.test.ts` "over this checkout" demanded 1,000 checked files with
  everything ejected (it now expects the files of the packages not ejected); both re-run green in
  the copy. Two are not this slice's: the `plugins.test.ts` one below, and kit-core's
  `env-schema.test.ts` expecting `APP_NAME` to default to `Rocketflare` where the renamed app's is
  `My App` (a sealed package's test that names the kit's brand cannot pass in an app that ejects
  it).

**Found, not fixed (another slice's file):** in a renamed copy,
`apps/web/tests/config/plugins.test.ts` "is the same plugin, reached only through its entries"
fails: the rename rewrites the test's `@rocketflare/plugin-orders` to `@my-app/plugin-orders`,
but `deepImportIssue` lives in the sealed, unrenamed `kit-testkit`
(`src/fixtures/plugins.ts`) and still matches `@rocketflare/`. Independent of `kit:own`; the CI
`renamed` job should show it too.

**Not verified.**

- The upgrader's half: an upgrade over a patch (re-apply on the new release), over an eject
  (report the kit's diff) and over a copy-out (report the module's change). The plan texts promise
  these; S8 must deliver them or the texts must change.
- `release` finding shipped bytes from the `.upgrade/<version>/` mirror (no mirror exists yet).
- A copy-out whose module imports a sibling that the destination workspace does not depend on in
  a real app (refused by the fixture test only).
- Windows paths and CRLF in a patch.

**For later slices.**

- **S8 (the upgrader)** reads `ownership` through `readOwnership`, writes it through
  `withOwnership`/`writeKitManifestFile`, applies a patch with `unified-diff.mjs`, and must write
  the lock's manifest hash itself (`kit:own` never does). A patch that fails to re-apply on a new
  release needs a state; there is none yet.
- **B4 (the replant)** calls `convertLocalEdits(localEdits, { since, packageOf, existing })`
  with `packageOf` mapping a 0.x path to the package it moved into, then re-makes each edit and
  runs `kit:own <package> patch --save --apply`.
- A plugin package (`packages/plugin-*`) is sealed by the guard already; `kit:own` and verify know
  only `kit-*` packages until the plugin engines move.

---

## As built: the app's kit-internal imports, and `@testkit` narrowed

Built on `kit/b2-imports`, from `kit/1.0-phase-b` at `a582f10c`.

**The baseline, 148 imports in 41 files, is now 17 in 7.** Each import was fixed one of four ways.

- **The test moved, or split, to the package it tests.** The app kept the half about its own
  files. Fourteen package tests are new or moved:
  - `schema-supplements` moved to kit-core.
  - Split to kit-core: the dispatch contexts' bindings, the runtime names (expectations now
    derived from the slug), the units' import order, and a plugin's login methods.
  - Split to kit-ai: tool egress and tool governance. Plugin check's governance findings went to
    kit-tools.
  - Split to kit-tools: the toml rules for a plugin's resources, over fixture plugins.
  - Split to kit-ui: the run pages' field helpers.
  - Split to kit-agents: a hand-built agent directory, the version-bump rule, and replay's pure
    half.
  - `scripts/lib/test-homes.json` records each as a `split` row. `LEFT` is now empty.
- **A public test-kit fixture.**
  - `fixtures/agent-runs` (new): `startRun`, `continueRun`, `answerRun`, `parkOnAsk`, `readRun`,
    `recordingVersionProblem`.
  - `fixtures/ai`: `scriptChatClient`, `scriptDecisions`, `AiError`, `seedChatTrace`, and the
    decision types.
  - `fixtures/auth`: `createTestInvitation`, `setTestFeature`.
  - `fixtures/knowledge-facts`: `searchOrganisation`, `useKnowledgeEntityTypes`.
  - `fixtures/plugins`: `installedPlugins`, `installedPluginVersions`, `installedPluginTomlIssues`.
  - `fixtures/ui`: `sessionPermissions`, `resetKitUiState`, `fakeRealtimeSocket`.
  - `fixtures/bindings` and `unit`: every binding fake by name, and the Workflow step fake.
- **A public widening.** There are two:
  - `actorRef` / `ActorRef` from `@rocketflare/kit-core/permissions/roles`.
  - `toolProblems` / `ToolProblem` in `@rocketflare/kit-tools/dev/tool-egress`, which is what
    the app's egress and governance checks now call.
- **An unneeded import removed.** Examples: `KIT_NAME` and `APP_ROLE` were moved to their
  package tests. `agent-runs.test` now asserts the schema itself, not the kit-ui conversion.

**The 17 that remain** are named in
`apps/web/tests/kit-only/fixtures/app-internal-imports-baseline.json`, each file with its reason.
The cap is 17 imports in 7 files, and it may only fall.

- `guidance-split`: the guard's rules. That is the guard slice's call.
- `kit-manifest` (5): the rename, upgrader, recipe and test-plan internals over this checkout's
  manifest.
- `units` (5): the unit source scanner.
- `contrast` and `kit-tokens` (3): the design contrast check and `KIT_TOKENS`.
- `theme-names`: `THEMES`.
- `agent-replay` (2): the example's own test, so it cannot move. It needs the replay engine and
  `decideWithShapes`.

Each is released by one public entry. Whether to add it is the owner's decision.

**`@testkit` resolves only the test kit's public entries:** `integration`, `unit`,
`conformance(/…)`, `fixtures/…` and `setup/…`.

- This is set in four places: the app's tsconfig paths, its vitest alias (one anchored pattern),
  and plugin check's `DECLARED_ENTRIES` / `DECLARED_PACKAGE_ENTRIES` (`TESTKIT_PUBLIC_ENTRIES`).
- `testkit-alias.test.ts` pins both halves, and shows that `@testkit/internal/…` resolves to
  nothing.
- Measured before narrowing:
  - The public plugins repository imports only `@testkit/integration` (59) and `@testkit/unit`
    (29).
  - The private one imports only those two as well (73).
  - Neither uses a relative path into the test kit. No published plugin breaks.

**The test kit's kit-internal edges.** It imports
`kit-platform-cloudflare/testing/internal/{bindings,cloudflare-workers}` and `internal/invocation`.
These were already kit-internal entries of that package. It also reads the engine internals its
public fixtures wrap. Its README now lists both.

**Nine modules became private.** These are kit-core's `event-deliver`, `otlp-fetch`,
`tenant-purge` and `unit-hooks`, kit-agents' `keys`, kit-ui's `inputSummary` and `expiry`,
kit-tools' `patch-toml`, and kit-evals' `dataset`.

- The boundary rule drops a kit-internal entry that no other package reaches. Once their tests
  moved home, nothing outside reached these nine.
- Each left its `internal/` folder, and the layout writes the exports.
- `cf-provision.sh` and `SETUP.md` name `patch-toml`'s new path.
- `units:hooks` now lists kit-testkit as a caller.

**Per-file test counts**, from the JSON reporters, before and after:

- Totals went from 9,311 tests in 668 files to 9,315 in 680. Every moved test is accounted for.
- The four new tests are:
  - every tool the composed units offer is read (kit-ai egress);
  - the inventory pins `core` first and `refuse` (kit-ai governance);
  - the kit's module list now includes `@/kit` (kit-core import order);
  - the dispatch-bindings type test.
- The one red file in the after run was `package-readmes`: kit-evals' README still named
  `internal/`. It was fixed in `f58dff15`.

**Proofs.**

- On this branch, `pnpm gate` is green, and so are each of the following:
  - `kit:ledger --check`
  - `--registries`
  - `kit:boundaries`
  - `kit:thin-pages`
  - the plugin-api doc check
  - `release-check --unreleased --base kit/1.0-phase-a`, which asked for no porting note
  - `plugin check example-feature`, plus the example plugin's own tests: 54 api, 13 config and
    8 ui
  - gitleaks
- A renamed scratch copy under `/tmp`, made as `kit.yml` makes one (`my-app`), failed one test.
  That failure was already in the base, not caused by this slice:
  - In `tests/config/plugins.test.ts`, `deepImportIssue('…', '@my-app/plugin-orders/api/routes')`
    returns null.
  - The rename rewrites the test's scope, but the sealed `source-roots.mjs` keeps
    `PACKAGE_SCOPE = '@rocketflare/'`.
  - Restoring the base `surface.mjs` in the copy did not change the result.
  - With that literal put back in the scratch copy only, its gate was green.
  - It stayed green after `pnpm examples remove` of feature-chat and feature-knowledge, with the
    five examples that need them (the command refuses less), and `db:generate`: 0 failures.
- The copy's test database (`my_app_test_fa7d0759`) was dropped by name, and the copy deleted.

**For the owner.**

- The two public widenings above.
- Whether to give the seven survivors their public entries: a unit-check and a contrast-check
  entry in kit-tools, `THEMES`, a replay helper in the test kit, and the manifest checks.
- The renamed copy's plugin-scope bug in `source-roots.mjs`, which this slice did not fix.

---

## As built: the exit proof (S9)

Built on `kit/b2-exit`, from `kit/1.0-phase-b` at `19ef361e`. Proof 3 and 4 of §3.4 (Q8 b): an
app leaves the kit with one command and its gate stays green.

**The proof.** A renamed scratch copy, made as `kit.yml`'s `renamed` job makes one (clone, `pnpm
install --frozen-lockfile`, `rename.mjs my-app --domain example.com --force --skip-install`,
`pnpm install --no-frozen-lockfile`, `plugin-api-doc.mjs`, `pnpm lint:fix`, `rename.mjs --lock`,
version 1.2.3, committed), then `pnpm kit:own --all eject --reason "…" --apply` (0.56 s wall,
`time`), committed, then `pnpm gate` (`/usr/bin/time -p`), one gate at a time, load 5 to 16 from
other agents:

| Run | Gate | Steps | Tests (cli · evals · api · rest · neon) | Result |
| --- | --- | --- | --- | --- |
| at `19ef361e` (before this slice) | 91 s | verify 0 · lint 0 · typecheck 10 · test 80 | 283 · 47 · 2,230 · 5,368 of 5,369 · not run | **1 failure**: kit-core `env-schema.test.ts` expects `APP_NAME` "Rocketflare" |
| at the final commit | **94 s** | verify 0 · lint 0 · typecheck 9 · test 80 · build 4 | 283 · 47 · 2,230 · 5,375 · 20 | **green** |

Every package's tests are collected (`· package tests: kit-agents (ejected), … kit-ui (ejected)
collected, over this app`), the typecheck includes them all (proof 4), and `pnpm lint` is green
right after the eject with no `lint:fix` (Biome reads the twelve unsealed packages: 1,916 files).
The earlier S6 run's other failures (`plugins.test.ts`, `units-lib`, `verify.test.ts` over the
checkout) were already fixed; none came back.

**Fixed, by class.**

- *A package test that asserts the kit's name*: `packages/kit-core/tests/config/env-schema.test.ts`
  now expects `APP_NAME` to default to `BRAND.name` (`@/brand`, the app's own file), which is
  "Rocketflare" in the kit.
- *A package test that pins the kit's makeup*: the guard's `kit-routes` list was pinned to
  `apps/web/src/api/routes` in `kit-guard-hook.test.ts`; in an app that directory is the app's (a
  removed feature takes its route, an added route joins), so the pin moved to
  `apps/web/tests/kit-only/guard-kit-routes.test.ts` and the rule's comment no longer names it.
  Found only by the removal run below; the plain exit passed it.
- *Noise, not a failure*: `unified-diff.test.ts` read files back with `cat`, printing 20
  `No such file` lines into every gate (kit and copy); it reads them with `readFileSync` now.
- *Tools with their own package ejected*: none misbehaved. `kit:verify` exits 0 and listed the
  twelve as "ejected, the app's own (not checked)" under a headline that said "clean, every sealed
  package is release 0.52.3 (0 files in 0 sealed packages)"; it now says "every kit package is
  ejected, so nothing is sealed and nothing is checked: this app has left the kit" and lists the
  twelve together. The test tiers' written form covers all twelve (`apps/web`, `apps/cli`,
  `apps/evals` tsconfigs; Biome's skip list emptied).

**Leaving the kit, as a product behaviour.** One predicate, `leftTheKit(manifest, packages)` in
`packages/kit-tools/src/upgrade/ownership.mjs`: an app (`app != null`) whose `ownership` records
every `packages/kit-*` folder in the tree as `eject`. Patched or one still sealed is not left.
Nothing is switched by hand:

- **The guard**: `guardSettings(manifest, env, packages)` gains `left`. The sealed tier is already
  silent for an ejected package; `left` also stops the steer pause (it exists to keep scaffold
  close to the kit for upgrades, and there are none). The generated tier stays on: the lockfile,
  the worker types, the plugin barrels and `docs/plugin-api.md` are still written by the app's own
  commands, and a hand edit is still undone by the next run. SessionStart says so in one line.
  `ROCKETFLARE_GUARD=0` / `guard.enabled: false` still turn everything off. *Decision taken here*:
  "the guard's core half off" is read as "steering off, generated refusals kept"; the owner may
  want the generated tier off too, which is one line in `preToolDecision`.
- **The update check**: `skipReason` skips with "every kit package is ejected: the app has left
  the kit". Ejecting kit-tools alone does not silence it: such an app can still `release` kit-tools
  and upgrade, and `kit:upgrade` refuses clearly meanwhile.
- **`kit:own`** prints `LEFT_THE_KIT_LINE` when the eject that leaves every package ejected is
  applied (`--all` or the last one). `release` on any package brings steering and the check back.
- Checked on the scratch copy through the real hooks: SessionStart prints the line, a PreToolUse
  `Edit` on `apps/web/src/api/index.ts` is allowed, `update-check.mjs` prints nothing with
  `ROCKETFLARE_UPDATE_CHECK=1` set.

**CI.** `kit.yml` job `exit`, "Gate on a renamed copy, every package ejected", beside `renamed`
and `examples-removed`: the same rename, then `pnpm kit:own --all eject … --apply`, a check that
`kit:verify` says the app has left the kit, commit, `pnpm gate`. Pinned by
`tests/kit-only/kit-workflow.test.ts`. Not yet run on GitHub. Its cost, by comparison: on the
latest `kit/1.0-phase-b` run the `renamed` job took 90 s (a copy gates few package tests) and the
`plugins` job, which gates the full suite, 4 min 32 s after `kit-checks`' 56 s. The exit job runs
the full suite too, so expect 4 to 5 minutes, in parallel with the others: it should not lengthen a
push's wall time (the `plugins` job stays the long pole) but adds about 5 runner minutes per push.
If that is too much, the place to move it is `push: main` only, or a path filter on
`packages/**` and the test kit; built on every push for now.

**The removal run (Q6 accepted limit).** The same copy after `pnpm examples remove feature-chat
--apply` (committed) and `pnpm examples remove example-agent-summarize-text
example-agent-triage-research example-sales example-agent-research-topic example-hr
feature-knowledge --apply` (`feature-knowledge` alone is refused: three examples need it), `pnpm
db:generate`, committed, then `--all eject`. Verify, lint and typecheck green; cli 283 and evals 44
pass. The gate stops at the first failing test step, so each suite was run alone (`pnpm test api`,
`ui`, `config`, `driver`):

| Suite | Files failed / run | Tests failed / run |
| --- | --- | --- |
| api (api, api-isolated, api-fixtures) | 75 / 236 | 306 / 3,353 (612 skipped: units not composed) |
| ui | 0 / 92 | 0 / 937 |
| config | 2 / 195 | 3 / 3,083 |
| driver | 0 / 3 | 0 / 20 |

**309 failing tests in 77 files, every one under `packages/`**: kit-ai 50 files (235 tests),
kit-core 14 (41), kit-mcp 6 (19), kit-agents 5 (11), kit-platform-cloudflare 2 (3). Each was read
and each fails on the removed units: inserts into `conversations`/`documents` (tables dropped),
404s on `/api/chat`, `/api/agui/run` and `/api/ai/documents*`, the `chat` prompts and
`chat.compact` job gone, MCP and plugin tool lists without `search_knowledge`/`list_documents`,
and two config tests reading `api/routes/chat.ts` and `ai-documents.ts`, which the removal deleted.
The same file counts per package as S5's both-removed row, less kit-tools' one (the `kit-routes`
pin, now kit-only). No app test fails. A `requires` skip (dropped) would turn these into skips.

**Partial exits** (same copy recipe, one package ejected, gate on the final commit):

| Ejected | Gate | Tests (cli · evals · api · rest · neon) | Result |
| --- | --- | --- | --- |
| kit-ui | 43 s | 1 · 12 · 263 · 2,025 · 20 | green; `kit:verify` clean, 1,274 files in 11 sealed packages, kit-ui "ejected (not checked)" |
| kit-tools | 64 s | 1 · 12 · 269 · 2,705 · 20 | green; `kit:verify` clean, 1,277 files in 11 packages |

With kit-tools ejected, `pnpm kit:upgrade` and `pnpm kit:upgrade --to 1.1.0` exit 1 and write
nothing, but for the 0.x reason: on this branch `kit:upgrade` is still the 0.x refuser
(`scripts/upgrade.mjs`), which refuses every 0.52.3-stamped copy before reading `ownership`. The
1.x upgrader (`kit/b2-upgrader`) must refuse first, before any fetch, with one line naming the
cause, e.g. "kit-tools is ejected: this app owns its upgrader, so `kit:upgrade` does not run;
`pnpm kit:own kit-tools release` re-seals it if it still equals the release", and in an app that
has left the kit, "every kit package is ejected: this app has left the kit and takes no release".
`leftTheKit` is the predicate to call for the second.

**Not seen.** None of the three slow api files (`roles-surfaces`, `owner-of-record-pins`,
`ai-routes-guards`) timed out in any run here, so they were not measured.

**Not verified.**

- The `exit` job on a GitHub runner (built and pinned, not run; its time above is an estimate).
- The guard and update check after `release` of one package in a left app (unit-tested only).
- Removing chat alone, or knowledge alone, with everything ejected (S5's table predicts subsets of
  the both-removed failures).
- A real `kit:upgrade` refusal for an ejected kit-tools (the 1.x upgrader is another slice's).

**For later slices.** S8 calls `leftTheKit(readKitManifestFile(root), kitPackages(root))` and
`packageMode(manifest, 'kit-tools') === 'eject'` before planning. S10's CONCEPTS pass should keep
the §13 "Ejecting every package" paragraph and the guard paragraph's last sentence.

---

## As built: `kit:upgrade`, the upgrader after 1.0 (S8)

Built on `kit/b2-upgrader`, from `kit/1.0-phase-b` at `19ef361e`.

**What was built.**

- **`pnpm kit:upgrade [--to X.Y.Z] [--apply] [--no-gate] [--no-fetch]`** is now
  `node packages/kit-tools/bin/upgrade.mjs` (88 lines). It is thin over four modules in
  `src/upgrade/`: `release-tree.mjs` (307 lines: the mirror, listing and extracting a tag, and
  checking a tree against its own `release.json`), `upgrade-plan.mjs` (1,276: every decision),
  `upgrade-run.mjs` (574: preconditions, the hand-over, the writes, the commands) and
  `upgrade-report.mjs` (271). It runs as a plan by default and writes only with `--apply`.
  Exit codes: 0 planned, applied or already there; 1 refused or failed; 2 usage.
- **Preconditions, in order.** Each one refuses with its reason and writes nothing to the app:
  1. `app` is set and the version is at least 1.0.0.
  2. The lock is present.
  3. The tree is clean (`--untracked-files=all`).
  4. `.upgrade/` is ignored.
  5. `ownership` is readable.
  6. kit-tools is not ejected.
  7. `verifyTree` is clean.
  8. `kit.repo` is set.
  9. The target is valid and not older than the current release (if it is the same, the
     upgrader prints `Already on …`).
- **Fetch and check.**
  - The mirror is fetched with `ensureMirror`. The base is `kit.commit` when the mirror has it,
    else the tag.
  - Both trees are listed with `git ls-tree`. Each path goes through `repoPathProblem`, so
    submodules and unknown modes are refused before any extraction.
  - Both trees are written under `.upgrade/<v>/tree/`, and each is checked against its own
    `release.json` (`verifyReleaseTree`).
  - The base's `release.json` must hash to the lock's `manifest`.
- **The hand-over.** The copy's upgrader runs
  `node .upgrade/<B>/tree/packages/kit-tools/bin/upgrade.mjs <argv> --no-fetch` with
  `KIT_UPGRADE_ROOT=<root>`.
  - When the app patches kit-tools, the target's kit-tools is copied to
    `.upgrade/<B>/handover/packages/kit-tools` and the app's patch is applied to that copy. A
    patch that does not apply refuses the upgrade.
  - A handed-over run refuses a target that is not its own `release.json` version.
  - The closure is `node:` modules and relative imports only. A test runs the bin from a copy
    with no `node_modules`.
- **The plan.** Every byte is decided before the first write.
  - **Sealed packages:** replaced by the target's files.
  - **Patched packages:** the patch is re-applied with `applyFilePatchMoved`: exact lines, the
    nearest offset (the earlier one on a tie), never fuzz. It is then re-saved with
    `createFilePatch`, in the patch's own part order. One part that fails refuses the whole
    upgrade (`patch-does-not-apply`), naming the hunks, with three ways out.
  - **Ejected packages:** left alone; the kit's diff goes under `diffs/eject/`.
  - **Copy-outs:** the original's diff goes under `diffs/copy-out/`.
  - **A package removed by the release** while the app owns a piece of it: refused.
  - `release.json` is written explicitly, because it is not in its own file list.
- **Scaffold files.** A file counts as *untouched* when the lock hash equals
  `scaffoldHash(rel, normalised(app))`. Normalising reads the tier entries `asApp` and strips
  the app's recorded override lines from `pnpm-workspace.yaml`. A file counts as *the kit's*
  only when, in addition, `render(base)` gives the normalised app bytes. In that case it is
  replaced with `render(target)`. The render pipeline:
  1. `applyReplacements` (not for excluded or binary files);
  2. `stripKitOnlyWiring` on the package.json files;
  3. the app's root version;
  4. `stripKitOnlyHooks`;
  5. the tiers' written form;
  6. the app's Biome, in batch, over a stage folder.

  Every other file is left alone, with the kit's diff:
  - changed by the app;
  - the app's own since birth (including the unit lists and `guidance.app`);
  - deleted by the app.

  A new file is added unless the app already has one there, or it belongs to an example: one
  the app removed, or one new in the release. A file the release deletes is deleted only when it
  is untouched. A render that equals the app's bytes is not rewritten (a root `package.json`
  whose only change is the kit's version). There is no three-way merge.
- **`.rocketflare.json`.** Only `kit`, `history` (`{from, to, at, versions}`) and the
  release-owned keys are updated. App keys are never taken from the release, and
  `retiredSurfaces` is kit-only.
- **Writes, then commands.**
  - Before writing, the tree is checked again for cleanliness. Each write first removes the
    file or link already there, so a write never follows a symlink.
  - `state.json` records `writing`, then `commands`, then `done` or `failed`. Each command is
    marked `running` and then `done` or `failed`.
  - The commands, through an injectable runner, stopping at the first failure:
    1. `pnpm install --no-frozen-lockfile`
    2. `plugin-api-doc`
    3. `unit-doors`
    4. `pnpm types`
    5. `pnpm --filter ./apps/web exec drizzle-kit generate --name kit-<v-dashed>`
    6. `verify.mjs --save`
    7. `test-tiers.mjs --write`
    8. `pnpm gate` (`--no-gate` drops it)
  - Nothing is committed.
- **Lock rule changes** (the lock's format stays 1):
  - the scaffold half leaves out `GENERATED_FILES` and `CHANGELOG.md`;
  - `scaffoldHash` reads the root `package.json` `version` as `0.0.0`, so an app numbering its own
    releases is not a change.
- **Retarget.**
  - `scripts/upgrade.mjs` and `scripts/lib/replant.{mjs,d.mts}` are kitOnly. The kit keeps them,
    so a 0.52.x upgrader still finds the refuser at the tag (`upgrade-replant.test.ts`
    stays green).
  - About 30 dead 0.x exports and helpers left `internal/upgrade-lib.mjs` (−413 lines):
    `matchingRelease`, `kitSiteRepairs`, `withOwnLook`, `arrivingExamples`, `upgraderHandoff`
    and others. `APP_OWNED_PATHS` is reused.
- **own-lib's three promises are delivered:**
  - a patch is re-applied (and refuses when it does not apply);
  - an ejected package is left alone with the kit's diff;
  - a copy-out reports the module's change with the diff.

  `release` reads shipped bytes from `.upgrade/<version>/tree/`.
- **Release side** (`scripts/release.mjs`):
  - `untrackedPackageFiles` refuses a kit release with an uncommitted file under
    `packages/kit-*`. `release.json` would list that file and the tag would not hold it.
  - The "Then:" line runs `node packages/kit-tools/bin/upgrade.mjs --verify-release .` between
    the commit and the tag. Covered by `tests/kit-only/release-upgrade-handoff.test.ts`.
  - What a release must hold at its tag: the committed `release.json`, `docs/upgrades/<v>.md`,
    and a current `docs/ledger/`. These are written up in `docs/upgrades/README.md`.
- **Found and fixed.** `ensureMirror` compared `remote get-url origin`, which applies
  `url.<base>.insteadOf`. With such a rule (an SSH rule for GitHub, or a local mirror), every run
  after the first refused. It now reads `config --get remote.origin.url`.

**Frozen in 1.0.0, with real examples** (from the end-to-end proof).

- **The lock** (`.rocketflare.lock.json`, format 1):
  `{"$purpose": "…", "format": 1, "hash": "sha256", "kit": {"version": "1.0.1"},
  "manifest": "be4b5925…c1824a8", "packages": {"kit-core": {"shipped": "81c19b8b…"},
  "kit-mcp": {"shipped": "706955cb…", "patched": "79f774e8…"}, …},
  "scaffold": {"<path>": "<sha256>", …}}`. The proof copy had 735 scaffold entries.
- **The mirror layout:**
  - `.upgrade/kit.git`: a blobless bare clone; `remote.origin.url` is `kit.repo` as written.
  - `.upgrade/<v>/tree/`: the release at its tag, checked.
  - `.upgrade/<v>/stage/`: the Biome stage.
  - `.upgrade/<v>/handover/packages/kit-tools/`: patched kit-tools only.
  - `.upgrade/<v>/diffs/{scaffold,copy-out,eject}/…`: the diffs.
  - `.upgrade/<v>/report.{md,json}` and `.upgrade/<v>/state.json`.
- **The hand-over:** `KIT_UPGRADE_ROOT=/path/to/app node
  .upgrade/1.0.1/tree/packages/kit-tools/bin/upgrade.mjs --to 1.0.1 --apply --no-fetch`. The
  bin path is `packages/kit-tools/bin/upgrade.mjs`.
- **Report JSON** (`format: 1`). The top-level keys, from the proof:
  - `format`, `status` (`plan|refused|writing|applied|failed`), `from`, `to`, `commit`, `refusals`;
  - `runsCode [{path, rule, trigger, change, scaffold, diff, scripts?, build?}]` (added by the
    closing slice, "As built: B2 closed" below; empty when no such file is touched);
  - `packages {swapped, added, removed, patched, ejected}`, `copyOuts`;
  - `scaffold {replaced, added, removed, changedByApp, ownSinceBirth, deletedByApp,
    keptRemovedByKit, appFileThere, skippedSurface}`;
  - `manifestKeys`, `regenerated`, `dependencies`, `database {migrations, supplements,
    warnings}`, `exportChanges`, `notes`, `commands`;
  - `writes [{path, kind, section}]`, `diffs [path]`, `authentication`, `undo`, `run {summary,
    commands, installed}`.

  A patched entry, from the proof: `{"id": "kit-mcp", "files":
  ["packages/kit-mcp/src/listing.ts"], "drift": [{"file": "packages/kit-mcp/src/listing.ts",
  "offsets": [1]}], "resaved": true, "changed": 1}`. Fields may be added; none renamed.

**Tests** (kit-tools `config`, local git only, no network, no install):
- `upgrade-apply.test.ts` (8): the central §19 case, apply, a second release (with an arriving
  example skipped), a failing command (with per-command state), a death between writes, and the
  override helpers.
- `upgrade-refusals.test.ts` (9): the patch, an ejected kit-tools, an unowned difference, a dirty
  tree, a manifest mismatch, `.git/config`, `..`, a symlink, and an ordinary add.
- `upgrade-handover.test.ts` (9): the tree hand-over, the patched hand-over, a patch failing at
  hand-over, the wrong version, no `node_modules`, `insteadOf`, and Biome reflow with a 2-letter
  and a 36-letter app name.
- Unit cases for `applyFilePatchMoved` (5) and the scaffold rule (2).

Under machine load (load average 6–9) most cases took 0.4–0.9 s, and some reached about 1.1 s.

**End-to-end proof** (`/private/tmp/rf-b2up-proof`, deleted afterwards; scratch database
`acme_desk_test_8f0a93c8` dropped by name).

1. A clone of this branch was tagged 1.0.0, detached and renamed to `acme-desk "Acme Desk"`.
   The copy then got four changes:
   - `kit:own kit-ui/src/components/agents/RunStatusBadge.tsx copy-out --apply`;
   - a `kit-mcp` patch (`DAY_MS = 86_400_000`), saved;
   - `docs/POSITIONING.md` edited;
   - `.github/workflows/evals.yml` deleted.
2. Release 1.0.1 changed:
   - another line of `listing.ts`, adding a line above the hunk;
   - the copied-out original;
   - `BrandMark.tsx` (untouched by the app);
   - `POSITIONING.md`;
   - `evals.yml`.

   It also added `docs/GLOSSARY.md`, a `feature_flags.note` column and a porting note. The
   release passed `--verify-release`.
3. `kit.repo` stayed the kit's GitHub URL, and git fetched it from the local clone through
   `insteadOf`. Pointing `kit.repo` itself at a local path fails two of the copy's own tests;
   see below.
4. The plan ran in 6.1 s and left `git status` empty: 2 packages replaced, 1 patched (moved +1),
   1 copy-out changed, scaffold 1 replaced / 2 added / 1 changed by the app / 1 deleted by the
   app, 1 porting note, 10 files to write.
5. `--apply` ran in 49 s, gate included:
   - `kit:verify` clean on 1.0.1, and the lock was re-saved;
   - `0049_kit-1-0-1.sql` = `ALTER TABLE "feature_flags" ADD COLUMN "note" text;`;
   - the patch was re-saved at `@@ -24,7 +24,7 @@`;
   - the full `pnpm gate` passed: 372 + 1,572 + 20 tests plus the other packages', with build.
6. Release 1.0.2 rewrote `DAY_MS`. `--apply` was refused with exit 1: `the patch
   patches/kit-mcp.patch does not apply to release 1.0.2's kit-mcp … hunk 1 of 1 match
   nowhere`. `git status` was empty and `kit:verify` was still clean on 1.0.1.
7. A first `--apply` hit the scratch database left by an earlier run, where the column already
   existed. This was a proof artefact. Undoing with `git checkout -- . && git clean -fd && pnpm
   install` returned the copy to clean before the rerun.

**Uncertainties and not verified.**

- **Authentication.** Tags are not signed. A release is proven whole against its own
  `release.json`, not proven to be the kit's. The report names the commit. No signing was
  invented.
- **Dependencies.** There is no pnpm catalog: packages declare ranges, so `pnpm install` may
  resolve versions the release was not tested with. `kit:verify` names a mismatch after the
  install. §5.1 step 7's "the target's `catalog:`" is not built.
- **Guidance.** `$guidance` changed meaning: a kit guidance file the app changed is now left
  alone with a diff, not split (the 0.x guidance split is not run by the 1.x upgrader).
- **Not run during an upgrade:**
  - `pnpm db:generate --check` (the scratch-database check). The upgrader runs `drizzle-kit
    generate` only, so it never connects to a database; the report tells the person to run the
    check.
  - `pnpm db:migrate`.
- **Not exercised:**
  - a rename across releases (it is seen as a removal plus an addition);
  - a release that removes a package;
  - a `pnpm-workspace.yaml` override carried end to end in a real copy (fixture only);
  - Windows paths and CRLF;
  - a multi-release jump in a real copy (fixture only);
  - `kit:own … release` reading from `.upgrade/<v>/tree/`.
- **Found, not this slice's.** In a copy whose `kit.repo` is not the kit's GitHub URL:
  - `tests/config/kit-manifest.test.ts` fails (it requires a GitHub URL);
  - `units.test.ts` fails, because `exampleIdsOf` decides that `example-feature` is the kit's
    vendored example by comparing its `source.repo` with `kit.repo`. An app that points
    `kit.repo` at an internal mirror loses the example exemption.

## As built: the docs tell the 1.x story (S10)

**What changed.** The documentation now describes the kit as it is: twelve sealed packages, the
scaffold the app owns, `kit:verify`, the four levels of `kit:own`, the guard's tiers, the gate's
test tiers and the 1.x `kit:upgrade`. 196 tracked files changed, plus one new test.

- `docs/CONCEPTS.md` §13 is rewritten as "The kit and the app": the words, sealed packages and
  the scaffold, `kit:verify`, the four levels, leaving the kit, the guard, the gate in an app,
  upgrading within 1.x, the replant (what exists: the 0.52.3 refusal and the kit-only refuser),
  how an app is born, releases and porting notes, and an honest "Known gaps". §4, §9, §16 and §20
  lose their pre-package statements.
- `KIT.md` (the root `CLAUDE.md` imports it): a new "The kit and the app" paragraph, the Tests
  line, `kit:own`/`kit:verify`/`kit:upgrade` in Commands, the tree with all twelve packages, the
  lock and `patches/`, "Changing the core" as the four levels, no decision numbers. Per-directory
  `KIT.md` files: moved paths fixed.
- Rules and skills: every moved path, removed command and 0.x upgrade sentence fixed. `rf-upgrade`
  (`SKILL.md` and `porting.md`) is rewritten for 1.x: check, plan, each refusal and its way out,
  the report, apply, carrying the diffs over, the database, commit, undo, and the truthful answer
  for a 0.x app. `rf-how-do-i` gains "a change to kit behaviour" (the four levels, worked on the
  chat stream) and "a test question" (a package's tests, a kit test failing after a unit is
  removed, pinning the app's own nav with a scaffold test).
- The twelve package READMEs, the root documents (SETUP, ADAPTING, DEPLOY, KIT-API, EVALS,
  NEON-DRIVER, SECURITY-AUDIT, THREAT-MODEL, CONTRIBUTING, README, `apps/cli/README.md`) and
  `docs/upgrades/README.md`. CONTRIBUTING gives the routine after editing a package (ledger, then
  manifest, then the checks) and says to regenerate `release.json` on a merge conflict.
- 118 unreleased porting-note fragments: paths moved to the packages (893 rewrites), and the
  contradictions with the 1.x upgrader fixed. None merged or deleted.

**The upgrade and ownership passages** live in three places, for whoever changes those commands
next: `docs/CONCEPTS.md` §13.3–§13.8, `.claude/skills/rf-upgrade/` (`SKILL.md`, `porting.md`) and
`packages/kit-tools/README.md` ("The ownership record and `kit:own`", "`kit:upgrade`"). Shorter
summaries that point to §13: `KIT.md` "Changing the core", `docs/ADAPTING.md` §0 and §3,
`.claude/skills/rf-how-do-i/SKILL.md`, `.claude/rules/kit-maintainer.md`, `README.md`.

**The doc guard.** `apps/web/tests/kit-only/doc-references.test.ts` fails when a tracked Markdown
file names a repository path that does not exist, a relative link that does not resolve, or a
`pnpm` script that is not defined. It skips `docs/plans/`, `docs/upgrades/`, `CHANGELOG.md`,
`docs/research/` and the vendored security skill, and passes paths an app creates (each prefix
listed with its reason) and git-ignored paths. On the base commit `2e2886fe` it finds 58 problems
(172 documents, about 28,000 code spans, about 1,170 commands); now 0. An earlier version of the
same test counted 80 on the work in progress; 58 is the like-for-like number.

**Found outside the slice.** `.gitignore` had `.drizzle-cube.json  # …` on one line. Git has no
trailing comments, so the entry never matched; the comment is now on its own line.

**Not verified.** The package test commands added to `.claude/rules/kit/testing.md` were not run
one by one. `docs/DEPLOYER.md`, `docs/CONNECTORS.md`, `docs/RLS.md`, `docs/ROLES.md` and the eval
datasets' documents were scanned by the guard, not read whole. Decision numbers remain in lines
nobody else touched, and in `example-feature`'s own `CLAUDE.md`. `bootstrap.mjs --help` still
says "(D35)" (code). The rf-agent-docs check still warns about `docs/design/*` paths, which an
app creates; teaching `check.mjs` about them is a script change.

**For the owner.**

- **App steps.** `pnpm kit:release` requires an `app_steps` entry for every breaking part, and
  the only registered step, `decision:tool-egress`, is a 0.x upgrader step the 1.x upgrader cannot
  run. Either the rule moves to the 1.x upgrader or it is dropped for 1.0.
- **Phase A fragments** still say "How to apply" in 0.x terms in places where the steps are
  correct but read as a port. They were fixed where they contradicted 1.x, not rewritten.
- **`kit.repo` on a mirror** breaks two config tests and the example exemption (S8's finding);
  CONCEPTS §13 lists it as a gap.
- `KIT.md` is 286 lines, over the 200 the agent-docs check suggests; it is 24,629 characters.

---

## As built: review of ownership and the upgrader

An independent review of `kit:own`, `kit:verify`, the guard's sealed tier and `kit:upgrade`,
on `kit/b2-review`. Each attack was run against real scratch material: fixture kits and copies
in local git (`tests/config/fixtures/upgrade-kit.ts`), a probe script driving the guard hook,
a scratch pnpm workspace for the dependency pins, a CRLF clone of this checkout, and a SIGKILL
during the write phase. Every finding fixed has a test that fails before the fix.

**Verdict.** The design holds: a sealed package plus a byte manifest plus a git-clean
precondition is a sound base, and git undoes an interrupted write (proved by SIGKILL after
writes 0, 1, 2, 4, 6, 8 and 9 of 10: `git checkout -- . && git clean -fd` gave byte-identical
trees and a clean `kit:verify` each time). The code had seven ways to damage or silently
mis-write a tree and five wrong answers, all now fixed or refused.

**Damaged a tree (fixed).**

- A patch hunk whose context appeared twice landed on the other copy when a release moved the
  lines, exit 0. `applyFilePatchAcross` (`unified-diff.mjs`) now maps the base file to the
  target through a Myers edit script; every old-side line must be kept, in order.
- A release renaming a file by case only (`beta.ts` → `Beta.ts`) lost the file on macOS: the
  delete removed the only spelling. Refused at plan time (`caseOnlyRenames`), refused by
  `--verify-release` within a tree, and refused by `kit:release` since the previous tag.
- A release file at a path the app's `.gitignore` ignores escaped git's undo. Refused
  (`ignoredWrites`).
- A scaffold folder that became a file silently dropped the kit's file; a file that became a
  folder was refused. Deletes now run first and the path check simulates them.
- A read-only folder threw mid-write: a partial write. Refused before the first write.
- `writeEntry` swallowed a failed removal and could then write through a symlink. It throws.
- `kit:own copy-out --to` through a symlink wrote outside the repository. Refused.

**Wrong answers (fixed).**

- `kit:verify` missed an ignored file inside a sealed package (an ignored `x.js` beside `x.ts`
  shadows it), and skipped a patch part whose path climbed out with `..`.
- The guard was bypassed by `apps/../packages/…`, a symlink from the app into a package, and
  `Packages/Kit-Core` on a case-insensitive disk. Paths are now resolved and real-pathed.
- A release tag moved upstream was reported as "fetch failed — using the cached mirror". It is
  refused, naming both commits (`ls-remote` against the mirror).
- `kit:own release` of an ejected package gave advice that could not work ("git checkout a
  commit where it was sealed"); `release --discard` now restores the release bytes.
  `recoverAdvice` named a `v`-prefixed tag that does not exist.
- `copy-out` silently left app files importing the module through a barrel on the package's
  copy: a note now names them.

**Owner's open items.**

- *Dependency ranges.* Reported, not pinned: `kit:verify` prints, per version difference,
  `pnpm --filter ./packages/<id> update <dep>@<ver> && git checkout -- packages/<id>/package.json
  && pnpm install` (verified up and down in a scratch workspace) and the `pnpm.overrides`
  alternative.
- *`kit.repo` mirror.* `exampleIdsOf` also accepts an example whose repo name equals the
  kit's name; `kit-manifest.test.ts` requires the GitHub URL only in the kit.
- *The test database.* `--apply`'s gate migrates this checkout's test database, which git does
  not undo; the undo line now says so once the gate ran.
- *Timing.* Each upgrade test spends about 0.5 s per `upgrade()` call: 29 git processes take
  200 ms of it. Alone at load 2.6, 0.14–0.85 s per test; at load 9, 1.1–2.8 s. Not a defect,
  each call does a real fetch and two tree checks.

**`.rocketflare.json` format.** `format: 1` is recorded; `kitManifestProblem` refuses a newer
one in verify, upgrade, own and the guard (the guard stays silent rather than misread). An
absent `format` reads as 1.

**What 1.0.0 freezes.** What 1.0.0's code, which runs before it hands over, requires of every
later release:

1. Tags `X.Y.Z` in `kit.repo` that never move.
2. A tree whose every path passes `repoPathProblem` and differs from every other by more than
   case; no submodules or links out.
3. `packages/kit-tools/release.json` that `verifyReleaseTree` accepts for that tree; a newer
   `format` is now tolerated here and left to the release's own upgrader.
4. `packages/kit-tools/bin/upgrade.mjs`, runnable by the app's Node with only `node:` and
   relative imports, accepting `--to`, `--apply`, `--no-gate`, `--no-fetch` and
   `KIT_UPGRADE_ROOT`, and reading the base's format-1 `release.json`, `.rocketflare.lock.json`
   and the `.upgrade/<v>/tree` layout.
5. The app's `patches/kit-tools.patch`, if any, must carry onto it.

**Left, with reasons.**

- The executable bit is not in `release.json`. A later `modes` key is possible: readers ignore
  unknown keys.
- Plan and apply are separate runs that re-derive everything; they are pinned by the mirror
  refusing to clobber a tag and by the moved-tag check.
- A plan hands over to the release's code too; the hand-over line now says so. Signed tags are
  the owner's decision.
- `.claude/settings.json` hooks and `.github/workflows` are ordinary scaffold. Recommend a
  report section listing replaced files that run code.
- `copy-out` does not detect a module with side effects at import.
- An editor backup (`x.ts~`) inside a package is reported as an extra file: true, if noisy.
  `.DS_Store` is skipped.

**Confirmed working.** An app's ignored `.dev.vars` at a path the release adds is kept; a
jump across two releases lists both porting notes and marks the manual one; a changed
`kit.repo` refuses with "delete the mirror and re-run"; a CRLF checkout (`core.autocrlf`) is
refused by `kit:verify` with the command that fixes it; a package added is written and locked;
a package removed is deleted and leaves the lock, and one the app patched is refused naming
`pnpm kit:own <pkg> release`; a scaffold file renamed by the release that the app had changed
keeps the app's copy beside the new file.

**Not attacked.** Windows paths beyond CRLF, two runs at once on one checkout, a network
failure mid-fetch beyond the moved-tag case, a module with side effects copied out by
`kit:own`, and `kit:own` on a package the app has patched across two upgrades.

## As built: B2 closed (the docs after the review, files that run code, `app_steps` dropped)

On `kit/b2-close`, from `kit/1.0-phase-b` at `f64241cd`.

**1. Files that run code, in the plan and the report.** An upgrade replaces a hook or a workflow
the app has not changed like any scaffold file, and its content then runs on its own trigger. The
plan now says so before `--apply` is ever asked for.

- The rules are one list, `RUNS_CODE_RULES` in `packages/kit-tools/src/upgrade/runs-code.mjs`
  (new, private, `node:`-free: it imports only `./internal/upgrade-lib.mjs`, so the hand-over
  closure holds). Twelve rules, each with globs, a `trigger` (printed) and a `why` (for whoever
  extends it), first match wins: `claude-settings` (`.claude/settings.json`), `mcp-servers`
  (`.mcp.json`), `claude-code` (scripts under `.claude/`), `github-workflows` (workflows and
  actions), `git-hooks` (`.husky/`, `.githooks/`, lefthook, pre-commit), `package-scripts` (any
  scaffold `package.json`, listed only when a script's command changed, each shown old and new),
  `pnpm-settings` (`.npmrc`, `pnpm-workspace.yaml`: they decide which dependencies run install
  scripts), `tool-configs` (`*.config.{ts,js,…}`), `scripts` (`scripts/**`, `apps/*/scripts/**`),
  `shell` (`*.sh`, `.envrc`), `containers` (Dockerfiles, compose files, `.devcontainer/`) and
  `wrangler-build` (a wrangler toml, listed only when its `[build]` tables changed). Over the
  kit's own tree today they match 105 of 1,131 scaffold paths (69 of them `scripts/`, most of
  which are kit-only and never reach an app); measured with a one-off `node -e` over `git
  ls-files` and `isScaffoldPath`. The kit tree was checked for other kinds: `.mcp.json`,
  `.husky/`, `.devcontainer/` and `.envrc` do not exist in it but are cheap to name; the vitest,
  vite, drizzle and PostCSS configs and `packages/shared/package.json` are covered.
- `planUpgrade` collects, per scaffold file the release changed, the kit's bytes before and after
  rendered into the app (`seen`), and `planRunsCode` lists every file of the classes replaced,
  added, removed, changed by the app, own since birth, kept although the release removed it, and
  new where the app has its own (a file the app deleted runs nothing and is left out). Each entry:
  `{path, rule, trigger, change: replaced|added|removed|leftAlone, scaffold, diff, scripts?,
  build?}`, sorted by path. A refused plan has none.
- The JSON key is `runsCode`, right after `refusals` (the frozen-shape example in the upgrader's
  entry above is updated). The Markdown section "Files that run code" opens the classes (after
  "Where it got to" in an applied report); the plan prints the same lines after its summary and
  before the line that offers `--apply`, and an `--apply` run prints them before the first
  write. Empty list: no heading anywhere, `runsCode: []` in the JSON. No prompt, no flag.
- The hand-over line now says the release's code runs on the machine and that releases are not
  signed (signing is planned with the long-term-support versions), as `UNSIGNED` in
  `upgrade-run.mjs`; the report's authentication sentence says the same.
- Tests: `packages/kit-tools/tests/config/upgrade-runs-code.test.ts`, 35 cases: one per class of
  file over the rules (23 paths, and 6 that run nothing), the rule fields, the scripts old/new rule,
  the `[build]` rule, then three over git: one release touching a file of each class (13 listed,
  each with its change, the left-alone one with its diff, the order in the output and the report,
  the JSON key's place), the scripts case (a replaced `apps/web/package.json` and a left-alone
  root one, old and new shown), and the empty case. The git cases share one kit and one copy made
  in `beforeAll` (planning writes nothing in the copy); measured with `pnpm exec vitest run
  --project config … --reporter=verbose` at load 2.6: 432–586 ms each (a separate scene per case
  took 0.86–1.19 s, so it was restructured). The eight `upgrade-*`/`own*` files: 146 tests green.

**2. `app_steps` dropped (owner's decision, 2026-12-04).** `kit:release` no longer refuses a
breaking part that names no `app_steps`. Removed: `APP_STEPS` (and its one entry,
`decision:tool-egress`), `appStepsOf`, `breakingWithoutAppStep` and their types from
`internal/upgrade-lib.{mjs,d.mts}` (three kit-internal ledger rows), the `app_steps` validation in
`noteProblems`, `app_steps` in `FRAGMENT_KEYS`, the check and its error text in
`scripts/release.mjs`, and the `app_steps:` line `mergeNotes` wrote. **Decision on the key:** no
unreleased fragment carried it, so a fragment that names it is now refused as an unknown field;
released notes (`0.49.0.md`, `0.51.0.md`) keep it, unvalidated, and still pass `noteProblems`
(released history is never rewritten). Tests: `note-fragments.test.ts` loses the four app-step
cases and gains "a fragment no longer takes app_steps; a released note that names it still reads"
and "cuts a release with a breaking fragment"; the replant case no longer asserts the rule
returning after 1.0.0; `ledger-diff.test.ts` drops the key from its breaking fragment. What still
names `app_steps`: the two released notes, `docs/upgrades/README.md` (one sentence saying it is no
longer written), the new test, the porting-note fragment of this slice and the plan documents.
`replant: true` stays: it opens the 1.0.0 note with the replant notice, and is refused elsewhere.
The 1.x replacement is what exists: the report embeds each note's "How to apply".

**3. The docs caught up with the review.** `docs/CONCEPTS.md` §13.2–§13.3, §13.7, §13.9–§13.10 and
"Known gaps"; `.claude/skills/rf-upgrade/SKILL.md` (the hand-over, the full refusal tables, hunk
placement, "read this section before you apply", the test-database undo) and `porting.md` (hooks,
workflows and scripts); `packages/kit-tools/README.md` (verify's pin command and ignored files,
`format: 1`, copy-out's `--to` and barrel note, `release --discard`, the fetch and plan refusals,
`applyFilePatchAcross` in place of the old `applyFilePatchMoved`, `runsCode`, the undo); the
summaries in `KIT.md`, `docs/ADAPTING.md` §0 and §3, `rf-how-do-i`, `.claude/rules/kit-maintainer.md`,
`README.md`, `CONTRIBUTING.md` (the release's two refusals, `--verify-release`, and "tags are
signed" corrected: the tag is annotated so a maintainer's git can sign it, but nothing checks a
signature). Known gaps: removed "`kit.repo` must be the GitHub URL" (closed by the review) and the
app-step gap (the rule is gone); added what a release proves (unsigned, no `modes`), plan and
apply re-deriving, the test database, what runs on its own, `copy-out` side effects, editor
backups, and the review's "not attacked" list.

**The refusal list and how it was derived.** From the code, not the prose: every `refuse(` call in
`upgrade-run.mjs` (24), every `refuse(plan, …)`, `refusals.push` and `refuseWith` in
`upgrade-plan.mjs` (codes `app`, `release`, `ownership`, `case-rename`, `owned-package-removed`,
`patch-does-not-apply` with its five failure lines, `path`, `ignored-path`), the problem strings of
`listTree`, `extractTree`, `verifyReleaseTree`, `repoPathProblem`, `writeProblem` and
`notWritable`, the four throws of `ensureMirror`, the messages of `readLock`, `readKitManifest`
and `kitManifestProblem`, `verifyTree`'s cannot-verify errors, the three `warn('kit:upgrade: …')`
lines outside `refuse` (the plan's refusals, the upgrader that did not run, the tree that changed
while planning) and the throws reachable before the first write (`biomeFormatter`). Each is a row
in `rf-upgrade` step 2 with its way out (25 before the fetch, 4 at the hand-over, 10 in the plan, 1
at apply), grouped as CONCEPTS §13.7 and the kit-tools README name them. Failures after the first
write and usage errors (exit 2) are said to be neither.

**Checks**, before the commit: `pnpm gate` green (verify 0 s, lint 0 s, typecheck 11 s, test 180 s,
build 5 s; web 6,879 passed and 5 skipped, kit-tools and the other packages 2,225 passed and 2
skipped, cli 283, evals 50, 20 more); `pnpm kit:ledger --check` and `--registries` exit 0;
`pnpm kit:boundaries` and `pnpm kit:thin-pages` ok; `plugin-api-doc.mjs --check` up to date;
`release-check.mjs --unreleased --base kit/1.0-phase-a` ok; `pnpm plugin check example-feature`
ok; the doc guard (`doc-references.test.ts`) green after one fix (CONCEPTS named
`.github/actions/`, which the kit does not have); the `rf-agent-docs` check ok with 44 warnings,
the `docs/design/*` paths an app creates and `KIT.md` at 289 lines (it was 286). The first gate run
failed `kit-only-mentions.test.ts`: CONCEPTS §13.10 named `kit:release` once more; the sentence now
points at CONTRIBUTING instead, and `docs/upgrades/README.md`'s allowance shrank from 6 to 5.

**Not verified.** No real copy was upgraded through a release carrying a changed hook or workflow:
the section is proven on fixtures only. The wording of every refusal row was read against the
code, not produced by triggering each refusal (the existing tests trigger most of them).
`apps/web/_introspect.mjs`, a scratch script committed at the app root that nothing names, runs
nothing and matches no rule; it is not this slice's.

**For later slices.** A new kind of self-running scaffold file is one rule in `runs-code.mjs` and a
case in its test. `runsCode` is part of the frozen report shape from 1.0.0.
