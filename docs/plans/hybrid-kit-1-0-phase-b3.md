# Hybrid kit 1.0, Phase B3: plugins become sealed packages (design)

Design only. Nothing in this document has been built, no plugin has moved and nothing has been
released. It settles how each of the twelve plugins becomes one sealed package with a scaffold,
how the kit's 1.x tooling (verify, own, upgrade, the lock) learns about plugin packages, how
compatibility is checked by signature hash, what the codemod does, and in which order the work
lands. It builds on the main plan (`hybrid-kit-1-0.md` §15, §18 "Plugins moving", "A plugin that
starts life inside an app"), the B1 package rules (`hybrid-kit-1-0-phase-b1.md` §1.4) and the B2
upgrader (`hybrid-kit-1-0-phase-b2.md`).

**What was read.** Kit base: `kit/1.0-phase-b` at `f2dc2809`. Public plugin repository at
`1b28031` (`origin/main`; every plugin's tree equals its newest tag: analytics, freeagent and
web-knowledge 3.18.0; connectors, guide and inbox 3.17.0; global-search, issue-reports and m365
3.15.0). Commercial plugin repository at `7166b0a` (sso 0.12.0, sites 0.17.0): read for counts
only. This document names nothing inside it; the two commercial plugins appear as "sso" and
"sites" with numbers and generic categories.

**Words used.** One term per concept, the owner's vocabulary:

| Term | Means here |
|---|---|
| **engine** | the sealed half of a plugin: `packages/plugin-<id>/src/`, byte-identical in every app |
| **scaffold** | the app-owned half: route handlers, pages, CLI commands and their tests, copied once from the package's `scaffold/` folder and then the app's own |
| **surface** | what an app has of the kit or a plugin, recorded in `.rocketflare.json` |
| **public API** | the subpaths a package's `package.json` `exports` lists; everything else is private |
| **plugin manifest** | `plugin.json` at the package root (today `rocketflare-plugin.json` plus the anchor `plugin.json`) |
| **release manifest** | `release.json`: the file hashes of one release (the kit's today in `packages/kit-tools/`) |
| **lock** | `.rocketflare.lock.json`: what this app holds, and which files of it are unchanged |
| **uses** | the kit members a plugin imports, as recorded in its plugin manifest |
| **API table** | the new generated file of public kit members and their signature hashes that an app carries |

---

## Part 0. Decisions for the owner

**Settled on 2026-12-04:** the owner agreed the recommendation in every row (Q1 to Q17; Q18, the fork, is set aside for now). Read each
Recommendation cell as the decision.

Each row is answerable in one line. Measurements name their command in the part that cites them.

| # | Decision | Options | What was measured | Recommendation |
|---|---|---|---|---|
| Q1 | Where does a plugin's scaffold land in an app? | (a) `apps/web/src/plugins/<id>/` (where the whole plugin lives today); (b) `apps/web/src/<id>/`, a domain's place, as plan §15 says | Plan §15 says both "an ordinary domain under `apps/web/src/<id>/`" and "a plugin and a domain never share an id; a plugin's screens are not a domain". The boundary check (`scripts/lib/units.mjs`), the guard tiers, the barrels and 19 kit tests already read `plugins/<id>/` as the plugin's | **(a)**. One id, one folder; the scaffold is a plugin's, not a domain; nothing that reads plugin trees today changes meaning |
| Q2 | Is the scaffold a domain listed in `src/app.ts`? | (a) no: the plugin's barrel line imports the scaffold's assembly file; (b) yes: a domain with `dependsOn` the plugin | `app.ts` is app-owned and never written by an upgrade; a domain and a plugin with one id breaks the id rule | **(a)**. The scaffold is app-owned code inside a plugin, wired by the plugin's own barrel line |
| Q3 | Which way does composition run? | (a) the scaffold assembles the engine with its routes and pages through a kit-sdk helper; (b) the engine keeps importing its mount files | 11 of 12 plugins' engines import two scaffold files each (the server mount and the UI routes); m365 none (`codemod-proto.mjs`, Part 4) | **(a)**. A sealed package cannot import app files. The engine exports what the scaffold needs; the scaffold's `server.ts` / `ui.ts` compose |
| Q4 | What happens to the 21 app-written members of the plugin API? | (a) move each into kit-sdk as a form that takes the context, in 1.0.0; (b) leave them in the app and let plugins keep importing `@/plugins/api` | `@/plugins/api/index.ts` is an app file that re-exports kit-sdk plus 21 members it writes itself (`toolCtx`, `allTables`, `extensions`, …). 11 of 12 plugins import at least one, 56 imports in all (`map.mjs`, Part 3.2) | **(a)**. This is the precondition for sealing any plugin, and it is kit work that must ship in 1.0.0 |
| Q5 | One plugin manifest or two? | (a) one `plugin.json` at the package root; (b) keep `rocketflare-plugin.json` plus the anchor | The anchor exists only to find three trees; a package has one root | **(a)**. `paths`, `anchor`, `subdir` and `registries` go; `scaffold.files` become paths relative to `scaffold/` |
| Q6 | How is a plugin release sealed? | (a) its own `release.json`, same format number and reader as the kit's, a `plugin` key in place of `kit`; (b) plugin rows added to the kit's `release.json` | The kit's manifest is regenerated per kit release; a plugin releases on its own clock | **(a)**. The kit's `release-manifest.mjs` reads both; the vendored example plugin's rows ride in the kit's |
| Q7 | Where does the lock record a plugin? | (a) a new `plugins` key; (b) inside `packages` | `upgrade-plan.mjs` rebuilds `lock.packages` from the kit manifest alone, so plugin rows there would be dropped at every kit upgrade; unknown top-level keys survive (`buildLock` `extra`) | **(a)**. `plugins.<id> = { version, manifest, shipped, patched?, scaffold }` |
| Q8 | Can a person patch or eject a plugin package? | (a) yes, `kit:own plugin-<id> patch|eject|copy-out|release`, same ownership record; (b) a separate `plugin own` | `kit:own` and `ownership.mjs` are written for `kit-*` ids; the guard's sealed tier already covers `packages/plugin-*/**` | **(a)**. One verb, one record, ids `plugin-<id>` |
| Q9 | Does an app carry signature hashes? | (a) yes: a generated API table in kit-tools, covered by the kit's release manifest; (b) no: apps keep comparing by name | `docs/ledger/**` is kit-only, so in every app today a plugin check compares by name. Public kit members plus what their signatures reference: 4,253 rows, about 262 KB of JSON (Part 3.4) | **(a)**. Without it "checked by signature hash" never happens where it matters |
| Q10 | What does a mismatch do? | (a) `plugin add`/`upgrade` refuse on a removed or breaking member before any write; `kit:upgrade` plans it and refuses `--apply` until the plugin is upgraded, ejected or removed; changed-without-record warns; (b) warnings only | The porting-note `exports` rows already say `compatible`/`breaking`/`removed` per moved public row (`docs/upgrades/README.md` line 76) | **(a)** |
| Q11 | How does a plugin package declare dependencies, with no pnpm catalog? | (a) as the kit packages do: third-party ranges in `dependencies`, the UI and server libraries the host shares as `peerDependencies`, kit packages as `workspace:*`; resolved versions in the plugin's release manifest; `kit:verify` reports drift; (b) add a catalog | Kit packages already use form (a) (`packages/kit-sdk/package.json`); the prototype's alone typecheck needed exactly the peer list (Part 4.3) | **(a)** |
| Q12 | Where does the codemod live? | (a) kit-tools, `pnpm plugin convert <id>`, plan by default, `--apply`; (b) a one-off script in each plugin repository | Needed three times: the kit's example, both plugin repositories, and the replant for app-owned plugins | **(a)** |
| Q13 | The vendored example plugin? | (a) `packages/plugin-example-feature/` in the kit repository, its rows in the kit's release manifest, upgraded by `kit:upgrade`; (b) published from a plugin repository | It ships with the kit today and upgrades with it | **(a)**. Its version follows the kit's |
| Q14 | Plugin repository layout after the move | (a) `plugins/<id>/` IS the package root (package.json, plugin.json, release.json, src, scaffold, tests, skills), with `docs/upgrades/` beside it and left out of what installs; (b) a nested `plugins/<id>/package/` | `plugin add` copies only what the release manifest lists, so notes can sit beside the package | **(a)** |
| Q15 | Version numbers of the new majors | (a) each plugin's next major (public plugins 4.0.0, sso and sites 1.0.0); (b) all at 1.0.0 | Public plugins are on 3.x; the two commercial ones on 0.x | **(a)**. A major says "new shape"; numbers stay monotonic per plugin |
| Q16 | Old majors | (a) a maintenance branch per plugin (`<id>/3.x`), security fixes only, for as long as the kit's 0.x branch; (b) no fixes | The plan already says "on the same terms as the kit's maintenance branch" | **(a)** |
| Q17 | sites | (a) last, and allowed to take longer than 1.x's first minor; nothing in the kit waits on it; (b) same slice as the others | Its scaffold half imports engine files that are not entries 232 times; every other plugin 0 to 6 (Part 4.2) | **(a)**. It needs its own public API design, not just the codemod |
| Q18 | The fork | confirm with the owner: (a) the fork keeps the `@rocketflare/kit-*` and `@rocketflare/plugin-*` names and the hash check decides; (b) the fork publishes its own plugin builds under its own scope | Part 8.4 | **Ask.** Not designed here |

Already decided, not reopened: plugin majors come after kit 1.0.0; the 82 deprecated import stubs
ship in 1.0.0 and go in the first minor after the last plugin major; 1.0 releases are unsigned
and signing comes later; every format this document defines freezes at 1.0.0 and only grows by
optional keys after.

---

## Part 1. The plugin package

### 1.1 Shape

```
packages/plugin-<id>/
  package.json        name @rocketflare/plugin-<id> (author's scope), version = the plugin's, private
  tsconfig.json       extends the base; no paths; types []; include src/** and tests/**; excludes scaffold/
  README.md           fixed shape, as a kit package's; CLAUDE.md is one line: @README.md
  plugin.json         the plugin manifest (Part 1.3)
  release.json        the release manifest of this release (Part 2.1); not listed in itself
  src/
    server.ts         the server half (today index.ts): SERVER plugin object without routes
    public.ts         what other units may call (definePublic), today public.ts
    ui/index.ts       the UI half without pages
    ui/public.ts      UI components other units may use; ui/public-light.ts where a plugin has one
    contracts/index.ts  the shared half (today packages/shared/src/plugins/<id>/)
    schema/index.ts   the tables (today db/schema/)
    cli/index.ts      engine CLI pieces, if any
    worker.ts         Durable Object / Workflow classes, if any
    testing.ts        test support the scaffold's tests import (Part 4.2), if any
    registry.test-d.ts  the registrations the package compiles against alone
  scaffold/           path under scaffold/ = path in the app
    apps/web/src/plugins/<id>/server.ts   the assembly: engine + routes
    apps/web/src/plugins/<id>/ui.ts       the assembly: engine UI + pages + nav
    apps/web/src/plugins/<id>/api/…       route handlers
    apps/web/src/plugins/<id>/ui/pages/…  pages
    apps/web/tests/plugins/<id>/…         the scaffold's tests
    apps/cli/src/plugins/<id>/…           CLI commands
  tests/<project>/    the engine's tests (api, ui, config), run in the plugin repository's CI
  skills/<name>/      agent skills, copied to .claude/skills/<id>[-<name>] at add
```

Subpath exports, all to `src/<subpath>.ts` or `src/<subpath>/index.ts` so the resolver in
`source-roots.mjs` keeps working unchanged: `./server`, `./public`, `./ui`, `./ui/public`
(`./ui/public-light` where one exists), `./contracts`, `./schema`, `./cli`, `./worker`,
`./testing`. Only those a plugin has. The prototype produced between 2 (m365) and 7 (analytics).

### 1.2 Which kit-package rules apply

| Rule (B1 §1.4) | For a plugin package |
|---|---|
| `private: true`, no build, exports to `.ts` | same |
| tsconfig extends base, no `paths`, `types: []` | same; `scaffold/` excluded from the package program (it compiles in the app) |
| README of fixed shape + `CLAUDE.md` `@README.md` | same |
| Tier by path: exports public, `internal/` kit-internal, the rest private | **two tiers only**: public and private. `internal/` exists for sibling kit packages of one author; a plugin has none |
| Folders are nouns, not layers | same rule, not yet followed: 10 of 12 engines have a `services/` folder (3 to 14 files each), m365 and the example excepted (`find … services`). Not a blocker; the codemod keeps folders and `plugin check` warns |
| `registry.test-d.ts` so the package typechecks alone | same; registers the plugin's own contract unit, its tables and the config of the kit packages it reaches (Part 4.3) |
| Layout as data in `scripts/lib/kit-layout.mjs` | **no**: that file is kit-only. `plugin check` checks the same rules from `plugin.json` and `package.json` |
| Tests in `tests/<project>/` | same; they run in the plugin repository, and in an app only when the package is patched or ejected (the kit packages' tier) |
| Third-party dependencies | Q11: ranges in `dependencies`, shared libraries as peers, kit packages `workspace:*` |

### 1.3 The plugin manifest

`plugin.json` keeps what an installer must know and nothing a package already says:

- kept: `id`, `label`, `version`, `repo`, `minKit` (a readable floor only), `requires`,
  `dependencies` (other plugins), `bindings`, `crons`, `vars`, `apiPrefixes`, `workerExports`,
  `events`, `schema`, `skills`, `dev`, `claudeHooks`, `hostFiles`, `shapeExceptions`;
- changed: `uses` keyed by package subpath (`@rocketflare/kit-sdk/ai#toolCtx`) instead of the
  `@/plugins/api` alias; `hashes` the same keys with their signature hash; new `hashesFrom`, the
  kit version the hashes were taken from;
- `scaffold`: `files` (paths under `scaffold/`), `tests`, and `assembly: { server?, ui?, cli? }`,
  the files the barrels import (Part 7.1); `hashes` move to the release manifest;
- dropped: `paths`, `anchor`, `subdir`, `registries`, `entries` (the package's `exports` are the
  entries), `coreEdits` (already refused), `appOwned` (an app-owned plugin is recognised by having
  no `repo` and no `release.json`).

`plugin export` writes it; `plugin check` validates it against `package.json`.

### 1.4 The scaffold: where it lands, who owns it, what upgrade does

- **Lands** at the path it has under `scaffold/`: `apps/web/src/plugins/<id>/`,
  `apps/web/tests/plugins/<id>/`, `apps/cli/src/plugins/<id>/` (Q1).
- **Owned** by the app from the moment `plugin add` writes it. The guard puts these paths in the
  open tier.
- **Recorded** in the lock: `plugins.<id>.scaffold = { <path>: <sha256 as shipped> }`, the same
  shape as the kit's `scaffold` half.
- **Upgrade** treats each file as `kit:upgrade` treats the kit's scaffold: a file still at its
  shipped hash is replaced by the new release's; a changed file is left alone and the new
  version's diff is written beside it in the report; a file the new release adds is written; a
  file it drops is left and named. Never merged, never a `.rej`.
- **Scaffold notes**: a release that changes a scaffold file says so in its note (Part 8.2), so an
  app that changed the file knows what to apply by hand.

---

## Part 2. Sealing and verification

### 2.1 The plugin's release manifest

Same format number (`1`), same reader, one new top-level key in place of `kit`:

```json
{ "$purpose": "…", "format": 1, "hash": "sha256",
  "plugin": { "id": "analytics", "name": "@rocketflare/plugin-analytics", "version": "4.0.0" },
  "packages": { "plugin-analytics": { "name": "…", "version": "4.0.0", "digest": "…",
      "dependencies": {…}, "devDependencies": {…}, "files": { "src/server.ts": "…" } } },
  "scaffold": { "apps/web/src/plugins/analytics/server.ts": "…" } }
```

`packages` has exactly one entry, so the kit's `verifyTree` reads it without a branch. `scaffold`
carries the shipped hashes that seed the lock. `release.json` is not in its own `files`.

### 2.2 How `kit:verify` finds it

It reads the kit's `packages/kit-tools/release.json` as today, then every
`packages/plugin-*/release.json` whose id the lock's `plugins` names. A `packages/plugin-*` folder
with no `release.json` and no lock row is an app-owned plugin: reported as "app-owned, not
verified", exit 0. A lock row with no folder, or a folder with a `release.json` and no lock row,
is a fault (exit 1). The lock's `plugins.<id>.manifest` is the sha256 of that `release.json`, so a
hand-edited manifest is caught the same way as a hand-edited file.

### 2.3 `kit:own` for plugin packages

`pnpm kit:own plugin-<id> patch|eject|copy-out|release` behaves exactly as for a kit package:
`patch` records `patches/plugin-<id>.patch` and `plugins.<id>.patched`; `eject` stops verifying it
and turns its tests on in the app; `copy-out` copies one file to the app and leaves the package
sealed; `release` undoes. The ownership record keeps one map with both id kinds.

### 2.4 Every place that assumes `kit-`

Measured by `grep -rn "kit-\[\|'kit-'\|kit-\*\|packages/kit-" packages/kit-tools/src scripts` on
`f2dc2809`, then read one by one. Each widens to "a sealed package is `kit-*` or `plugin-*`":

| File | Line(s) | Assumption |
|---|---|---|
| `kit-tools/src/upgrade/release-manifest.mjs` | `SEALED_PACKAGE_RE`, `sealedPackageOf`, `isScaffoldPath`, `buildLock`, `setLockPackages` | the sealed-package pattern and the lock's halves |
| `kit-tools/src/upgrade/verify-lib.mjs` | 310, 463 | "a `packages/kit-*` folder is the kit's" |
| `kit-tools/src/upgrade/ownership.mjs` | 60, 71, 85, 335 | ownership ids, `appPathProblem`, `convertLocalEdits` |
| `kit-tools/src/upgrade/own-lib.mjs` | 422, 849 | `startsWith('kit-')`, the `@rocketflare/kit-` specifier |
| `kit-tools/src/upgrade/upgrade-plan.mjs` | `planPackages`, 1358, 1366 | iterates kit packages only; rebuilds `lock.packages` |
| `kit-tools/src/upgrade/release-tree.mjs` | 284 | which folders of a release tree are packages |
| `kit-tools/src/gate/test-tiers.mjs` | 57, 62, 210, 213 | which package tests run and which Biome skips |
| `kit-tools/src/setup/internal/rename-lib.mjs` | 382 (`SEALED_PACKAGE_PATH`) | the rename leaves sealed packages alone (133 already keeps `plugin-`) |
| `kit-tools/src/repository/kit-files.mjs` | 175, 216, 231 | which files are the kit's |
| `kit-tools/src/design/ui-lint.mjs` | 146 | which UI files are linted as kit |
| `scripts/release.mjs` (kit-only) | 253, 824–830, 1205 | release cuts kit packages only |
| `scripts/lib/kit-actor-rule.mjs`, `test-homes.mjs`, `scripts/codemod/*` (kit-only) | 382 and others | kit-package paths |

Already plugin-aware: the guard's sealed globs (`kit-guard-rules.mjs`), `source-roots.mjs`
(`PACKAGE_KINDS`), `plugins/internal/surface.mjs` (`PLUGIN_ROOTS`), `plugins/internal/units.mjs`
(261, 434, 904). Six kit tests already use a `packages/plugin-orders/…` fixture.

### 2.5 The lock record

```json
"plugins": {
  "analytics": { "version": "4.0.0", "manifest": "<sha256 of release.json>",
                 "shipped": "<digest>", "patched": "<sha256 of the patch>",
                 "scaffold": { "apps/web/src/plugins/analytics/server.ts": "<sha256>" } } }
```

Separate from `packages` because `kit:upgrade` rebuilds that half from the kit's manifest alone
(Q7). `kit:upgrade` copies `plugins` through untouched except for the vendored example, whose row
it rewrites from the kit release. A tree plugin (an old major) has no row: the lock knows nothing
of it, and `plugin check` keeps checking it as today.

### 2.6 What `kit:upgrade` does with plugin packages

1. Never replaces a plugin package (only the example's, which ships in the kit release).
2. Reads each installed plugin's `uses`/`hashes` against the new kit's API table (Part 3) and
   prints, per plugin, the members that changed and the note row that classes them.
3. Refuses `--apply` if a plugin uses a member the new kit removed or broke, naming the plugin
   release that fixes it when the plugin's repository has one (`plugin list --available`), else
   "eject or remove `<id>` first". Nothing is written before this check.
4. Keeps the `plugins` half of the lock byte-for-byte.

### 2.7 Formats that freeze at 1.0.0

`plugin.json`, a plugin's `release.json` (format 1 with the `plugin` key), the lock's `plugins`
key, the ownership id `plugin-<id>`, the API table's row shape. Each may only gain optional keys
later; readers ignore unknown keys (the lock reader already does). Signing adds a `signature`
file beside `release.json`; nothing above changes for it.

---

## Part 3. Compatibility by signature hash

### 3.1 What is declared, hashed and checked

- **Declared**: `uses`, every kit member the plugin imports, keyed by package subpath and name.
  `plugin export` writes it from the source; `plugin check` fails a stale one.
- **Hashed**: `hashes`, the signature hash of each used member at export time, from the kit's API
  table, plus `hashesFrom`, the kit version.
- **Checked**:

| When | Against | A removed or breaking member | A changed member the notes call compatible | Changed, no note row |
|---|---|---|---|---|
| `plugin add` / `plugin upgrade` (plan) | the app's API table | refuse before any write, exit 6 | pass | warn |
| `kit:upgrade` (plan) | the target kit's API table and the notes in between | refuse `--apply` (Part 2.6) | pass | warn |
| the gate (`plugin check` step) | the app's API table | fail | pass | warn |
| `plugin-matrix.yml` | each kit release in the plugin's range | job fails | pass | warning count in the summary |

**The message** names the plugin, the member, what happened to it in which kit release, and the
one action: "analytics 4.0.0 uses `@rocketflare/kit-sdk/ai#toolCtx`, which kit 1.3.0 removed
(deprecated in 1.2.0, use `toolContext`). Upgrade analytics (`pnpm plugin upgrade analytics`,
4.1.0 is published) or eject it (`pnpm kit:own plugin-analytics eject`)."

### 3.2 What each plugin uses, by package

Distinct (entry, member) pairs each plugin imports today, tests included, mapped to the package
the member lives in (`map.mjs` over the twelve trees, reading each import through
`@/plugins/api` and its stubs to the declaring package):

| Plugin | Pairs | kit-sdk | kit-contracts | kit-testkit | kit-cli | kit-ai | app-written | another plugin | host file |
|---|---|---|---|---|---|---|---|---|---|
| analytics | 103 | 57 | 7 | 26 | 8 | 0 | 4 | 1 (own alias) | 0 |
| connectors | 80 | 40 | 1 | 24 | 8 | 0 | 5 | 2 (own alias) | 0 |
| freeagent | 69 | 40 | 1 | 18 | 5 | 0 | 5 | 0 | 0 |
| global-search | 60 | 33 | 2 | 17 | 0 | 0 | 8 | 0 | 0 |
| guide | 53 | 26 | 4 | 17 | 0 | 0 | 5 | 0 | 1 |
| inbox | 68 | 42 | 1 | 13 | 6 | 0 | 6 | 0 | 0 |
| issue-reports | 42 | 22 | 4 | 8 | 0 | 0 | 8 | 0 | 0 |
| m365 | 22 | 1 | 0 | 9 | 0 | 0 | 0 | 12 (connectors) | 0 |
| web-knowledge | 46 | 23 | 0 | 18 | 4 | 0 | 1 | 0 | 0 |
| sso | 65 | 35 | 4 | 22 | 0 | 0 | 4 | 0 | 0 |
| sites | 133 | 79 | 9 | 20 | 9 | 0 | 9 | 7 (own alias) | 0 |
| example-feature | 91 | 43 | 8 | 24 | 7 | 2 | 7 | 0 | 0 |

Every package import maps one-to-one: `@/plugins/api` → `@rocketflare/kit-sdk/<subpath>`,
`@/db/schema/kit` → `@rocketflare/kit-sdk/schema-symbols`, `@testkit/*` →
`@rocketflare/kit-testkit/*`, the `@rocketflare/shared` stubs → `@rocketflare/kit-contracts/*`, the
CLI `../api` → `@rocketflare/kit-cli`. The only member with no package home is guide's one
`@/host/guide/…` generated file, which stays a host file the scaffold owns.

**The app-written members** (the "app-written" column): `allTables` (9 plugins; in three it is
engine code, the rest tests), `toolCtx` (6), `publicCtx` (5), `extensions` (5), `agentCtx` (3),
`ingestDocument` (3), `extensionSources` (3), `deleteIngestedDocument`, `identityFor`,
`listBindableAgents`, `memberCan`, `provisionFor`, `searchKnowledge` (2 each),
`chatModelAvailable`, `createStepRealtimeFor`, `ingestDocumentFile`, `ingestPlatformDocument`,
`listAgents`, `prunePlatformDocuments`, `uiExtensions`, `uiExtensionSources` (1 each). They live in
`apps/web/src/plugins/api/index.ts`, `peers.ts` and `ui.ts`: the app fills platform, units,
contracts and schema into a context it builds by hand. A sealed package cannot import them. Each
becomes a kit-sdk function that takes what it needs from the context the kit already hands a
plugin (`ctx.units`, `ctx.platform`, `ctx.contracts`, `ctx.schema`, all required at 1.0 already):
`allTables(ctx)`, `extensions(ctx, key)`, `listAgents(ctx)`, `toolCtx(ctx, …)`; the UI pair
becomes a hook over the UI context; the Cloudflare-only ones (`createStepRealtimeFor`,
`workflowCtx`) go to `kit-platform-cloudflare`'s public subpath. issue-reports additionally
imports 5 members of the app's composed agent contracts, which need a context form too.

### 3.3 "Published plugins see a hash warning until their majors are cut": what it is

It is not a hash warning. Measured by installing all eleven published plugins into one scratch
clone of the kit (`pnpm plugin add <id> --apply --local --allow-dirty`, one after another, each
ending with `plugin check`):

- **No published manifest carries `hashes`** (all twelve read). The `hash-changed` warning in
  `bin/plugin.mjs` runs only when `hashes` is recorded, so it never fires today.
- **An app has no ledger.** `docs/ledger/**` is kit-only, removed by the rename; in an app every
  comparison is by name and `check` says "compared by name only". Only the kit repository and
  plugin CI (which runs inside a kit checkout) compare hashes at all.
- **What published plugins do see**, with all twelve installed together and one
  `pnpm plugin check --json` over the full house: 26 warnings, 0 of them hash or `uses-*` rows.
  14 are `deprecated:` by name: `recordActivity` (`@/plugins/api`, use `recordActivityAs`) in 8
  plugins (analytics, connectors, freeagent, global-search, inbox, web-knowledge, sso, sites) and
  `dispatchScheduled` (`@testkit/integration`, use `runCron`) in 6 (analytics, connectors,
  freeagent, guide, sso, sites). 12 are shape warnings that are not about compatibility (a plugin
  reading `env.AI` directly, a role compared by name, a deprecated member used in sites' own
  code). The 8 failures were all `migration`: the scratch host never ran `pnpm db:generate`,
  which `plugin add` tells the person to run; expected, and not a compatibility signal. Because
  no manifest has `hashes`, an unrecorded import would only warn; none was found.

**When it goes away.** Each warning class ends with that plugin's package major: the codemod
rewrites `uses` to package keys, `plugin export` records `hashes` and `hashesFrom`, the deprecated
members are replaced in the same commit, and from then a stale `uses` fails. The 82 import stubs
(and the deprecated rows) are removed in the first kit minor after the last plugin major, which
is the latest a tree plugin can still install.

### 3.4 Hashes in an app: the API table

To check by hash in an app, the app must carry the hashes. Proposed: `pnpm kit:manifest` also
writes `packages/kit-tools/api.json`, `{ format: 1, kit: { version }, rows: { "<package>/<subpath>#<name>": "<hash>" } }`,
listed in the kit's release manifest like any kit-tools file. Size, measured over
`docs/ledger/kit-*.json` on `f2dc2809`: 3,970 public rows; with the private rows their signatures
reference (followed through `refs`), 4,253 rows, about 262 KB. The kit's release manifest itself is
176 KB. The porting notes' `exports` rows (already written per release) classify every change, so
`kit:upgrade` and `plugin upgrade` read the notes between two versions from the release tree they
already fetch.

---

## Part 4. The codemod

### 4.1 What it does

`pnpm plugin convert <id> [--from <dir>]`, plan by default, `--apply` to write:

1. **Place files.** Shared tree → `src/contracts/`; web engine → `src/` (`index.ts` →
   `server.ts`, `db/schema/**` → `src/schema/**`); files matched by the manifest's
   `scaffold.files` → `scaffold/<their app path>`; engine tests → `tests/<project>/`; scaffold
   tests → `scaffold/apps/web/tests/plugins/<id>/…`; CLI → `src/cli/` or the scaffold; skills →
   `skills/`; the manifest → `plugin.json`.
2. **Rewrite imports** in every code file: the declared aliases to package subpaths (Part 3.2),
   the plugin's own cross-tree imports to relative paths on the same side, a scaffold file's
   import of the engine to the package subpath that exports it.
3. **Write `package.json`** (exports from what exists, dependencies from the manifest's
   `dependencies`, peers from the host's shared libraries the source imports, kit packages it
   imports as `workspace:*`), `tsconfig.json`, `registry.test-d.ts`, README stub.
4. **Report what is left for a person**, by category, with file and line.

### 4.2 Prototype results

`/tmp` scratch, prototype script over each plugin's tree at the commits above; nothing compiled
except where stated. "Rewritten" counts import specifiers rewritten mechanically; "unchanged" are
third-party specifiers; "left" are the ones the script could not settle.

| Plugin | Files placed (engine / scaffold / manifest / guidance) | Rewritten | Unchanged | Left | Left, by category |
|---|---|---|---|---|---|
| example-feature | 38 (25 / 12 / 1 / 0) | 133 | 33 | 16 | 14 app-written members, 2 engine→scaffold mounts |
| analytics | 93 (68 / 19 / 1 / 5) | 242 | 122 | 8 | 3 app-written, 2 mounts, 2 scaffold test → engine test helper, 1 stylesheet outside the plugin |
| connectors | 44 (30 / 10 / 1 / 3) | 151 | 34 | 10 | 6 app-written, 3 mounts, 1 crossing |
| freeagent | 47 (36 / 9 / 1 / 1) | 183 | 35 | 12 | 5 app-written, 2 mounts, 5 crossings |
| global-search | 47 (37 / 9 / 1 / 0) | 130 | 37 | 10 | 8 app-written, 2 mounts |
| guide | 50 (35 / 8 / 1 / 6) | 111 | 54 | 10 | 5 app-written, 2 mounts, 2 crossings, 1 host file |
| inbox | 34 (22 / 10 / 1 / 1) | 104 | 30 | 12 | 5 app-written, 2 mounts, 5 crossings |
| issue-reports | 26 (18 / 7 / 1 / 0) | 57 | 21 | 8 | 1 app-written, 2 mounts, 5 app agent contracts |
| m365 | 10 (9 / 0 / 1 / 0) | 16 | 5 | 0 | none |
| web-knowledge | 36 (27 / 8 / 1 / 0) | 93 | 17 | 3 | 1 app-written, 2 mounts |
| sso | 101 (85 / 15 / 1 / 0) | 274 | 79 | 43 | 12 app-written, 2 mounts, 6 crossings into engine test support, 23 test-time raw-text imports of files outside the plugin |
| sites | 437 (347 / 71 / 1 / 18) | 2,130 | 588 | 284 | 22 app-written, 2 mounts, 232 crossings (134 into non-entry server files, 21 into non-entry UI files, 77 into engine test support), 26 imports outside the plugin (20 from tests, 3 asset imports), 3 deep app imports, 2 app contract modules |

Read across: every file places mechanically by the manifest's own globs; of the specifiers that
are not third-party, between 86 % (sso) and 100 % (m365) rewrite mechanically, the median plugin
about 92 % (rewritten ÷ (rewritten + left)).
What is left falls into five categories, of which two are kit work (app-written members, Q4;
the mount inversion, Q3) and three are per-plugin (a crossing becomes an export on `./testing` or
`./public`, or the file moves across; an outside import becomes a package-local copy; a host file
stays in the scaffold).

### 4.3 Typecheck alone

The prototype then ran `tsc --noEmit -p packages/plugin-<id>` in a scratch workspace with the kit
packages present (`pnpm install --no-frozen-lockfile` there):

| Step | example-feature | analytics |
|---|---|---|
| package as first written | 78 errors | (not run) |
| + host shared libraries as peers, + `registry.test-d.ts` registering the plugin's own contract unit, its tables and the reached packages' config | **5** | **4** |

The residue is exactly the app-written members (`@/plugins/api`, `@/plugins/api/peers`) and, in
analytics, one stylesheet import needing a `*.css` module declaration. So once Q4 lands, both
packages typecheck alone; the registry file is the one new piece every plugin needs, and the
codemod can write it from the manifest. Two lessons: the first 78 errors were all of the classes
"undeclared peer" and "registry empty", none of them in the plugin's logic; and `scaffold/` must be
excluded from the package program (it compiles in the app, against the app's registry).

### 4.4 Dependencies without a catalog

What the plan's step 2 calls "on the kit's catalog" does not exist: the workspace has no pnpm
catalog. Instead (Q11): a plugin's third-party libraries are `dependencies` with ranges (analytics:
5, sites: 6, the rest 0 to 4); the libraries the host shares (`react`, `react-dom`,
`react-router`, `@tanstack/react-query`, `zod`, `drizzle-orm`, `hono`, `@heroicons/react`) are
`peerDependencies`, so one copy runs; kit packages are `workspace:*`. The plugin's release manifest
records the resolved versions; `kit:verify` reports drift and prints the pin command, as for kit
packages.

---

## Part 5. Engine and scaffold, per plugin

Sorted by each plugin's own `scaffold.files` globs, measured by `measure.mjs` over the trees above
(code files only: `.ts .tsx .mts .mjs .js .css`; a test is under `tests/` or named `.test.`; a route
file is non-test code containing `createRouter(` or `new Hono`; a page is under `ui/pages/`).

| Plugin | Files | Engine src (files / lines) | Scaffold src (files / lines) | Engine tests | Scaffold tests | Route files: scaffold / engine | Pages | Tables | Jobs | Tools | Crons |
|---|---|---|---|---|---|---|---|---|---|---|---|
| example-feature | 39 | 18 / 1,225 | 7 / 547 | 6 | 5 | 3 / 0 | 1 | 2 | 1 | 0 | 0 |
| analytics | 95 | 47 / 3,976 | 12 / 1,273 | 15 | 5 | 1 / 1 | 3 | 2 | 1 | 1 | 1 |
| connectors | 46 | 26 / 3,465 | 7 / 858 | 2 | 3 | 2 / 0 | 2 | 1 | 0 | 1 | 0 |
| freeagent | 49 | 29 / 4,213 | 7 / 585 | 5 | 2 | 2 / 0 | 2 | 2 | 6 | 1 | 0 |
| global-search | 49 | 29 / 3,205 | 5 / 572 | 6 | 4 | 1 / 0 | 2 | 0 | 0 | 0 | 0 |
| guide | 59 | 31 / 4,104 | 7 / 653 | 7 | 1 | 1 / 0 | 4 | 1 | 1 | 1 | 0 |
| inbox | 36 | 19 / 2,603 | 6 / 723 | 1 | 4 | 1 / 0 | 2 | 2 | 2 | 0 | 0 |
| issue-reports | 28 | 14 / 1,126 | 5 / 432 | 3 | 2 | 1 / 0 | 2 | 0 | 0 | 0 | 0 |
| m365 | 12 | 4 / 697 | 0 / 0 | 3 | 0 | 0 / 0 | 0 | 0 | 0 | 0 | 0 |
| web-knowledge | 38 | 23 / 1,458 | 5 / 367 | 2 | 3 | 1 / 0 | 1 | 0 | 2 | 0 | 0 |
| sso | 103 | 45 / 6,823 | 8 / 1,211 | 14 | 7 | 4 / 0 | 2 | 1 | 0 | 0 | 0 |
| sites | 441 | 280 / 62,539 | 37 / 3,605 | 61 | 33 | 29 / 1 | 7 | 30 | 0 | 1 | 0 |

(Jobs count `type: z.literal(` and are approximate; "Files" excludes upgrade notes.)

**The rule the split follows**: route handlers, pages, page routes and CLI commands, and the tests
of exactly those, are scaffold; everything they call is engine. Ten of twelve fit it already: the
scaffold is 13 % to 30 % of the source lines, thin handlers over engine services.

**Misfits**:

- **m365** has no scaffold at all (it extends connectors). Fine: engine-only plugins scaffold
  nothing, and its barrel lines point at the package.
- **analytics** has one engine route file (a protocol endpoint the engine owns, served under its
  own prefix). It stays engine: the engine may keep mounts that are protocol, not screens.
- **sso**: by its globs, 85 % of its lines are engine and all four route files are scaffold; its
  scaffold's tests reach into engine test support 6 times and read 23 files outside the plugin as
  raw text. A clean fit once those move to `./testing`.
- **sites**: two UI bundles (an admin bundle and a separate public site bundle), 30 tables, 30
  route files carrying 151 handlers, 29 of them sorted scaffold by its globs, but its scaffold
  imports non-entry engine files 155 times and engine test support 77 times. Its globs mark files
  scaffold that are not thin. It needs its own design of what the second bundle's entry is and
  which handlers are engine (Q17); the codemod alone would produce a package whose public API is
  most of its internals.

---

## Part 6. Plugin tooling after the move

### 6.1 Commands

| Command | Today (tree plugin) | After (package plugin) |
|---|---|---|
| `plugin add <id>[@ref]` | copies three trees, rewrites names, writes barrels, merges nothing | fetches the release tree, verifies it against its own `release.json`, checks compatibility (Part 3), copies `packages/plugin-<id>/` and the scaffold, writes the barrel lines, the lock row, the surface record, bindings in both tomls, skills; runs `pnpm install` |
| `plugin upgrade <id>` | replays a translated diff, `*.rej` on conflict | replaces the package (refused if patched: re-apply the patch after, or `kit:own … release` first), handles the scaffold per Part 1.4, reports upgraded code that runs (`runs-code.mjs`) |
| `plugin remove <id>` | deletes the trees | deletes the package, the scaffold files still at their shipped hash (changed ones listed and kept), barrel lines, lock row, surface record; tables are left for the person (as today) |
| `plugin list [--available]` | reads repo manifests | the same, reading `plugin.json`; shows package plugins and tree plugins side by side |
| `plugin check` | shape, uses, deprecated, hashes | adds the package rules (1.2), the API table (3.4), the lock row against `release.json` |
| `plugin export` | writes the manifest | writes `plugin.json` and `release.json` |
| `plugin convert <id>` | — | the codemod (Part 4) |

Tree plugins (old majors) keep working on kit 1.x until the stubs go: `plugin add` reads the old
manifest shape when there is no `package.json` in the release tree.

### 6.2 What it reuses from the 1.x upgrader

`release-tree.mjs` (fetch a tag into a temporary tree), `unified-diff.mjs` (the scaffold diff
written beside a changed file), the planning half of `upgrade-plan.mjs` (one plan, all checks,
then writes), `runs-code.mjs` (naming upgraded code that runs: tests, scripts, hooks, skills),
the path containment check. One code path for both, parameterised by "kit" or "plugin `<id>`".

### 6.3 The safety bar, the same as `kit:upgrade`'s

1. **Plan by default**; `--apply` writes.
2. **Every check before the first write**: the release verifies against its own manifest, the
   compatibility check passes, the target paths are inside the app, nothing it will replace is
   patched without a decision, the working tree is clean (or `--allow-dirty`).
3. **Undo is git's**: the plan prints `git checkout -- . && git clean -fd`.
4. **Containment**: every path written resolves inside the app root; a release that names
   `../` or an absolute path is refused.
5. **Upgraded code that runs is named** before `--apply` prompts, so a person reads what will
   execute on the next `pnpm test` or `pnpm dev`.
6. **Unsigned in 1.0**: the release is verified against its own manifest only, which catches a
   damaged or hand-edited tree, not a malicious author. Signing comes with the LTS work and adds a
   file, not a format change.

---

## Part 7. Barrels, default plugins, fresh clone, app-owned plugins

### 7.1 The six barrels

Stay six, generated, one line per plugin. Each line imports either the scaffold's assembly file
(when the plugin has one) or the package subpath:

| Barrel | Line imports |
|---|---|
| `apps/web/src/plugins/server.ts` | `./<id>/server` (scaffold assembly) or `@rocketflare/plugin-<id>/server` |
| `apps/web/src/plugins/ui.ts` | `./<id>/ui` or `@rocketflare/plugin-<id>/ui` |
| `apps/web/src/plugins/schema.ts` | `@rocketflare/plugin-<id>/schema` |
| `apps/web/src/plugins/worker-exports.ts` | `@rocketflare/plugin-<id>/worker` |
| `packages/shared/src/plugins/index.ts` | `@rocketflare/plugin-<id>/contracts` |
| `apps/cli/src/plugins/index.ts` | `./<id>/index` or `@rocketflare/plugin-<id>/cli` |

`app.ts` and its twins are untouched: they hold domains.

### 7.2 `defaultPlugins` and a fresh clone

`defaultPlugins` in `.rocketflare.json` keeps its meaning. Bootstrap step `6/10 plugins` runs
`plugin add` for each, which now writes a package and its scaffold. A fresh clone of an app that
already installed plugins has them committed (package, scaffold, lock row), so step 6 only
verifies (`kit:verify` covers plugin packages) and installs nothing.

### 7.3 App-owned plugins

A plugin an app wrote lives at `packages/plugin-<id>/` under the app's scope
(`@<app>/plugin-<id>`), has no `repo` and no `release.json`, is not in the lock, is unsealed (the
guard puts it in the open tier) and is wired by the same barrel lines. It follows every rule in
Part 1.2 and `plugin check` checks it, so it can be published later by adding a repository and
running `plugin export`. Its screens may sit in the package's own `scaffold/` or already in the
app; either works, because nothing upgrades it.

---

## Part 8. The two plugin repositories

### 8.1 Layout

```
plugins/<id>/            the package root (Part 1.1), byte-identical to packages/plugin-<id>/ in an app
plugins/<id>/docs/upgrades/  release notes, beside the package, not installed
CHANGELOG.md
scripts/release-plugin.mjs
.github/workflows/ci.yml, plugin-matrix.yml
```

The repository becomes a pnpm workspace over `plugins/*` for local development inside a kit host,
as plugin CI already does.

### 8.2 CI and release

- **`plugin-matrix.yml`** tests each plugin against the kit releases its API table admits: the
  newest kit, plus the oldest kit whose API table still carries every used member at its recorded
  hash or a compatible one. `minKit` stays as the readable floor in the summary; the hash check
  decides. The full-house job stays.
- **`release-plugin.mjs`** writes two kinds of note entry: an **engine** entry (an `exports` row
  per changed public member of the plugin, with `compatible`/`breaking`/`removed`/`deprecated`),
  and a **scaffold** entry (which scaffold files changed and what an app that changed them applies
  by hand). It runs `plugin export` so `plugin.json` and `release.json` are stamped with the
  version, and the tag gate checks the release manifest against the tree.
- **The plugin's own public API is ledgered**: `pnpm kit:ledger` runs over a plugin package as it
  does over a kit package, so a domain or another plugin that depends on it (m365 on connectors)
  is checked by hash too.

### 8.3 Old majors

A branch `<id>/3.x` (public) and `<id>/0.x` (commercial) per plugin, cut at its last tree release:
security fixes only, released with the same script in tree form, until the kit's 0.x maintenance
ends. `pnpm plugin list --available` shows both lines and which kit each needs.

### 8.4 The fork (to confirm with the owner)

The name translator that turns `@rocketflare` into the fork's scope is retired: a package keeps one
name in every app so it stays byte-identical and its release manifest verifies. That leaves the
fork two choices. If it keeps the `@rocketflare/kit-*` package names with the same public API, the
signature-hash check decides whether a plugin built against the kit also installs on the fork,
member by member, and one plugin build serves both. If its public API differs, it publishes its
own plugin builds under its own scope from the same sources, and the matrix runs them against the
fork. This document designs neither; the owner should choose before the first public plugin major.

---

## Part 9. Order, slices and proofs

| # | Slice | Size | Risk | Depends on | Runs beside | Proved by |
|---|---|---|---|---|---|---|
| P1 | Context forms of the 21 app-written members in kit-sdk (and kit-platform-cloudflare); the app's `@/plugins/api` re-exports them | M | M: touches hand-built contexts | — | P2, P3 | every app-written member has a kit-sdk form; the twelve plugins still pass under the old names |
| P2 | `withRoutes` / `withPages` assembly helpers; the example's engine stops importing its mounts | S | L | — | P1, P3 | the example installs with a scaffold assembly; its tests pass |
| P3 | Widen every `kit-` assumption (Part 2.4); `plugins` lock key; ownership ids `plugin-<id>`; `kit:verify` reads plugin release manifests | M | M: the 1.x upgrader's core | — | P1, P2 | fixture app with a `packages/plugin-orders` sealed package: verify clean, patch, eject, release, `kit:upgrade` keeps the lock row |
| P4 | API table generated by `kit:manifest`; `plugin check`/`add` compare by hash in an app; `hashesFrom` | S | L | — | P1–P3 | a fixture app (no `docs/ledger`) fails a plugin whose recorded hash names a removed member |
| P5 | `plugin convert` (the codemod), writes package.json, tsconfig, registry file | M | M | P1, P2 | P3, P4 | the example converts; its package typechecks alone with 0 errors |
| P6 | `plugin add|upgrade|remove|export` for package plugins (Part 6), on the upgrader's pieces | L | H: every write path | P3, P4 | P5 | scratch app: add, upgrade across a release with a scaffold change, remove, eject; each plan writes nothing |
| P7 | The example as `packages/plugin-example-feature`, its rows in the kit's release manifest; `kit:upgrade` upgrades it | S | L | P5, P6 | — | `pnpm gate` in the kit; a renamed copy verifies clean |
| P8 | **Kit 1.0.0 ships** P1–P7 with the stubs still in | — | — | P7 | — | owner go-ahead |
| P9 | sso 1.0.0 (commercial repo) | M | M | P8 | P10 | the plugin's own CI and a scratch app |
| P10 | analytics 4.0.0 | M | M: the protocol mount | P8 | P9 | as above, with the full house |
| P11 | The other eight public plugins (connectors before m365) | M each, S for m365 | L | P10 | each other | the matrix |
| P12 | sites 1.0.0, after its own public-API design | L | H | P9 | — | its own acceptance |
| P13 | First kit minor after the last plugin major: remove the 82 stubs and tree-plugin support | S | L | P11, P12 | — | the matrix with every plugin on its new major |

**Critical path**: P1 → P5 → P6 → P7 → P8. P3 and P4 run beside it.

**Inside the kit repository without the owner**: P1 to P7, the example plugin's package, the
fixtures and tests. **Needs the owner's go-ahead**: any push, kit 1.0.0, every plugin release,
anything in either plugin repository, the commercial repository above all.

**Phase acceptance.** In a renamed scratch app on kit 1.0.0: install the ten public plugins and
sso at their new majors (N = 11, sites when it is ready); `pnpm gate` passes; `kit:verify` is
clean over kit and plugin packages; upgrade one plugin across a release that changes one scaffold
file the app also changed (the file is left, its diff reported) while the package carries a
`kit:own patch` (refused until resolved, then re-applied); remove one plugin; eject one. Each step
planned first, and the plan writes nothing.

**Needs 1.0.0**: P1 to P7 and the formats of Part 2.7. **Can wait for 1.x**: every plugin major,
the matrix change, ledgering plugins' own public API, signing.

---

## Part 10. What the replant (B4) needs from B3

1. `plugin convert` in kit-tools, so the replant can turn an app-owned tree plugin into
   `packages/plugin-<id>` with its scaffold (Part 7.3), and report what is left by category.
2. The inventory of a copy's edits to plugin files, mapped to scaffold paths, so those edits are
   re-applied in the scaffold the copy now owns. Edits to engine files become a `kit:own
   plugin-<id> patch` or an eject, decided per plugin with the person.
3. `plugin add` at the new major taking over an installed tree plugin in place: same id, tables
   kept (prefixes do not change, so `db:generate` emits nothing), barrel lines rewritten, the
   surface record converted.
4. The lock's `plugins` key and the ownership ids, so the replanted app's first `kit:verify` is
   clean.
5. The API table, so the replant can tell before it starts which installed plugins have a major
   that fits kit 1.0.0 and which must stay tree plugins until theirs is out.

---

## What was not verified

- **The installs ran in a scratch clone of `f2dc2809`**, not in a renamed copy. All eleven
  published plugins plus the example installed together, each `plugin add --local` exiting 0
  (19 s to 113 s each); the full-house check is in Part 3.3. No migration was generated and no
  test or gate was run in that host.
- **The codemod is a prototype**: file placement and import rewriting were run on all twelve
  trees; the package was compiled alone only for example-feature and analytics. Nothing was run:
  no test, no build, no app consuming a converted package.
- **The `withRoutes` / `withPages` helpers do not exist.** That the inversion is two files per
  plugin is measured; that one helper shape fits all eleven is not.
- **The context forms of the 21 app-written members** are designed by name only. Whether each can
  be written from what the kit context carries today (rather than needing a new context field)
  was not checked member by member.
- **The API table size** was taken from the ledger as it stands; the closure through `refs` was
  followed by name, which may over-collect where two packages export one name.
- **The matrix change** (testing against the oldest kit whose API table admits a plugin) is a
  design; nobody has computed that range for any plugin.
- **The jobs column** counts `type: z.literal(`, which over- or under-counts where a plugin builds
  job types another way.
- **Nothing in either plugin repository was changed**, and the fork was not read.
- The scratch trees under `/tmp` were deleted after measuring.

---

## As built: P1, the context forms of the app-written members (`kit/b3-p1`, 2026-12-04)

**What was built.** Every member of a declared plugin entry that the APP defines (rather than
re-exports from a kit package) has a form in `@rocketflare/kit-sdk` that takes what it needs from
the context. The app's members keep their names and signatures and are now thin adapters over the
forms, each tagged `@deprecated Use \`<form>\` from \`@rocketflare/kit-sdk/<subpath>\`…`. The
example plugin imports none of them. `APP_WRITTEN_MEMBERS`
(`packages/kit-tools/src/plugins/internal/surface.mjs`) lists each with its form; `pnpm plugin
check` warns `<id>:app-written:<entry>:<symbol>` with the form as its `fix` (from the source, so a
copy with no ledger is told too; it replaces that member's `deprecated` warning); kit-only
`apps/web/tests/kit-only/plugin-app-written.test.ts` holds the list to the entries (a new
app-written member fails; each form must be a public kit-package export declared in a kit package;
each member with a form must be deprecated in the ledger). Proved to bite: appending one exported
function to `peers.ts` failed the first case naming `@/plugins/api/peers#newPeer`.

**Measured** (scanner over each plugin's source, every static and dynamic import of a declared
entry, classified with `createExportReader`: a member whose declaration is not under
`packages/kit-*`). Before this slice there were 26 such members, not 21: the design's 21 plus
`BindableAgent` (a type from `packages/shared`), `AllTables`, and `peers`/`ui` members it counted
separately. Import sites in the nine public plugins and the example (58 in all):

| Member | Defined in (app) | Closes over | Imported by (public plugins) |
|---|---|---|---|
| `toolCtx` | `plugins/api/index.ts` | app platform/units/contracts for a hand-built tool context | analytics, freeagent, guide, inbox, web-knowledge, example (1 each) |
| `agentCtx` | index.ts | the app's agent registry (loop admission of a hand-built context) | issue-reports 1, example 1 |
| `publicCtx` | index.ts | the app's platform | connectors 1, freeagent 1, example 2 |
| `memberCan` | index.ts | the app's platform | connectors 1, freeagent 1 |
| `identityFor` | index.ts | `units/sso.ts` (the app's SSO policy over its plugin list) | example 1 |
| `provisionFor` | index.ts | the app's platform for a hand-built context | example 2 (tests) |
| `ingestDocument` | index.ts | the app's platform | global-search 1 (test), inbox 1 |
| `ingestDocumentFile` | index.ts | the app's platform | inbox 1 |
| `deleteIngestedDocument` | index.ts | the app's platform | inbox 1 |
| `ingestPlatformDocument` | index.ts | the app's platform | guide 1 |
| `prunePlatformDocuments` | index.ts | the app's platform | guide 2 |
| `searchKnowledge` | index.ts | the app's platform (guide's `GuideSearchCtx` has none) | global-search 1, guide 1 |
| `chatModelAvailable` | index.ts | the app's platform | — |
| `listAgents` | index.ts | the app's agent registry | global-search 2 |
| `listBindableAgents` | index.ts | the app's agent registry | example 1 (test) |
| `createStepRealtimeFor` | index.ts | Cloudflare `env` → the app's realtime | — |
| `workflowCtx` | index.ts | Cloudflare step/env → the app's platform | — |
| `BindableAgent` | `packages/shared/src/ai/agents.ts` | (a type) | — |
| `extensions` | `plugins/api/peers.ts` | `serverUnits` (the barrel) | analytics, connectors, freeagent, global-search, inbox |
| `extensionSources` | peers.ts | `serverUnits` | analytics, connectors, global-search |
| `allTables` | peers.ts | the app's `@/db/schema` | analytics 1, connectors 3, freeagent 1, global-search 2, guide 1, inbox 2, example 7 |
| `AllTables` | peers.ts | (a type of the app's schema) | — |
| `uiExtensions` | `plugins/api/ui.ts` | the app's UI assembly | global-search 2 |
| `uiExtensionSources` | ui.ts | the app's UI assembly | global-search 2 |
| `navigationEntries` | ui.ts | the app's UI assembly | — |

m365 imports none. The commercial repository (counts only): one plugin imports 4 of these
members at 13 sites; the other imports 8 members at 23 static sites plus 5 dynamic imports of
`@/plugins/api` and `@/plugins/api/ui`. issue-reports also imports `@rocketflare/shared/ai/agents`
directly (an undeclared entry, out of this slice).

**Per member** — (a) a function of the context, (b) a context property, (c) not needed, (d) the
app's, received by injection:

- (a), same name, kit-sdk form already existed or was completed: `toolCtx`, `agentCtx` (`/ai`),
  `publicCtx`, `memberCan` (`/public`), `identityFor` (now asks the SSO policy of the request's own
  units, `evaluateSsoPolicyForAll`, so the app binds nothing), `provisionFor` (`/identity`), the
  five knowledge writes (`/knowledge`).
- (a), renamed from the unreleased `…With` forms: `searchKnowledge` (was `searchKnowledgeWith`),
  `chatModelAvailable` (was `chatModelAvailableWith`); both read `ctx.platform`.
- (a), new: `listAgents(ctx)` (replaces the unreleased `listAgentsIn(directory)`),
  `listBindableAgents(ctx, event)`, `extensions(ctx, key)`, `extensionSources(ctx, key)` (new
  subpath `/units`), `allTables(db)` (`/db`, `db._.fullSchema`).
- (a) on the UI: the hooks `useUiExtensions(key)` (existed in kit-ui), `useUiExtensionSources(key)`
  (new in kit-ui), both re-exported from `/ui-kit`; `navigationEntries` → the existing
  `useNavigationEntries()`.
- (b): `ToolCtx.platform` (`Pick<PluginPlatform, 'ai' | 'storage'>`), so a tool can call
  `searchKnowledge(ctx, …)`. `createStepRealtimeFor(env)` → the existing
  `stepRealtime(ctx.platform.realtime)`.
- (c): `BindableAgent` and `AllTables` are now pure re-exports of kit-sdk types, so no longer
  app-written.
- (d): `workflowCtx(step, env, config, logger)`, kept and not deprecated. A Workflow class is
  constructed by the platform outside any context; a sealed plugin exports a class factory taking
  the host, which its worker barrel line calls with the app's `kit` (as `createAgentRunWorkflow(kit)`
  does), and builds its context with `workflowCtxOn`.

**After this slice**: 22 app-written members remain on the surface, 21 deprecated adapters with a
form and `workflowCtx` (d). App-written members without a kit form: **1**, `workflowCtx`, for the
reason above.

**Behaviour the forms change (old names unchanged).** The kit-sdk `toolCtx` throws on a tool
context with no `platform`, `units` or `contracts` (naming `makeAgentToolContext`); the app's
deprecated `toolCtx` still fills them in, which web-knowledge's own test needs (it passes a literal
`{ db, cfg, env, scope }`). The kit-sdk `agentCtx` judges a context with no admission over
`ctx.units` (trifecta, autonomy, audit) and, with no units, refuses the loop as
`tool_loop_unadmitted`.

**New public names** (each one is the form of an app-written member): kit-sdk `/units`
`extensions`, `extensionSources`; `/db` `allTables`, `AllTables`; `/ai` `listBindableAgents`,
`BindableAgent` (type re-export), `ToolCtx.platform`; `/ui-kit` `useUiExtensions`,
`useUiExtensionSources`; kit-ui `useUiExtensionSources`. kit-tools internal: `APP_WRITTEN_MEMBERS`,
`appWrittenAdvice`.

**The example's engine files** (non-test, 21 files) import the app only through `@/plugins/api`
(25 import lines, 35 symbols, every one a re-export of a kit package), `@/plugins/api/ui` (3 lines:
`api`, `EmptyState`, `SectionPanel`, `SideNav`, `useAuth`, `usePermissions`, all kit-ui
re-exports), `@/plugins/api/ui-wiring` (3, a one-line stub over kit-sdk) and `@/db/schema/kit` (1,
a stub over kit-sdk's schema symbols). It imports kit-sdk directly at `/ai`, `/db`, `/identity`,
`/public`. Its cli twin imports only `@rocketflare/shared` and its declared `../api`/`./types`; its
shared twin only `zod`. `pnpm plugin check example-feature`: ok, 0 warnings.

**Numbers** (worktree `kit/b3-p1`):

- `pnpm gate` at `77278795`: exit 0 (web 6887 passed, 5 skipped; driver 2231 passed, 2 skipped;
  cli 283; evals 50; packages 20). `pnpm test api apps/web/src/plugins/example-feature/tests
  packages/kit-sdk/tests packages/kit-core/tests/api/{auth-sso-required,tenancy-single-identity}.test.ts`
  16 files, 208 passed; new `packages/kit-sdk/tests/api/context-forms.test.ts`
  6/6; `packages/kit-ui/tests/ui/kit-ui.test.tsx` 15/15; `plugin-uses-check.test.ts` 17/17 (2 new);
  `plugin-app-written.test.ts` 3/3. `kit:ledger --check`, `--registries`, `kit:boundaries`,
  `kit:thin-pages`, `plugin-api-doc --check`, `plugin check example-feature` (0 warnings),
  `gitleaks git`: all exit 0.
- Changed under the gate's eye: the deprecated `identityFor` keeps binding the app's
  `units/sso` at call time (two kit-core tests replace that module with fixture policies); the
  form asks the request's units. `allTables` takes `{ _: { fullSchema } }`, not `Database`, so
  it adds no wide-parameter carrier. The barrel no longer imports the agent registry (it reads
  `appUnits()`), so `agent-directory.test.ts` now allows no importer under `plugins/api/`.
  `codemod-b1.test.ts` lets the example name `@rocketflare/kit-sdk/*` and no other kit package.
- `release-check --unreleased --base kit/1.0-phase-a`: ok (fragment
  `docs/upgrades/unreleased/plugin-api-context-forms.md` added regardless).
- Scratch clones under `/tmp` with all nine public plugins installed from the plugins checkout
  (`plugin add <path> --apply --allow-dirty`, `db:generate` after each, as CI does): every add exited
  0 on both. `plugin check`, failures 0 on both; warnings before (`ed3bd072`) `deprecated` 10,
  `shape` 3; after (`77278795`) `app-written` 35, `deprecated` 10, `shape` 3. The 35 by plugin:
  global-search 8, inbox 6, connectors 5, freeagent 5, guide 5, analytics 4, issue-reports 1,
  web-knowledge 1, m365 0. `pnpm gate` in the after clone: 7261 passed, 4 failed, 7 skipped; the
  same 4 fail in the before clone (`ed3bd072`, the same nine plugins, run file by file): guide's
  `the cron task enqueues guide.sync and never syncs inline`, and kit-only `ai-units-removal`,
  `doc-references`, `example-recipes` (feature-knowledge recipe and a doc path, with plugins
  installed). None is caused by this slice. Both scratch databases were dropped by name and the
  clones deleted.

**What was not verified.**

- The commercial plugins were measured, not installed or run against this branch.
- No published plugin was moved to the forms; whether each one's own tests pass on the forms (as
  opposed to the deprecated adapters) is untested. guide's `GuideSearchCtx` has no `platform`, so
  guide must widen it before it can call `searchKnowledge(ctx, …)`.
- The scratch installs used the plugins checkout's working tree, not CI's pinned tags
  (analytics-v3.18.0, web-knowledge-v3.18.0). The before clone's full gate was not run, only
  the four files that failed after.
- `workflowCtx`'s class-factory route is described, not built: no plugin ships a Workflow class
  today.

## As built: P2, the assembly helpers (`kit/b3-p2`, 2026-12-04)

**What was built.** A plugin's scaffold now puts the plugin together; the engine imports none of
its routes or pages.

- `@rocketflare/kit-sdk/assembly` (`packages/kit-sdk/src/assembly.ts`, type-only imports, so it is
  light enough for the main bundle) exports four public names:
  - `withRoutes(engine, { mounts?, publicMounts?, extensions? })`: the server assembly. It must
    exist because the barrel needs one `ServerPlugin` and the engine may not import the routers.
  - `withPages(engineUi, { routes?, nav?, settingsTabs?, homeLinks?, homeCards?, header? })`: the UI
    assembly, for the same reason on the UI side. It is also re-exported from
    `@rocketflare/kit-sdk/ui-wiring`, because a UI assembly ships in the main bundle and may import
    only that module of the kit.
  - `PluginRoutes<S>` and `PluginPages`: the argument types, so a scaffold can build its mount or
    page lists in a separate constant and still have them checked.
  - `withRoutes` and `PluginRoutes` are also re-exported from the app's `@/plugins/api`, so a
    published plugin reaches them by its declared entry today (the plugin surface and
    `kit-boundaries.test.ts` require each public SDK module to be declared or barrel-reached).
- Both return the same `ServerPlugin` / `UiPlugin` the barrels list (the engine's own type, with
  the assembled slots typed as the unit types them). Lists are joined engine first. Settings-tab
  functions are joined into one, and `extensions` are joined key by key. A getter on either side
  stays a lazy, memoised getter (guide's `get mounts()`), and the engine's own getters are kept as
  getters.
- **Compile errors:** a missing mount (an empty `{}`), an authed prefix outside `/api/<id>`, a
  public prefix outside `/api/hooks/<id>`, a misspelt slot, and empty pages all fail to compile,
  each proved by an `@ts-expect-error` in `packages/kit-sdk/tests/config/assembly.test.ts`.
- **Errors when the unit is read:** the same namespace rules are checked again at load (for an id
  typed only as `string`), along with a prefix that both halves mount and a page path declared
  twice.
- **The manifest** gains `scaffold.assembly { server, ui, cli }`. The assembly files count as
  scaffold without a glob and are hashed. `plugin add`, `remove` and `check` derive the barrel
  line from them (`barrelTarget` in `plugin-lib.mjs`), so the server line becomes
  `import { xServer } from './x/server'`.
- **The old shape** (`scaffold.mounts`) loads unchanged. `plugin check` gives it one new warning,
  kind `no-assembly`, on the manifest, naming the mount files and the two assembly files to create.
  The new kind `assembly` warns on a declared assembly file that is missing or outside `paths`, on
  an unknown key, and on `mounts` declared beside an assembly.
- **The guard:** once a plugin declares `scaffold.assembly`, `units.mjs` FAILS
  (`engine-imports-scaffold`) any non-test engine file that imports a scaffold file of the same
  plugin. That runs in `plugin check` and in `apps/web/tests/config/units.test.ts`. The assembly
  is the one file allowed to import both halves. In that case the sort's own
  `engine-imports-scaffold` warning steps aside.
- **example-feature converted:**
  - `index.ts` is the engine (`exampleFeatureEngine`; it names no router).
  - `server.ts` is new and attaches the authed mount (with its `requireFeature` gate) and the
    public mount.
  - `ui/routes.ts` became `ui.ts` (`withPages`: the lazy page, the nav, the guard).
  - `ui/index.ts` became `ui/engine.ts` (`exampleFeatureUiEngine`: shared and query keys).
  - `api/mount.ts` was deleted.
  - The server barrel line imports `./example-feature/server`. The UI line is textually
    unchanged: `./example-feature/ui` now resolves to `ui.ts`.

**The sort, by rule** (what an engine takes from its routes and pages today):

| Kind | Side | Rule |
|---|---|---|
| authed router (`mounts` at `/api/<id>`) | scaffold | the app decides its product's routes |
| public router (`publicMounts` at `/api/hooks/<id>`) | scaffold | the same |
| a router whose paths an outside specification fixes (Cube API, SCIM, SAML) | engine | §8.12: a protocol, not a product choice; it stays in the engine's own `mounts` |
| page routes, nav, Home links, settings tabs | scaffold | they open scaffold pages |
| header items, Home cards | either | the component is often an engine block; joined engine first |
| `extensions` holding scaffold data (analytics' example dashboards) | scaffold | joined key by key |
| query keys, agent forms, jobs, tools, agents, grants, login methods, SSO policy | engine | not page wiring |
| CLI commands | scaffold, wholly | the CLI `index.ts` is itself the assembly; no helper |
| worker exports, schema, contracts | engine | imported by the barrels directly |

**How each of the other eleven plugins would be put together.** All nine public plugins share one
shape today: the engine `index.ts` imports `api/mount.ts` and `ui/index.ts` imports
`ui/routes.ts`. Converting each one means:

1. Move the mount tuples into `server.ts` (`withRoutes`), and `routes.ts`'s lists into `ui.ts`
   (`withPages`).
2. Rename `ui/index.ts` to `ui/engine.ts`.
3. Replace `scaffold.mounts` with `scaffold.assembly`.
4. Re-export.

Plugin by plugin:

- **analytics:** `withRoutes(engine, { mounts: [['/api/analytics', pagesRouter]], extensions:
  { dashboardTemplates } })`. `/cubejs-api` stays in the engine's `mounts`, and the helper puts the
  scaffold's mount after it. In `ui.ts`: routes, nav, homeLinks. `extensions` exists in
  `withRoutes` for this plugin alone.
- **connectors, freeagent:** one authed mount and one public mount; routes, nav and settingsTabs.
- **global-search:** one authed mount; routes and settingsTabs. Its `header` trigger is an engine
  component and stays in `ui/engine.ts`; the helper keeps it first.
- **guide:** its mount is a getter (`get mounts()`) because of a load-order cycle (`@/plugins/api`
  → app units → barrel). The getter moves into `server.ts` and the helper keeps it lazy. Its
  `header` items stay in the engine; routes, nav and homeLinks go in `ui.ts`.
- **inbox, issue-reports:** one authed mount; routes, nav and settingsTabs (inbox) or nav
  (issue-reports). issue-reports' prefix is a shared constant typed as a literal, so it passes the
  type.
- **web-knowledge:** one authed mount; `ui.ts` has only `settingsTabs` (its `routes` is `[]`
  today).
- **m365:** no scaffold and no mounts. It needs no assembly and gets no `no-assembly` warning.
- **The commercial identity plugin:** one authed mount (scaffold) and three public mounts. Two of
  those are standards-defined protocol endpoints with options: they stay engine mounts. The third
  goes in `server.ts`. Login methods and SSO policy are engine. Routes and settingsTabs go in
  `ui.ts`. Fits.
- **The commercial site builder:** one gated authed mount, routes and nav fit the helpers. Its
  slot for whole websites on their own hostnames and its second UI bundle are outside
  them, and its scaffold imports engine files past the entries about 155 times. It needs its own
  design (Q17) before it can be sealed. **The misfit.**

**Measured, with the commands.**

- `pnpm test config packages/kit-sdk/tests/config/assembly.test.ts`: 11 passed.
- `plugin-check-sort.test.ts`: 59 passed (6 new cases for the assembly shape, and the `no-assembly`
  warning pinned on the old fixture).
- `units-lib.test.ts`: 28 passed (4 new).
- `plugin-lib.test.ts`: 113 passed (3 new for `barrelTarget`). The real-barrel round trip now
  reads the subject's manifest.
- The example's own tests: config 116, api 56, ui 8; all passed.
- `pnpm gate`: green (verify, lint, typecheck, test, build). The web suite: 6912 passed, 5
  skipped; packages: 2233 passed, 2 skipped. Every check the brief lists after it passed.
- `pnpm plugin check example-feature`: 0 warnings.
- `plugin export example-feature --in-place`: 102 `uses`, 278 hashes, 13 scaffold hashes.
- The example's 18 engine source files import `@/…` 17 times: `@/plugins/api` 14,
  `@/db/schema/kit` 1, `@/plugins/api/ui-wiring` 1, `@/plugins/api/ui` 1 (an engine block). No
  engine file imports a scaffold file.
- **Mutation proofs** (each reverted):
  - An engine `index.ts` importing `./api/routes` makes `plugin check` fail with
    `engine-imports-scaffold`, and `units.test.ts` fail.
  - A runtime `hono` import in `ui/engine.ts` makes `plugins.test.ts` fail ("ships in the main
    bundle"). The UI-entry check now follows `scaffold.assembly.ui` and its relative imports.
- **Scratch clone** of this branch under `/tmp`, with analytics and web-knowledge installed from
  CI's pins (`analytics-v3.18.0`, `web-knowledge-v3.18.0`) as kit.yml's plugins job does:
  - Both adds exited 0, `db:generate` passed, `pnpm typecheck` passed.
  - The tests of the three plugin trees passed: api 22 files / 176 tests, ui 7 / 37, config 7 / 97.
    `units`, `plugins` and `plugin-ui-kit-graph` passed: 3 files, 106 tests.
  - `plugin check`: 11 warnings and no failures. Two are the new `no-assembly`, one per plugin.
    The rest are the existing `deprecated` and platform warnings.
  - The warning reads: "has its engine import its routes and pages (…/api/mount.ts,
    …/ui/routes.ts), so the engine cannot be sealed without them — turn the import around: create
    …/server.ts and …/ui.ts (…withRoutes… / …withPages…), declare them as "scaffold.assembly",
    take the routes and pages out of the engine and drop "scaffold.mounts"; the barrel lines then
    import the assembly. A plugin whose engine still holds ui/index.ts renames it first".
  - The scratch database (`rocketflare_test_1273feaf`) was dropped by name, and the clone was
    deleted.

**What was not verified.**

- No published or commercial plugin was converted; the walk-through above is a reading.
- The scratch clone ran the three plugin trees and the boundary tests, not the full gate with
  plugins installed.
- `plugin upgrade` across a change of shape (an installed old-shape plugin upgraded to an
  assembled release) was not exercised. `remove` handles both line forms, but `upgrade`'s barrel
  rewrite was not run against a real release.

**What later slices must know.**

- `ui.ts` and `ui/index.ts` normalise to the same module path in kit-tools, and TypeScript
  resolves `./ui` to `ui.ts`. So a plugin's engine UI half must not stay at `ui/index.ts` once it
  has an assembly. `ui/engine.ts` is the interim name until the engine moves into its package
  (P7); the scaffold paths `server.ts` and `ui.ts` stay stable.
- The barrel specifier now follows `scaffold.assembly`. P4 (packaging) and P3 (the upgrader and
  the rename) must read it rather than assume `./<id>`.
- **Edits made outside this slice's own files**, each kept small:
  - `packages/kit-tools/src/plugins/plugin-sort.mjs` (+`.d.mts`): the `assembly` and
    `no-assembly` kinds, `assemblyOf` / `assemblyFiles` / `hasAssembly`.
  - `plugin-shape.mjs`: the page loaders include `ui.ts`.
  - `internal/plugin-lib.mjs` (+`.d.mts`): `barrelTarget` and the optional manifest on the barrel
    functions.
  - `bin/plugin.mjs`: add, remove and check use `barrelTarget`.
  - `internal/units.mjs` (+`.d.mts`): the guard.
  - `packages/kit-testkit/src/fixtures/plugins.ts`: `@rocketflare/kit-sdk/ui-wiring` allowed in a
    UI entry.
  - `apps/web/tests/config/plugins.test.ts`: follows the UI assembly.
  - `packages/kit-ui/src/navigation/feature-guards.ts`: a comment's path only.

---

## As built: P4, the API table and the hash comparison in an app (`kit/b3-p4`, 2026-12-04)

**What was built.** `pnpm kit:ledger` also writes `packages/kit-tools/api.json` (`scripts/lib/ledger-api-table.mjs`), held by the
same `--check` in the Kit checks job, a sealed kit-tools file in `release.json`, and a generated file
to the guard (`api-table`, regenerated by `pnpm kit:upgrade`). Order: ledger → table (same run) →
`pnpm plugin export example-feature --in-place` → `pnpm kit:manifest`. One pure function,
`compareWithApiTable({ uses, hashes }, table)` in `packages/kit-tools/src/plugins/internal/api-table.mjs`
(kit-internal entry `@rocketflare/kit-tools/plugins/internal/api-table`), drives `plugin check`,
`add`, `upgrade` and `list`:

```js
compareWithApiTable(
  recorded: { uses?: Record<entry, name[]>, hashes?: Record<'entry#name', hash> } | null,
  table: ApiTable | null,            // parseApiTable(json, { kitVersion }) / readApiTable(root)
) → { status: 'compatible' | 'incompatible' | 'unknown', reason,
      removed: [{ kind: 'removed' | 'missing', key, entry, symbol, in?, use? }],
      changed: [{ kind: 'changed', key, entry, symbol, own: true, through }],
      warnings: [reaches-changed | deprecated | unrecorded | gone-refs] }
```

| Finding | `add` / `upgrade` | `check` |
|---|---|---|
| removed / missing member | exit 6 before any write, naming member, importing file:line, the way on; no flag passes it | fails `<id>:api-removed|api-missing:<entry>:<name>` |
| own signature hash differs | exit 6 unless `--accept-changed` | warns `hash-changed` |
| own hash same, a reached type changed | warns | warns `hash-reaches-changed` |
| deprecated (by name, hashes or not) | warns with the replacement (the kit-sdk form for an app-written member) | warns |
| no hashes recorded | by name, one note: record them with `pnpm plugin export <id>` | same |

`plugin export` records `hashes` and `hashesFrom` from the table by default (`--no-hashes` drops;
`--hashes` refuses where no table ships). `plugin list` shows `api fits` / `api: N removed, N
changed` / `api by name`. `scripts/plugin-api-range.mjs` (kit-only) gives the oldest/newest release
a plugin fits from the tables at the `X.Y.Z` tags (or `--table v=file`). No gate step was added:
`plugin check` already runs at the end of `add|upgrade --apply` and in plugin CI, and a broken
signature fails `pnpm gate`'s typecheck.

**The table, measured.** 5,305 members (3,333 plugin-entry rows, 1,972 public rows of the declared
packages kit-sdk, kit-contracts, kit-testkit and the CLI plugin API; 352 name only, composed in an
app file), 416 kit-internal `through` rows, 31 deprecated, 0 removed (no earlier table). **378,782
bytes**, 4,992 lines, 74,756 gzipped; the first flat rendering was 760,470. It is smaller because
entries are grouped, a hash-only row is its hash, a re-export points at the member it re-exports
(767), and 125 alias entries (an entry that re-exports a package entry whole) are one line each. The
design's 3,970 / 4,253 rows (262 KB) counted every kit package's public rows. The table counts only
the declared packages, plus every plugin-entry key as plugins spell it. **The suspected over-count is
fixed, not measured away.** A ref resolves by the declaration it stands for (the ledger's
`refOrigins`), never by name, so two `Options` types in two files stay apart. 20 reached
declarations have no ledger row and are dropped (counted in the run's line). A full `kit:ledger`
run takes about 25 s. The first lines:

```json
{
  "$purpose": "Every kit member a plugin may import, with its signature hash: read by `pnpm plugin check|add|upgrade|list` and `pnpm kit:upgrade`, …",
  "generatedBy": "node scripts/kit-ledger.mjs",
  "format": 1,
  "shapeVersion": 1,
  "members": {
    "'../api' (apps/cli/src/plugins/api.ts)": "@rocketflare/kit-cli/plugins/api",
    "'./types' (apps/cli/src/plugins/types.ts)": "@rocketflare/kit-cli/plugins/types",
    "@/db/schema/kit": "@rocketflare/kit-sdk/schema-symbols",
    "@/plugins/api": {
      "AbilityCheck": "@rocketflare/kit-sdk/auth#AbilityCheck",
      "AccessScope": "70bc20a28ac5",
```

Recorded hashes: example-feature 801 for its 100 uses (289 before, by the plugin-entries rows with
refs followed by name), global-search 692 for 65. That is the closure through `refs`: a context
type reaches hundreds of kit types. That is why a change only in a reached type warns rather than
refuses.

**Proofs.** Tests: `packages/kit-tools/tests/config/api-table.test.ts` (the reader, comparison,
messages, range, over fixture tables); kit-only `ledger-api-table.test.ts` (members, origin-exact
refs, aliases and pointers read back, two runs and reversed input give identical bytes, prior-table
carry, `staleOutputs` catches a stale table, the committed table covers the declared entries and
has no dangling ref), `plugin-api-range.test.ts`, and `plugin-uses-check.test.ts`: a fixture app
with no `docs/ledger` refuses a removed member at add (exit 6, also with `--accept-changed`), fails
it at check, warns on a deprecated one with its replacement, passes a clean one (`api fits`), and
compares a no-hash plugin by name with the export note. Scratch clone (base `93a44994` then
`4e6f982a`, the nine public plugins from the plugins checkout's working tree,
`db:generate` without a database): `plugin check` before, failures 0, warnings 48 (`app-written`
35, `deprecated` 10, `shape` 3); after, failures 0, warnings the same 48, and nine new notes, one
per plugin: `records no hashes, so its uses are compared by name only — record them with \`pnpm
plugin export <id>\``. Then global-search was exported with hashes into a scratch plugins clone as
3.15.1 (692 hashes, `hashesFrom` 0.52.3). In the scratch kit, `searchKnowledge` in
`apps/web/src/plugins/api/index.ts` gained a third parameter, and the table was regenerated.
`plugin check`: `warn: …global-search/plugin.json:81 global-search 3.15.0 uses
\`@/plugins/api#searchKnowledge\`, whose signature changed since the plugin was exported against
kit 0.52.3: its own signature — if the kit's release notes do not call the change compatible,
rebuild the plugin against this kit, run its tests, and re-export`. The command `plugin upgrade
global-search --rehearse <clone> --to global-search-v3.15.1` exited 6 with `error: global-search 3.15.1
does not fit this kit's API: ✖ … uses \`@/plugins/api#searchKnowledge\`, whose signature changed
… used in apps/web/src/plugins/global-search/providers/documents.ts:17. To go on: upgrade the
plugin … If the kit's release notes call the change compatible, re-run with \`--accept-changed\`` and
`Nothing written.` No scratch database was created; both clones were deleted.

**Found on the way.**

- `@/plugins/api/peers#allTables` hashes the app's whole schema. Regenerated in a host with plugins
  installed, its hash moves (the scratch upgrade also refused on it), and `--registries` does not
  catch it, because the fixture registry has no plugin tables. Harmless while only the kit
  regenerates the table and exports read the shipped one. The fix is to make it name-only (null),
  as the other composed members are, or to give it a kit-typed signature. For the owner.
- The add/upgrade deprecation line said `ingestDocument is deprecated — use ingestDocument`. It now
  names the kit-sdk form for an app-written member.
- `plugin list` columns overflow for a long `repo#subdir` source (before this slice too).
- The table keys bare `@rocketflare/shared` as `packages/shared/src`, as `canonicalSpecifier` does,
  kept for consistency.

**Behaviour changes for apps.** A deprecated member now warns in an app (before, only where the kit
ledger existed). `export` records hashes by default. `add`/`upgrade` refuse a changed own signature
without `--accept-changed`; the design's Q10 had changed hashes warn. Porting note
`docs/upgrades/unreleased/plugin-api-table.md`.

**What was not verified.**

- No release ships a table yet (0.52.3 has none), so the carry-forward of `since` / `removed` from
  a previous release's table at its tag ran only on fixtures, and `plugin-api-range.mjs --tags`
  found no table to read.
- No public plugin records hashes, so the range was computed for no real plugin. The scratch
  installs used the plugins checkout's working tree, not CI's pinned tags, and the scratch gate
  was not run.
- `kit:upgrade` against the target's table is P3's (`kit/b3-p3` stubs `compareWithApiTable`). It
  is not wired here.
- The commercial plugins were not installed.

---

## As built: P3, sealed plugin packages in the 1.x machinery (`kit/b3-p3`, 2026-12-04)

**What was built.** Releasing, verifying, owning and upgrading now treat
`packages/plugin-<id>/` as a sealed package beside `packages/kit-*`.

- **One rule.** The sealed-package folder and id are defined once, in
  `SEALED_PACKAGE_RE` and `sealedPackageOf`
  (`packages/kit-tools/src/upgrade/release-manifest.mjs`). Both are built from the two prefixes
  in `source-roots.mjs` `PACKAGE_KINDS`, and every other place now asks them. `packageKindOf`,
  `pluginIdOf` and `pluginPackageId` give the kind and the id.
- **Who seals a plugin folder.** `classifyPluginFolders` decides between three cases:
  - the kit's own, when the kit's `release.json` lists the folder (the vendored example);
  - sealed, when the folder has its own `release.json` or the lock has a row for it;
  - the app's own, when it has neither.

  Removing just one of the two (the manifest or the lock row) leaves the folder sealed.

**§2.4, the list actually changed.**

| File | Change |
|---|---|
| `release-manifest.mjs` | the one rule; `ownManifestOf` (each sealed package's own manifest is left out of its listing); the plugin manifest builder, reader and checker; the lock's `plugins` key (`buildLock`, `setLockPlugin`, `pluginLockRow`, `lockPatchedOf`); `setLockPackages` sends a plugin's patched digest to its row |
| `verify-lib.mjs` | checks each installed plugin package against its own manifest, and that manifest against the lock; new difference kinds; the app's own plugins are reported and not checked; `--json` adds `kind` and `plugins`; `--save` keeps the plugin rows and updates only their `patched` |
| `ownership.mjs` | `appPathProblem` refuses both kinds; `leftTheKit` counts kit packages only; `convertLocalEdits` uses `sealedPackageOf` |
| `own-lib.mjs` | `ctx.sealed[id]`, one view of a package for both kinds (its files, release label, version, problem); `--all eject` takes kit packages only; copy-out finds sealed imports by package name, not by the `@rocketflare/kit-` prefix |
| `upgrade-plan.mjs`, `upgrade-report.mjs`, `upgrade-run.mjs` | `planPlugins` runs before any package plan; the lock's `plugins` key is carried through; the tiers and the scaffold see plugin ids; the report gains an "Installed plugins" section |
| `release-tree.mjs` | `verifyReleaseTree` walks with `sealedPackageOf` and `ownManifestOf` |
| `gate/test-tiers.mjs` | `tieredPackages`: an app tiers its kit packages and its sealed plugin packages; the kit tiers every sealed folder; the include and skip forms are built per prefix (the kit's own written form is unchanged, 0 edits) |
| `setup/internal/rename-lib.mjs` | `SEALED_PACKAGE_PATH` comes from `SEALED_PACKAGE_RE` |
| `guard/kit-guard-lib.mjs`, `bin/guard.mjs` | the sealed tier is silent for the app's own plugin (`appOwned`, worked out lazily once per call); the session text names plugin packages |
| `scripts/release.mjs` (kit-only) | the untracked-file check covers `packages/plugin-*` too |
| `bin/own.mjs`, `bin/verify.mjs`, `bin/rename.mjs` | help and doc text |

**Stay kit-only, because they mean the kit's own packages:**

- `repository/kit-files.mjs`: it names the kit's modules.
- `scripts/release.mjs:253`: the kit's release cadence.
- `scripts/lib/test-homes.mjs` and `kit-actor-rule.mjs`: rules for the kit's own code.

**Already plugin-aware, unchanged:** `design/ui-lint.mjs:146` and the guard's sealed globs.

**Decisions taken here.**

- **The plugin release manifest** has the same format as the kit's, with `plugin: { id, name,
  version }` in place of `kit` and exactly one package.
  - It leaves itself out of its listing, as the kit's does. Its integrity is the lock's
    `plugins.<id>.manifest` hash.
  - Files under `scaffold/` are in the package's `files`, so they are sealed where they ship.
    They are also mapped in `scaffold` by app path, which is what `plugin add` lays out and what
    the lock row's scaffold-as-born records.
  - A scaffold path may not lie under `packages/` or be a record the app keeps.
- **The vendored example** is the kit's: its folder is checked against the kit's manifest under
  the lock's `packages`, and it gets no `plugins` row. This departs from §2.5, which says
  `kit:upgrade` "rewrites its row". Under this rule there is no row to rewrite: the example
  upgrades as a kit package.
- **`--all eject`** ejects kit packages only, and names the plugin packages that stay sealed.
  `leftTheKit` counts kit packages only.
  - Why: a plugin has its own author and its own release clock, so leaving the kit says nothing
    about it.
  - The guard still refuses edits to an installed plugin that has not been ejected, after the app
    leaves the kit; a guard test proves it.
- **The comparer.** `comparePluginWithKit(plugin, kit)` in
  `packages/kit-tools/src/upgrade/plugin-compat.mjs`.
  - The plugin argument is `{ id, package, version, uses, hashes, hashesFrom }`; the kit argument
    is `{ version, dir }`. It returns `{ status: compatible|incompatible|cannot-compare,
    members: [{ member, change: removed|breaking|changed }], reason }`.
  - It is injected as `planUpgrade`'s `comparePlugin`, and `runUpgrade` passes its option of the
    same name through. P4's merge replaces the stub's body and nothing else.
  - The stub answers `cannot-compare`. The plan and an apply both print that as a `warning:`
    line; it is never a refusal.
  - An ejected plugin is not compared.
- **Two new upgrade refusals:**
  - `plugin-incompatible`, with ways out: `pnpm plugin upgrade`, `kit:own plugin-<id> eject`,
    `pnpm plugin remove`;
  - `plugin-clash`, when the target release ships a package in a plugin's folder.

  Both are in `/rf-upgrade`'s table. `release-check --unreleased` asked for no porting note.
- **The lock stays `format: 1`.** An old reader keeps a key it does not know: `readRecord`
  accepts unknown keys, `buildLock` carries `extra`, and `setLockPackages` spreads the lock. A
  test proves it: a writer that knows only `packages` and `scaffold` keeps `plugins`.

**A real lock `plugins` row** (the fixture, `installPlugin`):

```json
"plugins": {
  "orders": {
    "version": "1.2.0",
    "source": { "repo": "https://example.test/plugins.git", "commit": "c0ffee1" },
    "manifest": "23d045fc97525ee1ee2550c13cca5ef3a3e9f6a116ca32ea6c47ae8e998da7b9",
    "shipped": "9c6d51346bc176f0e78452fa12b3e5b6adf4d9b7002abf372d579a66719c4d88",
    "scaffold": {
      "apps/web/src/plugins/orders/server.ts": "f2ddfda887f74dc14bcec962c70c7d8995670ca2d8d29dc5fa15228a6490ef32"
    }
  }
}
```

**Its `packages/plugin-orders/release.json`**, trimmed:

```json
{
  "$purpose": "This plugin release's package as it shipped, and the scaffold it lays into an app: read by `pnpm kit:verify` in every app that installs it. Generated: never edit it.",
  "format": 1, "hash": "sha256",
  "plugin": { "id": "orders", "name": "@rocketflare/plugin-orders", "version": "1.2.0" },
  "packages": { "plugin-orders": {
    "name": "@rocketflare/plugin-orders", "version": "1.2.0",
    "digest": "9c6d5134…4d88", "dependencies": {}, "devDependencies": {},
    "files": { "README.md": "23e4…", "package.json": "b843…", "plugin.json": "9423…",
               "scaffold/apps/web/src/plugins/orders/server.ts": "f2dd…",
               "src/server.ts": "588b…", "src/store.ts": "d0ff…", "tests/config/orders.test.ts": "1ae1…" } } },
  "scaffold": { "apps/web/src/plugins/orders/server.ts": "f2dd…" }
}
```

**The fixture scenarios, exact output.**

`kit:verify`, clean (exit 0):

```
kit:verify: clean, every kit package is release 1.0.0 and every plugin package its own release (plugin-orders 1.2.0) (14 files in 3 sealed packages, listed by git, 45 ms).
```

`kit:verify` after editing `packages/plugin-orders/src/server.ts` (exit 1):

```
kit:verify: 1 difference in 1 sealed package from release 1.0.0 (14 files in 3 sealed packages, listed by git, 44 ms).

plugin-orders (sealed, plugin orders 1.2.0)
  changed   packages/plugin-orders/src/server.ts
  plugin-orders is sealed: every app has the same bytes, and a plugin upgrade replaces it whole.
  First check whether a seam fits (docs/CONCEPTS.md §13). Then choose one:
    undo the edit: git checkout -- packages/plugin-orders
    copy the module into your app: pnpm kit:own plugin-orders/src/server.ts copy-out
    record a patch with a reason: pnpm kit:own plugin-orders patch --reason "…", then pnpm kit:own plugin-orders patch --save
    take the whole package as yours: pnpm kit:own plugin-orders eject --reason "…"
  A `pnpm kit:own` command prints its plan and writes nothing; add `--apply` to carry it out.
```

`kit:verify` with an app-written `packages/plugin-mine/` (exit 0):

```
kit:verify: clean, every kit package is release 1.0.0 and every plugin package its own release (plugin-orders 1.2.0) (14 files in 3 sealed packages, listed by git, 43 ms).

plugin-mine: the app's own plugin (no release manifest, no lock row), unsealed (not checked)
```

`kit:own --all eject --reason "…"`, the lines about plugins:

```
Every kit package is ejected, so this app has left the kit: nothing of the kit is sealed and no kit release is taken. The guard stops steering scaffold edits (it still refuses hand edits to generated files, and edits to an installed plugin package it has not ejected) and the update check stops offering releases; …
--all takes the kit's packages. The installed plugin packages stay sealed (plugin-orders): each is its own decision, `pnpm kit:own <plugin package> eject --reason "…"`.
```

`kit:own plugin-orders/src/server.ts copy-out`: the plan copies to
`apps/web/src/own/plugin-orders/server.ts` and points the scaffold's import at the copy (`1
import(s) of @rocketflare/plugin-orders/server now name the copy`).

`kit:upgrade --to 1.0.1 --apply` with the stub comparer: exit 0, and the plugin's bytes and its
lock row are unchanged byte for byte. It prints
`warning: orders: release 1.0.1 carries no API table, so the kit members plugin orders uses cannot be compared by signature hash`.

With an injected comparer answering `incompatible` (exit 1, snapshot and `git status` unchanged):

```
kit:upgrade: refused: plugin orders 1.2.0 uses kit members release 1.0.1 removed or changed incompatibly
  @rocketflare/kit-alpha/alpha#alpha1 (removed)
```

followed by the three ways out.

The guard, given real `PreToolUse` payloads:

- an edit to `packages/plugin-orders/src/server.ts` is denied every time. The reason says it is
  "part of the sealed plugin-orders package" and names `pnpm kit:own plugin-orders/src/server.ts
  copy-out`, `… plugin-orders patch --reason "…"` and `… plugin-orders eject --reason "…"`;
- an edit to its `release.json` is denied;
- the guard is silent for an ejected `plugin-billing`, and for the app's own `plugin-mine` (an
  existing file or a new one);
- Stop holds for a Bash change to the sealed plugin, naming `(kit-core, plugin-orders)`, and never
  for the other two;
- after leaving the kit, the sealed plugin is still denied.

**Tests.** `packages/kit-tools/tests/config/plugin-packages.test.ts` (16 tests) runs over one shared
fixture, `fixtures/plugin-package.ts`. It covers:

- the manifest's shape and the builder's refusals;
- verify: clean, tamper, the manifest edited to match, a missing folder or lock row, the app's
  own plugin;
- hostile manifests: `..`, absolute, a case twin, a scaffold `..`, a listed file through a
  symlink, the manifest itself a symlink;
- the patch round trip, copy-out, eject and re-seal, `--all`;
- format-1 tolerance;
- the rename rule;
- the upgrade keeping the row and the bytes; the injected refusal writing nothing; an ejected
  plugin not compared.

Elsewhere: `kit-guard-hook.test.ts` gained three tests, and `test-tiers.test.ts` gained one.

**Measured.** The slowest new test took 589 ms (the upgrade that keeps the row); every test is
under 600 ms. `kit:verify` took 45 ms over the fixture. The `config` project has 1,295 tests.

**Freezes at 1.0.0** (with §2.7):

- the plugin `release.json` shape: `format: 1`, a `plugin` key, exactly one package, and
  `scaffold` mapping app paths to hashes, the hashed files also listed under `scaffold/`;
- the lock row's fields: `version`, `source { repo, commit }`, `manifest`, `shipped`, `patched?`
  and `scaffold`;
- the ownership id `plugin-<id>` and the patch path `patches/plugin-<id>.patch`;
- the comparer's argument and result shapes;
- the report JSON's `plugins` entry: `{ id, package, version, status, members, reason }`;
- the refusal codes `plugin-incompatible` and `plugin-clash`.

**Uncertainties.**

- The comparer's `uses` and `hashes` keys are read from `plugin.json` as they stand. P4's API
  table may name members another way, and the stub cannot show a mismatch.
- `kit:verify`'s header line still says "from release 1.0.0" when the only difference is in a
  plugin package. The package line names the plugin's own release.
- A plugin package has no shipped-bytes mirror (`.upgrade/…` holds kit releases only). So
  `kit:own plugin-<id> release` recovers the shipped bytes from the tree, the saved patch or git
  only; with none of those it refuses.

**Not verified.**

- No real plugin release was built with `buildPluginRelease`: it ran only on the fixture.
- `plugin add` does not yet write the manifest or the row (P4/P6).
- The vendored example is still a tree plugin in this branch (P2 moves it), so "the kit's
  manifest lists the plugin folder" was proved on the fixture only.
- No copy was upgraded across a real kit release with a plugin installed; only the fixture's
  local kit releases were.

## As built: slow api tests (`kit/b3-slow`, 2026-12-04)

**What was found.** Every slow api test was busy, not idle, except three kinds of real waiting.
A request through the test app costs about 16 ms on a quiet machine: a fresh Postgres connection
(about 7 ms: the `HYPERDRIVE` stub hands postgres.js a direct URL, so every request forks a
backend, where Hyperdrive would hand out a pooled one), about six queries and about 5 ms of CPU.
The slow tests were matrices that sent 20 to 150 such requests or reads one after another.

- **A production defect, fixed.** Hono's `/x/*` also matches `/x`, and `apps/web/src/api/index.ts`
  registered each mount's middleware on both, so a request to a mount's own path (every list
  route) ran auth twice: 9 queries where 6 do (an API key: 17 where 10 do), and the unit door, the
  feature gate, a public mount's rate limit (`mountPublicRoutes`) and `/oauth/consent`'s limit
  twice. Now `${prefix}/*` alone; `tests/api/mount-middleware-once.test.ts` asks the router
  whether any middleware matches twice; porting note `mount-middleware-once.md`.
- **Real waiting, replaced by an injected limit** (the pattern `testing.md` names):
  `waitForDatabase(…, retryDelayMs)` and `applyDbRoles({ retryDelayMs })` (the retry tests slept
  5 s); `runStreamBody`'s `idleCapMs` (the idle-cap and heartbeat tests walked ~170 real polls to
  the 5-minute cap; now ~35). Both default to the production value.
- **The depth-limit test** drove nine full runs (about 65 queries and three connections each:
  claim, execute, finish, the subject nudges, the settled event, its delivery) from depth 0. It now
  seeds the settled event that started the chain at `RUN_FOLLOW_UP_MAX_DEPTH - 2` and drives two
  runs: the first starts its follow-up one deeper, the one at the limit starts nothing. Checked by
  mutation: `>=` changed to `>` in `startFollowUp` fails it. That depth 0 is where a chain starts
  is asserted by the first test of the file.
- **Matrices send independent work together**: `roles-surfaces` (`memberCan` reads the membership
  afresh per check: 144 serial reads a case), `rules-sql-agreement` and the roles conformance
  suite's D1 (one SQL read per role, action and subject), the owner-of-record and run-access pins
  (each case's requests act on rows of their own), `ai-routes-guards`' refusals, and the two
  "no limit without KV" tests. Seeds there are one insert per table.

**Measured** (vitest JSON reporter, `apps/web`, `vitest run --project api --project api-isolated
--project api-fixtures <files>`, the base and this branch run back to back). The ten touched files,
load 18 to 20: summed 141.9 s → 41.4 s, and the base TIMED OUT `roles-surfaces` "owner" (5 s);
the same case after: 665 ms. Again at load 15 to 18: 56.7 s → 33.5 s. Per test at load 18 to 20,
before → after: roles-surfaces owner 5003 → 665 ms, run-access-pins owner/cookie 3672 → 701,
owner-of-record owner/cookie 3478 → 329, depth limit 3348 → 692, idle cap 2922 → 219,
`applyDbRoles waits` 2578 → 253, `waitForDatabase rides out` 2050 → 43, ai-routes-guards dark
1323 → 171, rules-sql generated matrix 3 1372 → 44. Whole api project: 46 s wall, 299 s summed at
load 12 (base); the back-to-back pair at load 14 rising to 20 was 40 s / 304 s (base) and 49 s /
369 s (this branch) — the load rose during the second run, so that pair says nothing either way.

**Gates.** Three `pnpm gate` runs while the two other agents were gating: green at load 11 to 20;
red at load 17 rising to 39 (28 tests in nine files timed out in the same minute, among them a
case that takes 66 ms alone); green at load 19 to 35. A fourth, after the last two test changes, green at load 15 to 25. Every failed test, timed alone at load 22,
took 66 to 506 ms.

**What later slices must know.**

- The gate-2 stall is not explained: it hit every file at once; the Postgres log for that minute shows no connection refusal and no
  error beyond the suites' expected ones (lock waits are not logged). The best remaining lever is the connection per request: a
  local pooler in front of the test Postgres (what Hyperdrive is in production) for the
  `HYPERDRIVE` stub's URL. Not built: it is a compose, CI and porting change of its own.
- Not fixed, because the suite calls the host's own callbacks and running them concurrently would
  change what a host may assume: the roles conformance suite's D2 and D3 (one organisation per
  role, 0.5 to 2.5 s under load) and route conformance's X7.
- Still over 1 s under load 19, busy rather than idle: multi-step scenarios (knowledge extraction,
  MCP OAuth flows, agent replay, the example agents). A run costs about 65 queries: the subject
  nudge re-reads the run's audience (about four queries) on every state change, and budget and
  requester checks re-read the feature flags about six times a run. Reported, not changed.
- In `config` and `kit-only`, only the child-process tests are over 1 s (up to 11 s, under the
  20 s `PROCESS_TEST_TIMEOUT`), and in `ui` two first-in-file tests (1.5 s and 2 s at load 15,
  module import).

---

## As built: P5, `pnpm plugin convert` (`kit/b3-p5`, 2026-12-04)

**What was built.** `pnpm plugin convert <id> [--apply] [--scope @x] [--allow-dirty] [--json]
[--root <dir>]`: `packages/kit-tools/bin/plugin-convert.mjs`, reached from `bin/plugin.mjs` by one
dispatch line (`convert` runs the sibling as its own process). Rules in
`src/plugins/convert/rules.mjs`, the plan and the writes in `src/plugins/convert/plan.mjs`, the
parser-free names `bin/plugin.mjs` reads in `src/plugins/convert/places.mjs`, the specifier rewriter shared with the B1 codemod in `src/repository/specifiers.mjs`. The plan is
the default and writes nothing; every check (clashes, a write through a symlink, the package folder
already there, a dirty tree on `--apply`) runs before the first write; undo is git's. Exit 0 done ·
1 refused · 2 usage · 3 done with items left.

**Where files go.** The manifest → `plugin.json`; engine → `src/` (`index.ts` → `server.ts`,
`db/schema/` → `schema/`, `worker-exports.ts` → `worker.ts`, `ui/engine.ts` → `ui/index.ts` when a
UI assembly is declared, the shared tree → `contracts/`, the CLI tree → `cli/`, a root licence →
the package root); engine tests → `tests/<project>/` (CLI tests → `tests/cli/`); scaffold files
(the manifest's `scaffold.files|tests` and assembly) stay at their app paths and are copied to
`scaffold/<app path>`; the tree's root `CLAUDE.md`/`README.md` are folded into the README skeleton
as comments; declared skills are copied to `skills/<dir>/`. Written beside them: `package.json`
(`private`, `type: module`, `exports` for the subpaths present of `./server ./public ./ui
./ui/public ./ui/public-light ./contracts ./schema ./cli ./worker ./testing`, `typecheck`),
`tsconfig.json` (the base, `types: []`, `src/**` only), `README.md` (the seven kit headings,
`TODO(author)` lines), `CLAUDE.md` (`@README.md`), `src/registry.test-d.ts`, and `src/assets.d.ts`
when the engine carries a stylesheet or image.

**Imports.** Own files: engine↔engine and scaffold↔scaffold relative between the new places; a
scaffold file reaching an exported engine module → `<package>/<subpath>`. Host entries
(`@/plugins/api` and siblings, `@/db/schema/kit`, `@testkit/*`, `@rocketflare/shared/…`, the CLI's
`../api`): followed member by member through re-export chains to the declared kit package module,
one import line per target. App files outside the plugin that import a moved module are rewritten
too (`contract-builders.test.ts` for the example). Left, by kind, with file and line:
`app-written`, `engine-imports-scaffold`, `test-imports-scaffold`, `crossing`, `app-import`,
`not-allowed`, `other-plugin`, `host-file`, `namespace`, `outside`, `self-path`, `parse`,
`host-crossing` (`LEFT_KINDS` carries each one's fix).

**The manifest (Q5).** Drops `paths`, `anchor`, `subdir`, `registries`, `entries`, `coreEdits`,
`appOwned`, and `scaffold.hashes` / `scaffold.mounts`; adds `package` after `version`; `uses` is
measured on the written texts (`usesOfSources`, the function `usesOf` now wraps) and `hashes` /
`hashesFrom` come from the API table; `minKit` and the rest are kept; `dependencies` keeps its shape
and holds only the scaffold's libraries, by host package.

**Dependencies (Q11).** Host-shared libraries (`@heroicons/react`, `@tanstack/react-query`,
`drizzle-orm`, `hono`, `react`, `react-dom`, `react-router`, `zod`) are peers and dev
dependencies; other engine libraries ranged dependencies; test-only ones dev; kit packages
`workspace:*`; `@types/react(-dom)` with react; `typescript`; the registry's packages
(`kit-contracts`, `kit-core`, `kit-sdk`) as dev. Ranges from `apps/web`, `packages/shared`,
`apps/cli`, the root and the plugin manifest, else a kit package; two ranges or none are listed as
ambiguous (the plugin manifest's wins, then the web app's).

**Barrel and surface lines (the shape P6's `add` should write).** For the example:

```ts
// packages/shared/src/plugins/index.ts
import { exampleFeatureShared } from '@rocketflare/plugin-example-feature/contracts'
// apps/web/src/plugins/schema.ts
export * from '@rocketflare/plugin-example-feature/schema'
// apps/web/src/plugins/worker-exports.ts (a plugin with Worker classes)
export * from '@rocketflare/plugin-<id>/worker'
// server.ts / ui.ts / cli barrels: unchanged when the line names a scaffold file (the assembly,
// or a CLI tree that is all scaffold): import { exampleFeatureServer } from './example-feature/server'
// without an assembly: import { <id>Server } from '@rocketflare/plugin-<id>/server' (./ui, ./cli)
```

```json
{ "id": "example-feature", "kind": "plugin",
  "anchor": "packages/plugin-example-feature/plugin.json",
  "package": "@rocketflare/plugin-example-feature",
  "paths": ["packages/plugin-example-feature/**", "apps/web/src/plugins/example-feature/**",
            "apps/cli/src/plugins/example-feature/**", ".claude/skills/example-feature/**"],
  "registries": ["…the barrels that have a line, in BARRELS order"], "…": "everything else kept" }
```

The host `package.json`s that now import the package gain `"<package>": "workspace:*"`; in the kit
the three tsconfigs that include package tests gain the `plugin-*` globs (`test-tiers`).

**Alone.** A package typechecks without the app against `src/registry.test-d.ts`, which registers
`KitSchema & typeof tables` (`DatabaseRegistry`), `KitConfig` (`ConfigRegistry`) and its contract
unit (`KitRegistry.units`). `KitSchema` / `KitConfig` are new public types in
`@rocketflare/kit-sdk/types`. `@rocketflare/kit-sdk/knowledge` re-exports `defaultEntityResolver`,
`DEFAULT_RESOLVE_MIN_SCORE` and the entity-type types, which the example reached in kit-ai.

**`allTables`.** `composesTheApp(row, entryFiles)` (`scripts/lib/ledger-api-table.mjs`): a
plugin-entry row that would be hashed but whose `refOrigins` reach a file outside the kit packages
and the declared entry files is the app's composition, recorded with no hash
(`counts.composed`). Exactly one row: `@/plugins/api/peers#allTables`. Tested in
`apps/web/tests/kit-only/ledger-api-table.test.ts`.

**`plugin check` on a package.** Three reads of `bin/plugin.mjs` take `pluginSourceDirs(manifest)`
(`places.mjs`)
(the tool declarations, the server entry, the events' contracts), and `plugin-sort` treats a
manifest with `package` and no `paths` as having nothing outside its paths.

**Measured.** The example: 40 files placed (engine 18, engine tests 6, scaffold 7, scaffold tests 6,
manifest 1, guidance 1, skill 1), 103 imports rewritten, 18 already by package name, 25 unchanged,
34 third-party, 1 app file rewritten, 0 left; the package typechecks alone with 0 errors (about
1.5 s); `plugin check` clean; in a scratch clone the workspace typecheck and lint pass and its 77
tests pass (56 api, 8 ui, 13 config). Real plugins, from `~/work/rocketflare-plugins` at `1b28031`,
each in its own scratch clone and test database:

| Plugin | Placed (engine / tests / scaffold / scaffold tests / skills) | Rewritten · unchanged · third-party | Left, by kind | Alone, errors | Own tests, no hand edits |
|---|---|---|---|---|---|
| analytics | 93 (51 / 16 / 14 / 5 / 5) | 149 · 90 · 116 | 11: app-written 4, engine-imports-scaffold 2, crossing 2, self-path 2, outside 1 | 5 TS2307 | no: the app does not load (`./api/mount`); before: 156 of 158 passed |
| web-knowledge | 36 (24 / 2 / 5 / 3 / 0) | 52 · 41 · 17 | 3: engine-imports-scaffold 2, app-written 1 | 3 TS2307 | no, same cause |
| guide | 50 (27 / 7 / 7 / 1 / 6) | 58 · 46 · 45 (+1 app file) | 14: app-written 6, host-file 2, engine-imports-scaffold 2, crossing 2, self-path 2 | 7 TS2307, 1 TS2741, 1 TS7053 | no (5 ui and 1 config file's tests pass) |
| global-search | 47 (30 / 6 / 5 / 4 / 0) | 78 · 49 · 37 | 16: app-written 12, engine-imports-scaffold 2, app-import 2 | 7 TS2307, 4 TS7006, 1 TS7031 | no, same cause |

Every typecheck error is a left item or follows from one. None of the four has a `scaffold.assembly`
yet, so each engine still imports its routes and pages: that, and the app-written members, are what
the author does before the tests run.

**Decisions taken here (each one line to change).**

- Scaffold tests stay at their app path (`apps/web/src/plugins/<id>/tests/…`), where the web
  projects collect plugin tests, not the design's `apps/web/tests/plugins/<id>/`.
- `plugin.json` `dependencies` keeps its shape and lists only the scaffold's libraries.
- `convert` writes no `release.json`; `pnpm plugin export` does.
- `docs/plugins/<id>/` stays where it is, kept in `paths`.
- The scope defaults to `@rocketflare` (`--scope`).
- The registry file is `src/registry.test-d.ts`, inside `src/` so the package's own `tsconfig`
  includes it; the package's tests compile in the host, so `tsconfig.json` includes `src/**` only.
- The render tells the author to release the converted plugin as its next major.
- The default scope is the kit packages' own (`PACKAGE_SCOPE`), never a literal, so the rename's
  name guard holds.

**Not done, for P6/P7.** On the converted kit tree the config suite fails in eleven places that
know only tree plugins: `pluginRoots` in `plugin-lib.mjs` (the surface's anchor and paths),
`tests/config/plugins.test.ts` (three), `tests/config/shared-imports.test.ts` (a plugin package in
`packages/shared`), `tests/config/test-tiers.test.ts`, `plugin-lib.test.ts` (three end-to-end and
barrel cases) and `verify.test.ts` (`release.json` has no row for the package). `plugin
add|upgrade|remove` do not install a package yet.

---

## As built: P6, `pnpm plugin` for plugin packages (`kit/b3-p6`, 2026-12-04)

**What was built.** `pnpm plugin add|upgrade|remove|export|list|check` install and maintain a
plugin whose release is a sealed package. A source is one when its plugin folder holds
`plugin.json` beside `package.json` and no `rocketflare-plugin.json`. Tree plugins keep the bin's
own path, unchanged (their tests are untouched and green).

- **The library** is `packages/kit-tools/src/plugins/package/plugin-package.mjs` (private to
  kit-tools, so not under `internal/`; `plugins/` was at its folder limit, so it has its own
  sub-area). The bin only opens sources, prints the plan and runs it.
- **One implementation of each dangerous thing.** It reuses the upgrader's pieces, parameterised
  where they were kit-shaped. All the new parameters are optional; without them, behaviour is
  unchanged.
  - `extractTree`/`listTree` gained `prefix`/`into`: the plugin's folder is laid out as
    `packages/plugin-<id>/`.
  - `verifyReleaseTree` gained `read`/`label`/`ignore`. `ignore` excuses only an unlisted file.
  - `pluginLockRow` gained `scaffold`; `lockTextWithPlugin` is new.
  - `patchTarget`, `notWritable` and `writeEntry` are now exported.
- **The plan holds every write's bytes**, nothing written:
  - the package byte for byte;
  - the scaffold, translated and formatted as the rename formats the kit's;
  - the barrel lines;
  - the consumers' `package.json`;
  - the surface and the lock row.

  Each target is checked again on disk (`writeProblem`, `notWritable`, `ignoredWrites`, case twins
  through `onDiskPath`). `--apply` writes deletes first and records last, then runs install, the
  test tiers, the toml declarations (when declared), the unit doors, the API doc and `plugin check`.
- **Exit codes** (`exitOf`): 1 a release or path problem, 6 the API table, 7 a path already there.

**What was written in the proof (for reconciliation with P5):**

- Barrel lines:
  - `import { ordersShared } from '@rocketflare/plugin-orders/contracts'` plus the
    `SHARED_PLUGINS` entry;
  - `import { ordersServer } from '@rocketflare/plugin-orders/server'` plus the `SERVER_PLUGINS`
    entry.

  `schema`/`worker` become `export * from '@rocketflare/plugin-<id>/schema|worker'`. With a
  `scaffold.assembly` entry, the line names the assembly file (relative), as P5 writes it.
- Surface: `{ id, kind: 'plugin', label, anchor: 'packages/plugin-<id>/plugin.json', package:
  '@rocketflare/plugin-<id>', paths: ['packages/plugin-<id>/**', '<scaffold root>/**', …],
  registries (BARRELS order, shared first), source: { repo, subdir, version, commit }, installedAt,
  minKit, requires, history }`.
- Lock row `plugins.<id>`: `{ version, source: { repo, commit }, manifest, shipped, patched?,
  scaffold }`. `scaffold` holds the hash of each file as written in this app.

**Decisions taken here.**

- The lock row's `scaffold` records the bytes as born in this app (translated and formatted), as
  the kit's lock does. `remove` can then tell an untouched file offline. Two apps with different
  names therefore hold different maps for one release.
- **remove.** It deletes the package and the scaffold files still as born, unwires the plugin and
  drops the surface and the lock row. It leaves tables (it says so) and toml blocks (a live resource
  may hold data: the tree `remove`'s convention).
  - A file the app changed or added in the plugin's own folders is refused, naming it, unless
    `--force-app-owned`: a plugin folder with no surface fails the app's `kit-manifest` test (found
    by the proof).
  - The same flag is needed for a patched or ejected package (it also drops the patch and the
    ownership entry, leaving `ownership: {}`), and for the app's own plugin package.
- **App-owned plugin packages.** `pnpm plugin add packages/plugin-<id>` wires a package the app
  wrote. It has nothing to fetch or verify, `source.repo` is `'.'`, there is no lock row, and the
  guard leaves it alone (P3's rule). That is how one is created after `plugin convert` or by hand;
  there is no `plugin new`.
- **Tree → package major.** It is refused with the manual steps (remove, add the new major,
  `db:generate` expecting nothing, carry the edits into the scaffold or a patch). Porting a tree's
  edits into a sealed package has nowhere safe to put them.
- **Refused for a package:** `--local`, `--rehearse`, `--continue`, `--from`, `hostFiles`,
  `claudeHooks` and `coreEdits`.
- **`plugin export <dir> [--check]`.** It writes `plugin.json` `uses` (the kit package entries its
  code imports), `hashes` and `hashesFrom`, then `release.json` through `buildPluginRelease`.
  `--check` writes nothing and exits 1 when stale.
- **`plugin list`** gains a shape column (`package, sealed|patched|ejected|app's own`), only once a
  package is installed. `--available` reads both manifest shapes and marks `(package)`.
- **`plugin check`** holds a package to the package rules (`packageFindings`), its lock row against
  its `release.json`, its barrel lines, its requirements and the API table.

**Proof** (a renamed scratch copy cloned from this branch, as `kit.yml` makes one, with its own test
database; a plugin repository with `orders-v1.0.0/1.0.1/1.0.2` built with `plugin export`):

- add: the plan wrote nothing; `--apply`, then `kit:verify` clean and the gate green;
- the scaffold file edited and one engine line patched (`kit:own … patch`, `--save`);
- upgrade to 1.0.1: the patch was carried, the edited file left with its diff, the new scaffold
  file added; `kit:verify` clean, gate green;
- 1.0.2 rewrites the patched line: refused naming hunk 1, `git status` clean;
- remove: refused while patched; with `--force-app-owned`, gate green. The working tree then
  equals the copy as born (`git diff --stat <rename commit>` empty).

Two bugs found by the proof were fixed with tests:

- listed release notes were read as missing;
- the kept scaffold folder broke the app's gate.

**Not verified / left.**

- No real network fetch (a local repository through the same mirror code).
- Lockstep tags are read for a package only when they hold `rocketflare-plugin.json`.
- The kit repository has no lock, so a package added there gets no lock row (stated in the plan).
- `docs/plugins/<id>/**` is not in the surface `paths` (P5 lists it). This slice writes no host copy
  of the notes, so the path would name nothing.
- Left for P7, as P5 reported:
  - `pluginRoots` in `plugin-lib.mjs` (this slice's `check` branch does not reach it for a
    package);
  - `plugins.test.ts`, `test-tiers.test.ts`, `plugin-lib.test.ts` and `verify.test.ts` on a
    converted tree.
- Done here: `shared-imports.test.ts`.

## As built: review of the plugin tooling (`kit/b3-review`, 2026-12-04)

An attacking review of `pnpm plugin add|upgrade|remove` for plugin packages (P6), the plugin
halves of the release manifest, `kit:verify`, `kit:own` and the guard (P3), and the API
comparison (P4), on `kit/b3-review` from `58c296cb`. Material: forged plugin repositories under
`/tmp` (each release hashing as its own `release.json` says, so only the rules could refuse it), a
copy renamed as `kit.yml` makes one from this branch's base and one from `5fd437ba`, a SIGKILL
driver over `applyPackagePlan`, a guard probe sending real `PreToolUse` payloads, and the public
plugins at CI's pins (read only). Every fix has a test that fails before it:
`packages/kit-tools/tests/config/plugin-package-attacks.test.ts` (42 tests; 32 s for the file at
load 9.4, each test 0.45 to 0.9 s, every one building its own repository and app) and two cases in
`api-table.test.ts`.

**Verdict.** The P6 design holds where it was tested (plan first, the package byte for byte, git
as the undo, the upgrader's patch carrier), but a release could write outside the plugin. Before
this review a hostile or careless release could lay a GitHub workflow, a `.claude` hook, a script
or a file in a domain's folder; adopt and later delete an app file it shipped byte for byte; name
its package `react` or `@rocketflare/kit-core` and so take the place of a real dependency in every
consumer; and break out of a barrel import with a quote. All refused now. Trust stays where the
design put it: a release is its author's code (it runs in the Worker; its scaffold tests and its
`package.json` install scripts run on the developer's machine at the next `pnpm test` and at the
install `--apply` runs — pnpm runs a workspace package's `postinstall`, proved on the scratch copy),
and releases are unsigned.

**Findings.** "Fixed" names the commit.

| # | Severity | Attack | Finding | Disposition |
|---|---|---|---|---|
| 1 | damages a tree | 1 | the scaffold could land anywhere outside `packages/` the app had no file at: `.github/workflows/`, `.claude/hooks/`, `scripts/`, `apps/web/src/example-hr/`, another plugin's folder | fixed `3d73f92a`: `pluginScaffoldPathProblem`, three roots, in the manifest reader (add, upgrade, verify) and the builder |
| 2 | damages a tree | 1, 4 | a scaffold file byte-identical to an app file (`.gitignore`, `worker.ts`) was "already there" and recorded as born: `remove` deleted it, a later release could replace it | fixed `3d73f92a` (same rule) |
| 3 | damages a tree | 1 | `package.json` `name` unchecked: `react` or `@rocketflare/kit-core` became a `workspace:*` dependency shadowing the real one; a quote broke out of the barrel import | fixed `3d73f92a`: `@<scope>/plugin-<id>`, equal to `release.json`'s, not a workspace name or app dependency |
| 4 | damages a tree | 1 | `scaffold.assembly` unchecked: a path outside the folders, with a quote, with `..`, or not shipped went into a barrel line | fixed `3d73f92a` |
| 5 | wrong answer | 1 | a newline in a path or any manifest string forged plan lines | fixed `3d73f92a`: `repoPathProblem` refuses control characters (kit upgrade too: stricter only), manifest strings refused, scripts and dependency names quoted |
| 6 | wrong answer | 6 | a sealed plugin with `release.json` and its lock row both deleted read as the app's own, unchecked, and could then be edited unseen | fixed `3d73f92a`: a surface recording it installed from a release seals it (`classifyPluginFolders`); verify says what is gone. Asked without kit ids (guard, tiers), the kit's own plugin folder is now the kit's, not the app's |
| 7 | wrong answer | 7 | a kit subpath a plugin uses that the API table lacks was passed over; a release's `uses` was trusted though its code imported more | fixed `3d73f92a`: members of a missing subpath are `missing`; another kit package is `outside-api` (warn); add, upgrade and check compare what the code imports |
| 8 | wrong answer | 3 | a patch was carried from whatever the recorded commit fetched, unchecked against the installed release | fixed `3d73f92a`: the base must hash as the lock row records |
| 9 | frozen-format risk | 9 | `plugin.json` had no format: a later manifest needing new semantics would be misread | fixed `3d73f92a`: `format` optional, 1, a newer one refused |
| 10 | frozen-format risk | 9 | a later release adding a signature file inside the plugin folder would be refused by 1.0.0 (an unlisted file is "extra"); a new export subpath failed `plugin check` | fixed (this entry's commit): `signatures/` beside the package is excused and never installed; an unknown subpath warns |
| 11 | usability | 1 | the plan did not say a release is code that runs, showed no script and no third-party dependency | fixed `3d73f92a` |
| 12 | usability | 5 | `remove` deleted git-ignored files in the package folder without listing them | fixed `3d73f92a`: listed |
| 13 | usability | 1 | a release refused for a rule was said not to match its own `release.json` | fixed `9947f4eb` |
| 14 | usability | tree → package | the refusal's first step was wrong, and the person was told nothing of what they had changed | fixed `9947f4eb` (below) |
| 15 | wrong answer | 7 | two derivations of `uses` disagree: `plugin export <dir>` counts `@<scope>/kit-*` specifiers only (not the aliases a converted package may still import); `plugin convert` (`usesOfSources`) counts declared entries and leaves out `@rocketflare/kit-testkit/*` | left, for the owner: pick one; the checks here use convert's |
| 16 | usability | 7 | `--accept-changed` accepts every changed member, not the ones a person read about | left: a CLI change for the owner (recommend `--accept-changed=<member,…>`) |
| 17 | usability | 2 | two plugin commands at once on one checkout are not locked against each other (each checks a clean tree just before its first write) | left, said in CONCEPTS |
| 18 | usability | 1 | toml binding names are validated by `provision declarations`, which runs after the files are written (git undoes them; the run stops) | left |
| 19 | usability | 4 | a skill directory of plugin `orders` may be `orders-x`, plugin `orders-x`'s own name: path-taken refuses an overwrite, `remove` deletes only as-born files, so no damage | left |

**Held, with the command and the result.**

- *Writes and undo* (item 2). In every plan function the last refusal (`finishWrites`' path,
  writability and ignored checks) precedes the first write; `applyPackagePlan` re-checks a clean
  tree, then writes deletes first, records last. SIGKILL after write N on the renamed copy
  (`node killer.mjs <app> add|upgrade|remove N`, the library with the real Biome formatter): add
  after writes 0, 1, 3, 6, 9, 12 of 15; upgrade 1.0.0 → 1.0.1 after 0, 1, 2, 4, 6, 8 of 10; remove
  after 0, 1, 2, 4, 6, 8 of 15; each followed by `git checkout -- . && git clean -fd`:
  `git status` empty and `kit:verify` exit 0 every time. Not undone by git, and said by the undo
  line: `node_modules`, the mirror, a migrated database; also a workspace package's `postinstall`
  side effects.
- *Patches across a plugin release* (item 3): a hunk whose context the release repeats above it
  lands on its own lines; a patch to a file the release deleted refuses naming it; a hand-edited
  patch adding `packages/plugin-orders/../../apps/web/src/evil.ts` refuses with nothing written; a
  copied-out module whose original changed is named with its diff.
- *Remove* keeps every other plugin's lock row, other `ownership` records and `defaultPlugins`
  (tested). On the renamed copy, add then remove of a real package left the tree equal to the copy
  as born (`git diff HEAD~1 --stat` empty, `biome.json`'s skip list restored by the tiers step).
- *`kit:verify`* on the scratch copy: an ignored `server.js` beside `server.ts` → `extra`; a
  symlink in place of a file → `changed`; a second `packages/plugin-evil` with a copied
  `release.json` and no lock row → `bad`; a lock row with the manifest deleted → fails (new test);
  the manifest with the lock row deleted → fails (new test). A mode change is clean (known: no
  `modes` in `release.json`).
- *Guard* (`guard-probe.mjs`, real payloads): Edit, Write, MultiEdit and NotebookEdit on the
  plugin package are denied through `apps/../`, `Packages/Plugin-Orders`, a symlink from the app,
  a new file, `release.json` and the package's `scaffold/`; the laid-out scaffold is silent; the
  lock is denied.
- *Tree plugins unharmed* (item 8): analytics `analytics-v3.18.0` and web-knowledge
  `web-knowledge-v3.17.0` from the plugins checkout on a renamed copy of `5fd437ba` and one of this
  branch: add (plan and apply), check, upgrade web-knowledge to 3.18.0 (plan and apply, with
  `--rehearse`, since the mirror's recorded repo is the GitHub URL), and remove (plan and apply)
  printed the same output once paths and timings were normalised (0 differing lines in 13 of 13
  captures; `tools/tree-run.sh`, `tree-up.sh`), and the working trees after the upgrade were equal.
  `check` exits 1 on both for the migrations the scratch never generated.

**Tree → package major.** Designed: `plugin upgrade <id> --to <package major>` as one plan that
removes the tree exactly as `plugin remove` would, installs the package, reports the app's
changes and asserts `db:generate`. Not built as one plan, for a reason that is structural: the tree
`remove` checks and writes as it goes (it is not a plan), and `planPackageAdd` decides path-taken,
barrels and dependencies from the disk as it is, so the add cannot be planned until the tree is
gone without simulating the removal. Making both halves one plan whose every check precedes its
first write means turning the tree `remove` into a planner first. Built instead (`9947f4eb`), read
only, inside the refusal: every file of the tree's three folders the app changed, added or
deleted since the recorded commit (compared with that release in the app's names, through the
same `materialise` and Biome pass `add` used), each diff written under
`.upgrade/plugins/<id>/to-package/`, each file's home (`packageHomeOf`: the same scaffold path, the
engine file to patch under `packages/plugin-<id>/src/`, or by name), and the tables: the same names
mean `db:generate` should emit nothing for them (by name only; it says so). Proved end to end: a
package major of web-knowledge made with `plugin convert` and `plugin export` in a scratch clone of
the plugins repository, tagged `web-knowledge-v4.0.0`; on a copy with web-knowledge 3.17.0 installed
as a tree, one file edited and one added, the refusal listed exactly those two (the edited one with
its engine home) and the table; following its steps, `remove --apply` then `add --apply` from the
scratch tag ended with `plugin check` passing.

**What 1.0.0's code requires of every later plugin release** (and what a later 1.x release can add):

1. Tags `<id>-vX.Y.Z` (or lockstep `X.Y.Z`) that never move; the plugin folder at the recorded
   `subdir`, holding `package.json` and `plugin.json` and no `rocketflare-plugin.json`.
2. `release.json`: `format` 1 (a newer one is refused), `hash` `sha256`, `plugin { id, name,
   version }`, `packages` holding exactly `plugin-<id>` with `name`, `version`, `digest` (of its
   `files`), `files` (plain paths, no case twins), and `scaffold` mapping each `scaffold/` file's
   app path, under the three folders, to its hash. Nothing in the folder unlisted except
   `docs/upgrades/` and `signatures/`. No symlink. Unknown top-level keys are ignored.
3. `package.json`: `name` `@<scope>/plugin-<id>` equal to `release.json`'s, `version` equal,
   `exports` from `./server`, `./public`, `./ui`, `./ui/public`, `./ui/public-light`, `./contracts`,
   `./schema`, `./cli`, `./worker`, `./testing` (another subpath warns and is not wired).
4. `plugin.json`: `id`, `version` equal to the release's when present, `format` absent or 1, no
   `claudeHooks`, `hostFiles` or `coreEdits`, skills named `<id>` or `<id>-…`, assembly files plain
   `.ts`/`.tsx` paths the release ships in its folders, no control character anywhere. Unknown keys
   are ignored, so a later key that 1.0.0 may safely ignore is optional; one it may not ignore needs
   `format: 2`.
5. The barrel specifiers `<name>/<subpath>` and the export names `<camelId>Server|Ui|Shared|Cli`.
6. The lock row's `version`, `source { repo, commit }`, `manifest`, `shipped`, `patched`,
   `scaffold`; the surface's `package`, `appOwned`, `source.repo` (`.` for the app's own).
7. Exit codes 1, 6 (API), 7 (a path there); the plan's JSON (`format` 1; this review added the key
   `packageDependencies`).

Signing (dropped, owner 2026-12-05): a `signatures/` folder beside the package (excused now). A ledger of the plugin's
own public API: a file listed in `release.json` like any other. Tree → package: the refusal above,
until the tree `remove` is a planner.

**Owner's decisions.**

- Finding 15: one definition of `uses` for a plugin package (recommend `usesOfSources`, what
  `convert` writes, extended to the package specifiers `plugin export` sees).
- Finding 16: scope `--accept-changed` to named members.
- Whether to build the one-step tree → package upgrade (needs the tree `remove` as a planner).
- The scaffold's three folders are now a rule a release cannot pass: a plugin that wants to ship a
  host file elsewhere (the guide's generated `@/host/guide/…`) cannot until the rule grows.

**Files outside this slice.** `src/repository/repo-paths.mjs` (control characters, shared with the
kit upgrade: stricter only); `src/upgrade/release-manifest.mjs` (`pluginScaffoldRoots`,
`pluginScaffoldPathProblem`; `classifyPluginFolders` reads the surfaces and the kit's ids);
`src/upgrade/verify-lib.mjs` (one message); `src/plugins/internal/api-table.mjs`; `docs/CONCEPTS.md`;
the porting note `plugin-packages-hardened.md`. No file of the example plugin was touched; `kit/b3-p7`
should know that the guard and the tiers now read the kit's release manifest for its ids.

**Not attacked.** A real network fetch (local repositories only); the commercial plugins; Windows
paths; a database: `db:generate` after a move was not run against one; a plugin with bindings
through `provision declarations`; `kit:upgrade` with an incompatible plugin package installed
(P3's tests cover the refusal before any write; not re-run here); `plugin list --available` and
`export` beyond the refusal paths named above.

---

## As built: P7, the example as a plugin package (`kit/b3-p7`, 2026-12-04)

**What was built.** `example-feature` is `packages/plugin-example-feature/`
(`@rocketflare/plugin-example-feature`), converted with `pnpm plugin convert example-feature
--apply` and finished by hand as the model a plugin author copies. Its scaffold stays at its app
paths (`apps/web/src/plugins/example-feature/`, `apps/cli/src/plugins/example-feature/`), the same
bytes as the package's `scaffold/`; its skill is installed at `.claude/skills/example-feature/`,
the same bytes as `skills/example-feature/`. `packages/shared/src/plugins/example-feature/` is gone.

- **Sealed by the kit (P3's decision, kept).** The kit's `release.json` lists the package; it has
  no `release.json` of its own (`plugin export` writes none for a package the kit's manifest lists)
  and no lock `plugins` row. In a copy the lock holds it under `packages` and its scaffold under
  `scaffold`, as born. `kit:verify`, `kit:own plugin-example-feature patch|eject|release`, the test
  tiers and the guard treat it as a kit package (`classifyPluginFolders` defaults its kit ids to
  the kit's manifest). `plugin upgrade example-feature` defers to `kit:upgrade`.
- **Its version is the kit's.** `package.json`, `plugin.json` and the surface's `source.version`
  are `0.52.3`. `kit:release` now stamps every package the kit's release manifest lists (B2 said it
  did; it did not), the example's `plugin.json` and its surface version included.
- **The README** is the plugin README's shape (`README_HEADINGS`, no `TODO(author)`), with the
  slot map from the old `CLAUDE.md` folded in. `plugin.json` carries `format: 1`.
- **Layout.** No `LAYOUT` entry: `scripts/lib/kit-layout.mjs` is the kit packages' layering and
  their 0.x placement history; a plugin package has its own fixed shape (Part 1.1), checked by
  `packageFindings` (`plugin check`) and, for this one, by `reference-plugin-manifest.test.ts`.
- **Removable from a copy.** `plugin remove example-feature` (and `pnpm examples remove`) reads the
  scaffold and skill as born from the lock's kit half and drops its package row and scaffold rows.
  `kit:verify` does not ask for a kit plugin package whose plugin the app removed, and
  `kit:upgrade` does not bring it back (`kitPluginRemoved`).

**The eleven tree-only assumptions P5 listed, and two more found here.**

| Where | Widened how |
|---|---|
| `pluginRoots` (`plugin-lib.mjs`) | `pluginRootsOf(manifest, id)`: a package surface's roots are `packagePluginRoots` (the package, the three scaffold folders, `docs/plugins/<id>/`) |
| `plugins.test.ts` events | the plugin's anchor from `installedPluginAnchors` (testkit), either shape |
| `plugins.test.ts` UI entry | the same, and `@<scope>/plugin-<id>/ui|contracts` allowed in a UI entry |
| `plugins.test.ts` entries | a package's entries are its `PLUGIN_SUBPATHS` files; new cases for an assembly importing its package and for the registry file |
| `shared-imports.test.ts` | done by P6 |
| `test-tiers.test.ts` | counts `kit-*` and `plugin-*` packages |
| `plugin-lib.test.ts` end to end | a package subject is released by copying it and `plugin export <dir>`, re-badged in its package layout, added with `plugin add <dir>` |
| `plugin-lib.test.ts` barrel round trip | `packageBarrelKinds`/`packageBarrelView` for a package |
| `plugin-lib.test.ts` schema module | the barrel view per shape |
| `verify.test.ts` | nothing to change: the kit's manifest has the row |
| `kit-boundaries` | a package's `src/registry.test-d.ts` may type-import the registry modules it augments (also in `plugin check`) |
| found: `readPluginDevs` | reads `packages/plugin-*/plugin.json` beside the trees |
| found: `pluginBindings` | the same |

**Convert and add record one surface.** `packageSurfacePaths(id, appPaths)` (convert's places)
is the one rule both call: the package, each scaffold folder that holds a file, the skill
folders, `docs/plugins/<id>/**` only when it holds files. `uses` has one definition too:
`usesOfSources(sources, { packages: true })` records every kit package import as written, the
test kit's included; `plugin export` (`packageUses`) and `plugin convert` both ask it. Held by
kit-only `plugin-convert.test.ts` (the example, re-badged and exported, planned with
`plugin add --json`: the same anchor, package, paths and barrels) and by a convert fixture test
(convert's recorded `uses` equals `packageUses` of the package it writes).

**Numbers.** Gate before (`58c296cb`): web 7037 passed, 5 skipped; driver 2240, 2 skipped; cli
283; evals 50; packages 20; package tests 12. After (`01ec0c61` plus this entry): web 7050
passed, 5 skipped; driver 2240, 2 skipped; cli 283; evals 50; packages 20; package tests 13.

**Proof** (a renamed scratch copy cloned from `01ec0c61`, as `kit.yml` makes one, its own test
database dropped by name):

- as born: the package's bytes and name unchanged, the scaffold kept its package imports,
  `kit:verify` clean (13 sealed packages), lock with 13 packages and 14 example scaffold rows,
  gate green (the scaffold tests run, the package's do not);
- `kit:own plugin-example-feature patch`, an edit, `--save`: verify clean, typecheck and the
  package's api tests green; `release --discard`: the tree equals the copy as born;
- `pnpm examples remove --all --apply`, `db:generate` (drops exactly the three example tables):
  verify clean over 12 packages, `examples remove --all` lists nothing, gate green;
- `kit:own --all eject --apply` (the example included): verify says the app has left the kit,
  gate green with every package's tests over the copy.

**Not verified.** `kit:upgrade` of a real copy across a release that changes the example (fixture
test only); the CI plugins job with this branch; the published and commercial plugins against
the widened readers. The scratch copy's one test database carried the examples-removed migration
into the eject run, which failed until it was dropped: the per-checkout database does not follow
branch switches.

**For the owner.** P1's three deprecated adapters only the example used (`identityFor`,
`provisionFor`, `listBindableAgents` in `@/plugins/api`) are kept: kit tests drive them and a
published or private plugin may import them; they go with the other stubs (P13). `plugin check
<id>` ignores the id and reports every installed plugin; it is not wrong (collisions need them
all) but the output and exit code could be scoped to the named plugin.

## As built: 1.0 polish (`kit/polish`, 2026-12-04)

Seven defects found by carrying a real app to 1.0, each fixed at its cause with a test that fails
before and passes after. Commits: `49a83e59` (items 1, 2), `d8b40e67` (item 3), `b6a49561`
(items 4 to 7).

**1. A tree plugin's tests on 1.0's test kit.** The cycle: `analytics/index.ts` →
`extensions.ts` → `@/plugins/api/peers` → `units/server.ts` → `plugins/server.ts` (the barrel) →
`./analytics`, still evaluating, so the barrel captured `undefined` and `checkedUnits` threw
`UnitListError`. Only a test that imports the plugin's entry before anything has loaded the app
enters there: analytics' `tests/api/scheduled-facts.test.ts` (`import { analyticsServer } from
'../..'`), which fails alone every time (0.x loaded the app before a file's imports). **Why
kit.yml's plugins job passes:** a fresh runner has no vitest results cache, so the sequencer sorts
by size, largest first, and every worker's first file is a larger one that loads the app through
the test kit; the barrel is whole before scheduled-facts runs (`isolate: false` shares the module
registry). **Why the carried app failed:** once scheduled-facts has failed once (run alone, say),
the cache puts it first in a worker, and with the shared registry it breaks every later file
there (measured on a renamed copy with both plugins: 18 files and 71 tests failed; on the kit with
the plugins: 23 files, 208 tests). **Fix:** `peers.ts` no longer imports the unit list at all; it
reads the assembled app (`units/app-units.ts`, filled by `src/kit.ts`), and
`plugin-api-load-order.test.ts` now proves neither server-side plugin entry reaches the barrel.
Collection-time readers still need an app: the shared projects (`api`, `api-fixtures`, `config`)
load it in `tests/shared-setup.ts` (none of their files mocks a module, so no `vi.mock` test is
affected), and an isolated file gets it through `provideTestApp(loader, { wanted })`, which loads
the app in `beforeAll` when a plugin-API reader was imported. The old
`tests/config/shared-setup.ts` workaround is deleted. **The replant can drop** the step that
inserts `BARREL_FIRST` (`import '@/plugins/api/peers'`) into a carried plugin's tests:
`withBarrelFirst` and `BARREL_FIRST`/`BARREL_FIRST_NOTE` in `scripts/replant/plugins-lib.mjs`
(and its `.d.mts`), and the call in `scripts/replant/plugins.mjs`.

**2. Files that pass in the suite and fail alone.** Every config and api file run isolated (a
scratch clone with `isolate: true` forced on every project), at the base: three failed, all three
confirmed failing alone, all the same cause as item 1 (a collection-time read of the app):
`apps/web/tests/config/plugin-list-agents.test.ts`,
`packages/kit-ai/tests/api/ai-prompt-models-rules.test.ts`,
`packages/kit-ai/tests/api/conversations-rules.test.ts`. After item 1: 477 files, all green
isolated.

**3. Brand pins.** Tests that check the brand reaches the right place read `BRAND` from `@/brand`
(`brand-pins`, `brand-assembly`, `login`, `runtime-names`, `health`; `oauth-consent` uses its own
fixture name); the kit's own values stay pinned in kit-only `brand-values.test.ts`. The renamed-copy
CI job passed because the rename rewrites the literal 'Rocketflare' in tests and writes `brand.ts`
from the same names, so the two agreed by construction; an app that later edits `brand.ts` (a new
name, or the tagline the rename never rewrites in tests) went red.

**4. `plugin upgrade` on the app's own tree plugin** (recorded `appOwned`, no `source.repo`, `.`/
`local`, or one of the checkout's remotes, never the kit's: `appOwnedTreeReason`): exit 0, says it
is the app's own and names the ways on (edit in place, `pnpm plugin convert <id>`). It used to exit
3 "no reachable source", or with repo `.` clone the app itself into `.upgrade/plugins/`. `list`
shows "this app's own"; `remove`'s plan says only git history keeps it; `check` already treated it
like any plugin.

**5. `plugin check <id>`** filters failures, warnings and notes to the plugin (a finding is the
plugin's by its key's prefix or the other party of a collision), exits on them alone, and ends
with `(scoped to <id>; every plugin was read for collisions. Not shown: N failures and M warnings
of K other units (ids); …)`. `--json` adds `scope`. `add`/`upgrade --apply` still audit the whole
tree. `plugin-convert.test.ts` no longer filters lines by id.

**6. `--accept-changed=<entry>#<name>[,…]`.** The refusal prints the exact flag (the changed
members only); a bare flag is refused with it (exit 6); a named member that did not change is
warned about and accepts nothing; a malformed value is a usage error (exit 2).

**7. One tree lock**, `packages/kit-tools/src/upgrade/tree-lock.mjs`: `.upgrade/tree.lock` (pid,
command, start) created with `wx` by `plugin add|upgrade|remove` (`--apply`/`--continue`),
`plugin convert --apply`, `kit:upgrade --apply`, `kit:own --apply` and the rename (not
`--dry-run`). A second refuses with exit 1 naming the first; a dead pid's lock is taken over with
a `note:` line; released on exit, SIGINT, SIGTERM, SIGHUP; a holder's children inherit it
(`RF_TREE_LOCK_PID`: the handed-over upgrader, a command a rename runs). Under 1 ms a take and
release. It lives in `upgrade/` (the `repository/` folder is at its size limit, and the upgrader
runs from a fetched release by relative imports).

**8. Already fixed:** none of the seven.

**Freezes at 1.0.0:** `check <id>`'s scope, exit code, closing line and JSON `scope`;
`--accept-changed=<entry>#<name>[,…]` and the bare flag's refusal; `upgrade`'s exit 0 for the app's
own plugin and `list`'s "this app's own"; `.upgrade/tree.lock`, its refusal (exit 1) and take-over
line, `RF_TREE_LOCK_PID`; `provideTestApp(loader, { wanted })`.

**Proof** (a renamed scratch copy cloned from this branch, both CI plugins at their pinned tags,
`analytics-v3.18.0` and `web-knowledge-v3.18.0`, added with no added line in any test):
scheduled-facts alone green; the cache edited to put it first (`failed: true`, longest), the full
api run 42 files, 674 tests green; `brand.ts` changed to "Harbour Ledger" and another tagline,
`pnpm gate` green (it first caught two type errors the kit's own gate also had, fixed in
`f75b6cdf`). The outputs of items 4, 5 and 7 were captured on that copy, item 6's in the kit-only
fixture host (the CI plugins record no hashes, so no `changed` finding can arise from them). A
scratch copy's test database must be dropped when its migrations are renamed: the per-checkout
database kept the first name and the next run failed on `CREATE TABLE`.

**Numbers.** Kit gate at `f75b6cdf`: web 502 files, 7363 passed, 5 skipped; driver 2240, 2 skipped;
cli 283; evals 50.

**Not verified.** kit.yml's plugins job and renamed-copy job on this branch (run locally only);
`kit:upgrade --apply` and `kit:own --apply` holding the lock across a real hand-over (the
inheritance is tested with a child process); the lock on Windows (pid probing by signal 0).

## As built: kit fixes from the replant rehearsal (`kit/kitfix`, 2026-12-04)

The replant rehearsal (B4 R9) found kit defects of one shape: true only in the kit repository, but
asserted by a package test or built into a shipped package. Each is fixed at its cause, with a test
that fails before and passes after. Commits: `ce8be4bc` (everything below except what follows),
`e8a8f78d` (the CLI fixture's move to the test kit, the ledger's global names), and the commit that
adds this entry (the scaffold tests, `isEntry` moved into `repo-paths.mjs`, the two package READMEs,
the plugin manifest's `FetchLike` hash).

**How the siblings were found.** Renamed scratch copies under `/tmp`, made the way kit.yml makes
them (`rename.mjs my-app --domain example.com`, then `rename.mjs --lock`), with every package
ejected (`kit:own --all eject`), so every package's tests run in the app. Five variants:

| Copy | What the app did |
|---|---|
| base | nothing beyond the rename and the eject |
| app | brand "Tidewater Freight", another tagline, hue 200 (`applyHue`); an `appConfig` slice with two keys; member cells changed through `withCells` and a `dispatcher` role; a `shipments` domain (table, route, page, nav entry with a badge, user-menu link, job, event and handler, tool, agent; migration generated); `analytics` added at `analytics-v3.18.0` from the plugins checkout |
| e | chat and knowledge removed, with the example agents and domains that need them (`pnpm examples remove … --apply`, migration generated) |
| roles | a heavy matrix: member, admin, support cells changed, two added roles, admin `seesAllRows: false` |
| roles2 | a second matrix: member reading conversations, runs, notifications, the tenant and MCP settings; admin many cells; owner's `ApiKey`, `Trace`, `McpSettings`, `Document` changed |

Each copy ran `pnpm test api|ui|config|driver` and the CLI's tests one by one, and `pnpm typecheck`.

**What failed, why, and where it went.**

| Test | Why it failed in the app | Where it went |
|---|---|---|
| `kit-core/tests/config/config-builder.test.ts` (typecheck) | pinned `AppConfig` to exactly the four package slices; the app's own `appConfig` adds keys | package: `AppConfig` is the composed config and extends the four slices (`toExtend`); the exact equality moved to kit-only `config-type.test.ts` |
| `kit-core/tests/config/units-grants.test.ts` | built kit-core from the app's `@/kit`, so "member cannot read Trace" read the app's cells | package: the unit is built from a fixture matrix (`createKitCoreUnit(withCells(kitDefaultRoleMatrix(), 'member', …))`) |
| `kit-tools/tests/config/brand-look.test.ts`, `keep-look.test.ts` | assumed the look sits on hue 35 | package: they read the hue from the token files; the kit's 35 is pinned in kit-only `brand-values.test.ts` |
| the app's `kit-tokens` contrast test, dark theme | the `--flare` fallback fell to 2.9:1 at hue 200 | a kit defect, fixed (K3 below) |
| 72 package test files: kit-agents 15, kit-ai 26, kit-core 23, kit-mcp 5, kit-ui 2, plugin-example-feature 1 | they expect the kit's default cells; the app changed cells or added a role | package: each runs under the kit's matrix, `withKitDefaultRoles()` |
| 10 scaffold tests: `example-sales/api/prompt-visibility`, `example-hr/api/policies`, `api/inventory-public-functions`, `ui/{search-page, plugin-route-tiers, run-page, api-keys, home-documents, mcp-settings, roles-added-role}` | the same: kit pages and routes tested under the kit's cells | the same line; they ship to every copy, so a copy that changes cells no longer sees them red |
| the app's `config/units.test.ts` and `kit-tools plugin-lib.test.ts` (second round only) | this branch's own first cut put the CLI fixture in kit-cli, not a declared entry, and the example domain's test imported it | moved to `@rocketflare/kit-testkit/fixtures/cli` (`e8a8f78d`) |
| the app's `roles-table.test.ts`, `inventory-public-functions` "matches the source" | the app changed its roles and added a domain without regenerating `docs/roles-table.md` and the public-functions file | correct failures, the app's to fix (`pnpm web roles:table`, `node packages/kit-tools/bin/unit-doors.mjs`) |
| e: 77 api files (309 tests) and 2 config files (3 tests): `platform-ai`, `platform-storage` | removed units: each writes or reads `documents`/`conversations`, calls `/api/ai/documents` or `/api/chat`, the `chat` prompt, `search_knowledge` or `list_documents`, or (the two config files) reads the removed scaffold files `routes/chat.ts` and `routes/ai-documents.ts` | the accepted limit, not fixed. Every failure was checked by its first error, and each is this kind |

**Results on the copies, from this branch.** base: green. app: green except the two app-owned
generated files. roles and roles2: green once the scaffold tests were fixed (checked by running the
ten files in each copy). e: the 312 removed-unit failures and nothing else; ui, driver, cli and
typecheck green. Earlier, from the rehearsal base: app 4 package failures plus typecheck; roles 50
api failures across 22 package files; roles2 210 api failures plus kit-core `actor.test` and two kit-ui
guards.

**Setup-level default, not taken.** 165 package test files name roles without
`withKitDefaultRoles()`; only those that failed in some variant were changed. The alternative is
to make the test kit's setup run every package test under the kit's matrix by default. That is
safer for the next app's matrix, but it changes what every package test means. An owner decision;
the per-file line is the documented pattern today.

**K3, the `--flare` fallback.** It was `color-mix(in oklch, warning 50%, neutral-content)`, which
mixes along the shorter hue arc. Rotate the app's hue and the flare's hue wandered from 2° to 356°.
On the kit's fallbacks alone (`kit.css`), the dark theme failed at 206 of 360 hues (57°–269°);
the worst was 2.81:1 at 266°, the flare on the rail surface against a floor of 3. Light: 0 failures,
worst 4.53:1 at 249° (warning on the warning surface, floor 4.5). Now `color-mix(in srgb, warning
40%, neutral-content)`: 0 failures in either theme at every hue. The dark worst is 3.49:1 at 94°
(the flare on the rail); the light worst is unchanged, 4.53:1 at 249°; the flare's hue stays 74°–99°
(gold). At the default hue the dark flare moves from L0.549 C0.084 H63 to L0.510 C0.078 H88. The
declared palette (`theme-tokens.css` + `theme.css`) passes at every hue: light worst 4.57:1 at 0°,
dark worst 5.36:1 at 165°. `brand-look.test.ts` now sweeps all 360 hues, over the declared palette
and over the fallbacks alone; the new sweep fails on the old `kit.css`. A candidate mixing `in oklab`
was rejected: `contrast.mjs` does not parse oklab, so it "passed" unmeasured. `pnpm design:lint`: 279
files, 0 bans.

**K5, the pins writer.** `renderPins` keeps the file when no answer changed (no write, mtime
unchanged), rewrites only a changed entry, inserts a new case at its sorted place, keeps each kept
entry's exact text and escapes (`·`), and lays out new entries as Biome would. It reproduces
the three kit-core pins files byte for byte, and `ROLE_PINS_WRITE=1` over
`role-rules-{reads,authority,principals}` (433 tests) leaves them unchanged.
`kit-testkit/tests/config/pins.test.ts`: 7 tests, all failing on the old writer.

**Entry guards.** One helper, `isEntry(import.meta.url)` in
`packages/kit-tools/src/repository/repo-paths.mjs` (beside the other path rule: a module of its own
would take `repository/` past its size limit), compares real paths.
Replaced in: `packages/kit-tools/bin/{bundle, deployer, check-ui-bundle, design-lint,
release-check}.mjs`, `packages/kit-tools/src/provision/patch-toml.ts`,
`scripts/{default-plugins, kit-ledger, kit-manifest, plugin-api-range, plugin-matrix, release,
replant}.mjs`, `scripts/codemod/{b1, layout, rekey-check}.mjs`, `scripts/replant/common.mjs` (its own
copy now re-exports it), `.claude/skills/rf-security/tools/{audit, guard-hook}.mjs`. Two comments
(`release-check.d.mts`, `release.d.mts`) were updated. Tests:
`kit-tools/tests/config/entry-guards.test.ts` starts each kit-tools command through a symlink to the
checkout (6 failed on the old guards). Kit-only `entry-guards.test.ts` does the same for each
script, including the audit's guard hook, which must still refuse `mv` while an audit is active,
and scans every tracked source for a hand-written `process.argv[1]` + `import.meta.url` comparison.

**K1, the CLI test helpers.** `@rocketflare/kit-testkit/fixtures/cli`: `commandTestContext({
contracts, routes, json?, loggedIn? })` (logged in from its own environment, no file read or
written), `mockFetch`, `jsonResponse`, `TEST_CLI_NAMES`. `FetchLike` is exported from
`@rocketflare/kit-cli/plugins/api`. It is a test kit fixture because the test kit's fixtures are
declared entries: a domain's or a plugin's test may import them, and a kit-cli module it may not
(the first cut put it in kit-cli and the boundary check refused the example's test). Package test
`kit-testkit/tests/config/cli-fixture.test.ts`; used by `apps/cli/src/example-sales/index.test.ts`
(the example domain's `leads` command, table and `--json`; it goes with the example). `apps/cli`
gains `@rocketflare/kit-testkit` as a dev dependency.

**A ledger defect found on the way.** Importing the test kit from a CLI test moved `ApiClient`'s
hash: `FormData` was written `ext:__global.FormData` or `ext:FormData` depending on which
declaration the checker returned for that program. `nameOf` in `scripts/lib/ledger-hash.mjs` now
stops at the `__global` parent; a fixture case in `ledger-hash.test.ts` fails without it. Two rows
moved: `ApiClient` (65f7cc5042f1 → 7d09f4d30b93) and the new `FetchLike`. No ledger has been
released, so no plugin recorded the old hash.

**F-R10, one domain per feature and shared code.** `docs/CONCEPTS.md` §20 has two new bullets: one
domain per feature, everything named from its id, imports only its own folders plus the declared
entries; and "Code two domains share": server code goes in the owning domain's `public.ts` along
`dependsOn` (or in a third domain both depend on), and pure code may also sit in the owner's shared
contracts or in an app folder under `packages/shared/src/`. Verified by experiment with
`unitFindings`: a folder of the app's own under `apps/web/src/`, imported by both example domains,
fails both imports as `kind: 'kit-import'`; the same file under `packages/shared/src/shared-lib/`
passes, because the check declares the whole of `packages/shared/src`. `docs/ADAPTING.md` and the
traps list in `rf-how-do-i` point there. **Finding, not changed:** the refusal of an app's own
`apps/web/src/` folder says "a kit module that is not a declared entry" and suggests
`@/plugins/api`, which misleads; it should name the app folder and point at `public.ts`.

**The route conformance waiver (design only).** The smallest addition is an optional
`RouteHost.waive?: Readonly<Record<string, string>>`, keyed `'<contract> <case id>'` (`'route:members
M2'`) or a route id for the generated sign-in cases, with the value as the reason. `conformance()`
registers one `beforeEach` that calls `ctx.skip(reason)` on a match (measured: vitest 5 marks the
test skipped with the reason shown) and one `afterAll` that fails on a waiver that matched nothing,
so a stale one cannot linger. It is about 20 lines in `conformance/index.ts`, 3 in `routes/host.ts`,
and the driver-conformance config test's "no skip but the unit one" rule must allow it. Every case
can be named: 131 of the 136 direct `it(` calls carry a case id, and the 109 generated sign-in and
API-key cases carry the route id. It is additive, an optional field with no change to any suite,
so the recommendation was a later minor; as built, it landed in 1.0 (`RouteHost.waive`).

**Freezes at 1.0.0:** `@rocketflare/kit-testkit/fixtures/cli` (`commandTestContext`, its options,
`mockFetch`, `jsonResponse`, `TEST_CLI_NAMES`); `FetchLike` in `@rocketflare/kit-cli/plugins/api`;
`withKitDefaultRoles()` as the way a package test pins the kit's matrix; the `--flare` fallback's
value; the pins file layout `renderPins` keeps.

**Checks**, at the final commit: `pnpm gate` green (web 7404 passed, 5 skipped; driver 2240, 2
skipped; driver under neon 20; cli 285; evals 50); `kit:ledger --check` and `--registries`,
`kit:boundaries`, `kit:thin-pages`, `plugin-api-doc --check`, `release-check --unreleased --base
kit/1.0-phase-a`, `plugin check example-feature`, `kit:manifest --check`, `design:lint` and
`gitleaks git` all clean. Porting note: `docs/upgrades/unreleased/package-tests-hold-in-any-app.md`.

**Not verified.** kit.yml's renamed-copy and plugins jobs on this branch (run locally on scratch
copies only). The variants combined into one copy (each matrix was its own copy; the app copy
combined brand, config, roles, domain and plugin). The `ROLE_PINS_WRITE` writer on a pins file
Biome had reflowed by hand in some other way than the three kit files. The symlink tests on Linux
(macOS only).

## As built: default roles in package tests, and the conformance waiver (`kit/kitfix2`, 2026-12-04)

Two follow-ups to the replant rehearsal's fixes, before 1.0.0 freezes the test kit.

### Part 1: package tests run under the kit's default roles by rule

The "setup-level default, not taken" above is now taken. Every file collected from
`packages/kit-*/tests/` or `packages/plugin-*/tests/` runs with kit-core's unit carrying the kit's
default matrix: `withAppRoles(kitRoles, contracts.roles)`, read from kit-core (never the app's
`@/kit`), so a role the app adds is still present as a copy of its base. The swap is the per-file
setup `packages/kit-testkit/src/setup/kit-roles.ts`, named last in `setupFiles` of the `api`,
`api-isolated`, `api-fixtures`, `config`, `config-isolated`, `ui` and `ui-isolated` projects
(not `driver`, not `kit-only`); the swap itself is the private `file-roles.ts`, which
`withRoleMatrix` and `withKitDefaultRoles` also use. A `beforeAll` takes the file path from the
suite (`({}, file) => file.file.filepath`: vitest 5 reads a hook's first parameter as fixtures),
loads the app, swaps, and an `afterAll` restores. `withRoleMatrix(m)` registers after it and wins.

- **Per-file lines removed** from 117 package test files (the rehearsal's 72 plus those added
  since).
- **Opt-outs, `withAppRoleMatrix()`** (new), two files:
  - `kit-core/tests/config/role-matrix.test.ts` asserts that the matrix the app composed rides on
    kit-core's unit (`roleMatrixOf(kit.units)` is `kit.roles`). Under the default it would compare
    a copy; it is about the app's matrix by definition.
  - `kit-core/tests/config/permissions.test.ts` states what holds "under whatever matrix the app
    composed" (owner backstops, the platform role's support row). It is run over the app's matrix
    on purpose, so it proves the app's matrix keeps the invariants.
- **Left alone**, because they build their own fixture matrix with `withRoleMatrix` or a unit of
  their own: `admin-member-count`, kit-mcp `mcp`, `role-rules-backstops`, `roles-added-role`,
  `roles-fixture-app`, `roles-administer-without-reading`, `units-grants`.
- New tests: `kit-testkit/tests/config/kit-roles-default.test.ts` (the default is in force for a
  package file, is a copy rather than `kit.roles`, its built-in cells equal `kitRoles`, an added
  role is kept, `withRoleMatrix` wins, the path rule) and `kit-roles-app-matrix.test.ts` (the
  opt-out puts `kit.roles` itself in force).

**The scaffold tests** (the ten the rehearsal pinned, plus `agent-runs` and `documents-page`,
which the heavy matrix below also failed) were each placed. None moved into a package: each tests
an app page or route as the app composes it.

| Test | Placement |
|---|---|
| `api/agent-runs` | acts as `roleThatCan('create', 'AgentRun')`; skips when none |
| `api/inventory-public-functions` | `roleThatCan('manage', 'Group')` |
| `ui/api-keys` | a keeper from `roleThatCan('manage', 'ApiKey')`, the hidden case from `roleThatCannot` |
| `ui/home-documents` | `roleThatCan('create', 'Document')` |
| `ui/mcp-settings` | tab cases from `roleThatCan` / `roleThatCannot` on `manage McpSettings` |
| `ui/search-page` | the four member/admin cases from `roleThatCan` / `roleThatCannot` on `manage Document` |
| `ui/plugin-route-tiers` | the `admin` guard is `manage TenantMember`: `roleThatCannot` / `roleThatCan` |
| `ui/run-page` | the answerer and requester from `roleWhere` over conditions (`update` on an own run only); the approver from `manage TenantMember` |
| `ui/documents-page` | a manager, an own-only deleter (`roleWhere`), the groups column per `tenantRoleKeys()` with `roleCan` |
| `api/route-conformance` | **keeps `withKitDefaultRoles()`**: the route suites act as owner and member and expect the kit's answers, so they prove enforcement; the app's matrix is the roles suite's business |
| `example-hr/api/policies`, `example-sales/api/example-sales`, `example-sales/api/prompt-visibility` | **keep it**: an example is written against the kit's cells and is deleted or adopted; an app that adopts one rewrites these to its matrix |
| `ui/people`, `ui/members-access`, `ui/roles-added-role` | **keep it**: tables of the built-in roles' screens (what a role may do to whom), over a stubbed server, so they test the page's code; the app's matrix is the roles suite's, and kit-ui's `member-access-rules` holds the rules per permission |

`withKitDefaultRoles()` therefore stays exported (seven justified app callers). New public helpers in
`fixtures/roles` (re-exported from `@testkit/integration`): `roleThatCan`, `roleThatCannot`,
`roleWhere`, `roleCan`, `tenantRoleKeys`, `withAppRoleMatrix`. Tenant roles are ranked by the
contracts' role order, platform roles left out; `roleThatCan` takes the highest, `roleThatCannot`
the lowest.

**Proof**, two renamed, fully ejected copies made as `kit.yml` makes one (clone, `rename.mjs my-app
--domain example.com`, `--lock`, `kit:own --all eject --apply`), from this branch:

| Copy | api | ui | config | driver | cli | typecheck |
|---|---|---|---|---|---|---|
| (i) untouched | 254 files, 3508 passed, 2 skipped | 109, 1046 passed, 1 skipped | 231, 3436 passed, 3 skipped | 3, 20 | 18, 285 | green |
| (ii) heavy matrix | 254 files, 3512 passed, 2 skipped | 109, 1041 passed, 6 skipped | 231, 3438 passed, 3 skipped | 3, 20 | 18, 285 | green |

Copy (ii): member, admin and owner cells changed through `withCells` (member loses `Group`,
`Invitation`, `AiConfig`, `Prompt`, `Feedback` and keeps only `read` on `Document`, `AgentRun`,
`Trace`, `KnowledgeFact`; admin reads `ApiKey`, `Group`, `AiConfig`, `Prompt`, `ActivityEvent`
only, loses `McpSettings` and `Trace`, `Document: read, create`; owner reads only `ApiKey`,
`McpSettings`, `Document`, loses `Trace`, `AgentRun: read, create`), admin `seesAllRows: false`,
two added roles (`dispatcher` like member, `auditor` like admin, each with its own cells), and a
`shipments` domain granting its own subject to four roles with a route. Zero failures. The five
extra ui skips are cases no role of that app fits, each with its reason (no role manages API keys,
deletes only its own documents, or answers only its own runs). Before the scaffold tests were
placed, the same copy failed 9 api tests in 5 files and 21 ui tests in 7.

The package test files that name a built-in role and never carried a per-file line (188 by
`git grep` of `member|admin|owner` over the package tests at the base, scaffold templates left out;
the rehearsal's count of 165 used a pattern not recorded; this set is the broadest reading of it)
were run alone under (ii): api 95 files, 1010 passed; config 70, 1436; ui 16, 228; cli 6, 197;
evals 1, 4 passed and 1 skipped. Zero failures.

### Part 2: waiving one route conformance case

`RouteHost.waive?: Waivers`, `Readonly<Record<string, Waiver>>` keyed `'<contract> <case id>'`,
where `Waiver = string | { reason: string; replacedBy: string }` (`conformance/waivers.ts`).
`conformance()` handles it for any implementation that carries `waive` (`Waivable`), so it is one
mechanism; only the route suites have a case catalogue. The platform, driver, roles and unit-hooks
suites prove what the sealed code relies on, so a failure of theirs is a defect, never a choice,
and a waiver handed to one is refused.

- Checked at registration (the file fails before any test runs), every problem at once: a key that
  names no case; a reason under 30 characters or five words; the guard rules below.
- A matched case is skipped with `ctx.skip('waived: <reason>')`, so the reporter prints the reason.
- A waiver that matched no test fails the suite in `afterAll`; one on a suite whose unit is not
  composed fails the file.
- Case ids: the leading token of each written test's name. Four ids two tests shared were split
  before they become public, so no alias was needed: `route:agents G17b`, `route:auth U8b`,
  `U10b`, `route:uploads L1b`. The five direct cases without an id were the generated sign-in and
  API-key cases. They carry `meta.conformanceCase`, `<route id>:sign-in` and
  `<route id>:session-only`.
- **Classification** (`conformance/routes/cases.ts`, 134 written cases in 26 contracts): behaviour
  74, permission 47, authentication 12, tenant isolation 1 (`route:auth U4`, another
  organisation's session); plus every generated case (175 tests in this app), authentication. A
  config test fails when a case is marked weaker than its test shows (a 401 at least
  authentication, a 403 or `feature_disabled` at least permission).
- **Waivable**: behaviour, with a reason. Permission, only `{ reason, replacedBy }`, where
  `replacedBy` is an app test file that exists and names the case key. A one-line reason cannot
  drop an enforcement check, while an app that deliberately widens a route (members may re-embed)
  can still record it with its proof. Authentication and tenant isolation are refused outright. No
  reason makes a wrong answer about who is signed in or which organisation they act in safe, and
  the alternative is a route of the app's own. The refusal says what to do instead.
- **Public names**: `packages/kit-testkit/ROUTE-CASES.md`, generated by
  `tests/config/route-cases.test.ts` (`ROUTE_CASES_WRITE=1`), which also keeps the table equal to
  the suites. Renames go through `ROUTE_CASE_ALIASES` (old key → new key, resolved with a warning
  for one release), tested with a fixture catalogue. The table starts empty.
- Tests (`kit-testkit/tests/config/waivers.test.ts`, 11): a waived case is skipped with its reason
  and the other case runs; an unmatched waiver fails. Both run a fixture suite in a vitest of its
  own, written under the package's `node_modules/.cache`, because a marker in the tree that no app
  test runs fails `kit:boundaries`. Also: a short reason is refused; a tenant-isolation,
  authentication and generated case is refused; a permission case without, with a wrong, and with
  a real replacement; every problem named at once; an alias resolves.

**Proof in copy (ii).** `PATCH /api/me` changed to ignore a rename (the name from the identity
provider). `route-conformance.test.ts` failed: `Y2 me.update: the person renamed`, 1 failed, 317
passed. With
`waive: { 'route:me Y2': 'Names come from the identity provider: PATCH /api/me ignores a rename and answers the profile' }`
it is green, 317 passed, 1 skipped, the line reading
`↓ … Y2 me.update: the person renamed [waived: Names come from the identity provider: …]`, and
Y1, Y3 and the four sign-in cases of `route:me` still ran. Adding `'route:auth U4'` and a bare
`'route:members M2'` failed the file before any test ran: `"route:auth U4" proves tenant-isolation
and is never waived: restore the route so a person acts only in an organisation they belong to. …`
and `"route:members M2" proves permission enforcement: restore the route's check, or waive it with
{ reason, replacedBy } …`.

**Freezes at 1.0.0:** `RouteHost.waive`, `Waiver`, `Waivers`, `Waivable` and their rules; every
case key in `ROUTE-CASES.md` and its guard (a rename only through an alias, a guard only
tightened); `roleThatCan`, `roleThatCannot`, `roleWhere`, `roleCan`, `tenantRoleKeys`,
`withAppRoleMatrix`; the rule that a kit package's test runs under the kit's default cells;
`withKitDefaultRoles()` (kept, for an app's test whose answers are the kit's cells).

**Checks**, at the final commit: `pnpm gate` green (web 7430 passed, 5 skipped; driver 2240, 2
skipped; driver under neon 20; cli 285; evals 50); `kit:ledger --check` and `--registries`,
`kit:boundaries`, `kit:thin-pages`, `plugin-api-doc --check`, `release-check --unreleased --base
kit/1.0-phase-a`, `plugin check example-feature`, `kit:manifest --check` and `gitleaks git` clean.
Porting notes: `docs/upgrades/unreleased/package-tests-run-under-kit-roles.md` and
`route-conformance-waivers.md`; `package-tests-hold-in-any-app.md` now points at the first.

**Not verified.** kit.yml's renamed-copy job on this branch (run locally only). A 1.x plugin's
own tests in a host under a changed matrix (they run under the app's matrix, as before). A
case's guard is checked against its test only by the 401/403 floor, not by reading what it means.
U4 was classed by reading its body.
