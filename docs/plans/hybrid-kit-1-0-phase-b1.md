# Rocketflare 1.0, Phase B1: the package structure and the move

The design for B1 of `hybrid-kit-1-0.md` (§18 "Phase B: the move"): the scripted codemod that
moves the kit's code into sealed `packages/kit-*` packages. Written 2026-12-03 from
`kit/1.0-phase-a` at `90e0cb39`, brought to `d8d3f4b4` (1.0.0 is the replant release) before
finishing. Every number marked *measured* comes from `node scripts/codemod/b1.mjs` over that tree,
or from two dry runs of it on scratch clones (Part 8). Nothing here has moved a file on the branch.

Part 1 is the structure the owner reviews **before any file moves**. Parts 2 to 6 are the move.

**Words** as D45 (`docs/CONCEPTS.md` §13): *example* is demo content an app deletes; *scaffold* is
copied code the app owns; *surface* is a replaceable part in `.rocketflare.json`; *public API* is
the names a package exports. *Old path* is a file's path today; *subpath* is its name inside a
package (`@rocketflare/kit-core/<subpath>`).

---

## Part 1. The package structure

### 1.0 Headline

**Keep the twelve package boundaries; change what is inside them; move nine of them in B1.**

- The boundaries hold up against the real import graph. The package graph is acyclic with no cut
  needed beyond three single lines (§1.2). Splitting `kit-core` further is not possible without new
  seams: its nine areas are one strongly connected component (*measured*, §1.2). Merging packages
  would make the agents eject large again. Splitting by layer or by capability is worse on every
  test the owner set (§1.3).
- **The insides are where the map is wrong.** Today each package's subpaths are the old app tree
  with a prefix taken off: `@rocketflare/kit-agents/services/agents/runtime`,
  `@rocketflare/kit-ai/services/ai/retrieval`, `@rocketflare/kit-core/db/schema/pkg/core`,
  `@rocketflare/kit-contracts/kit/jobs`. A reader cannot guess them, and the same kind of file
  (a package's unit, its tables, its config slice, its database view) sits in a different place in
  every package. So: **one package shape everywhere** (§1.4), capability folders inside the three
  wide packages, flat inside the narrow ones.
- **This is the cheapest moment to change subpaths.** No release has shipped a ledger (0.52.0
  shipped none), so re-keying the ledger breaks no promise. The deprecation rule bites from the
  first release after 1.0.0. After B1 every subpath is a public name. *Measured:* the move changed
  no ledger hash (Part 8.1), so a re-layout can be checked the same way, row by row through a key map.
- **B1 moves nine packages, not twelve.** `kit-tools`, `kit-testkit` and `kit-evals` wait for B2
  (§1.6). The 1.0.0 handover contract pins `scripts/upgrade.mjs` and `scripts/lib/` in place. 47 of
  `kit-tools`' 194 files are kit-only. The tests that would move with the test kit are the same
  tests B2 must re-home anyway.

### 1.1 Each package, judged

For each package: what it is for, in one sentence a newcomer would accept; what belongs by that
sentence; what is there only because of history; the verdict. Sizes are *measured* (files, lines,
public ledger rows, public and kit-internal modules).

| Package | Size | What it is for | Verdict |
|---|---|---|---|
| `kit-contracts` | 85 files, 12.2k lines; 1103 public rows; 77 public + 5 internal modules | The wire shapes: zod schemas and types for every kit route, event and job, plus the builders that turn an app's units into closed unions | **Right.** History: the `kit/` folder (builders and the registry) stutters as `kit-contracts/kit/jobs`; rename it `registry/`. `gate.ts` is only a kit-only test's helper. |
| `kit-core` | 178 files, 26.1k lines; 648 rows; 71 + 69 | The multi-tenant server foundation every app runs: database, HTTP middleware, identity, organisations, permissions, jobs and cron, events, email, files, observability, the platform interface | **Right boundary, vague name, flat-by-history inside.** It is one strongly connected component (§1.2), so it cannot be split without new seams, but a reader cannot find "members" in `services/` beside forty unrelated files. Fix: one folder per area. |
| `kit-ai` | 105 files, 24.2k lines; 228 rows; 22 + 29 | Models and the tool loop, spend, knowledge (documents, retrieval, facts) and chat | **Right boundary (decision 24); folders should be its contexts.** The four contexts are lint globs today; they should be folders (`spend/`, `models/`, `knowledge/`, `chat/`), so the context rule reads a path. |
| `kit-agents` | 56 files, 14.1k lines; 139 rows; 20 + 8 | Durable agent runs: the runtime, run access and queries, decisions, budgets above the engine, the audit record | **Right.** History: `services/agents/` adds nothing inside a package named agents. Also here because they read runs: traces, feedback and evals readers. Say so in its README. |
| `kit-mcp` | 20 files, 3.8k lines; 34 rows; 6 + 3 | The MCP server and the OAuth authorisation server it needs | **Right.** Flatten `services/mcp/`. |
| `kit-platform-cloudflare` | 21 files, 2.2k lines; 20 rows; 10 + 3 | Cloudflare's implementation of kit-core's `Platform` interface, and the two classes Cloudflare constructs | **Right.** Already flat. |
| `kit-ui` | 181 files, 17.6k lines; 566 rows; 120 + 0 | React building blocks: primitives, shell renderers, hooks, API and stream clients, feature components, the kit stylesheet | **Right.** `components/ hooks/ lib/ stores/ styles/` is the layout every React developer expects; keep it. |
| `kit-sdk` | 28 files, 5.3k lines; 391 rows; 27 + 0 | What a domain or a plugin is handed: the context family (`ctx.db`, jobs, events, AI, knowledge, runs), the plugin slot types and the build-time table symbols | **Right, with an honest README.** "SDK" is a fair word for "what you build a unit against". Not renamed (§1.7 Q2). |
| `kit-cli` | 29 files, 2.9k lines; 111 rows; 26 + 0 | The CLI framework and the generic commands as factories | **Right.** One problem: three commands the manifest calls examples (`members`, `keys`, `activity`) are in it (§3, S0c). |
| `kit-tools` | 194 files, 62.1k lines; 6 rows; 3 + 7 | The bins an app runs: dev servers, database, seed, gate, guard, plugin, bootstrap, upgrade | **Wrong today, fixed in B2.** 47 files (12.9k lines) are kit-only maintainer tooling and cannot be in a byte-identical package. `scripts/lib` is 113 files flat. The app's own `vite.config.ts` and `vitest.config.ts` import five of its private modules. |
| `kit-testkit` | 76 files, 12.6k lines; 219 rows; 45 + 6 | The harness and the conformance suites an app's tests and a plugin's tests run on | **Right purpose, wrong public API.** 87 app API test files import its private `helpers/` (*measured*). Either those helpers are the app's test API, and public, or the tests are kit tests that move with their packages. B2 decides, with the test move. |
| `kit-evals` | 18 files, 3.3k lines; 95 rows; 3 + 0 | The eval harness | **Right.** |

Things a reader would look for in the wrong place, and the fix for each:

| A reader looks for | Finds it in | Fix |
|---|---|---|
| File uploads | `kit-core` (`uploads`, the `files` table) **and** `kit-ai` (`services/ai/files.ts`, documents) | Name both: `kit-core/files/` stores bytes and the files index; `kit-ai/knowledge/` makes documents from files. One line in each README. |
| Budgets | `kit-ai` (`ai/budgets.ts`, the engine) and `kit-agents` (`services/budgets.ts`, the run, agent and domain levels) | `kit-ai/spend/budgets` and `kit-agents/budgets`; the README says which is which. |
| Traces | `kit-core/observability` writes spans, `kit-agents/traces` reads them | It is in kit-agents because it joins spans to runs. Keep it; README. |
| A package's tables | `db/schema/<table>.ts`, the slice in `db/schema/pkg/<pkg>.ts`, its database view in `db/schema/pkg/<pkg>-database.ts` | Standard files (§1.4): `schema.ts`, `database.ts`, `relations.ts`, tables under `<area>/tables/`. |
| A package's unit (jobs, crons, grants) | `api/kit-unit.ts` (core), `services/ai/kit-unit.ts`, `services/agents/kit-unit.ts`, `services/mcp/kit-unit.ts` | `unit.ts` at every package root. |
| A package's config keys | `kit-config/core.ts`, `services/ai/config.ts`, `services/agents/config.ts` | `config.ts` at every package root. |
| The example agents' prompts | `kit-ai/services/prompts.ts` (`CORE_PROMPT_REGISTRY`) | They are the app's: S0b moves them to the shell. A recipe that edits a sealed file cannot work. |

### 1.2 What the import graph says (measured)

After the full move, package to package, type-only imports included, by count:

```
kit-contracts             → (none)
kit-core                  → kit-contracts (183)
kit-ai                    → kit-contracts (143), kit-core (286)
kit-agents                → kit-contracts (121), kit-core (228), kit-ai (67)
kit-mcp                   → kit-contracts (26), kit-core (84), kit-ai (12), kit-agents (1)
kit-platform-cloudflare   → kit-contracts (9), kit-core (34), kit-ai (1), kit-agents (3)
kit-ui                    → kit-contracts (181)
kit-sdk                   → kit-contracts (47), kit-core (163), kit-ai (30), kit-agents (11), kit-ui (24)
kit-cli                   → kit-contracts (29)
kit-tools                 → kit-contracts (12), kit-core (22), kit-ai (6), kit-agents (7), kit-sdk (1)
kit-testkit               → contracts (69), core (96), ai (18), agents (14), mcp (6), platform-cloudflare (16), ui (3), sdk (15), tools (8)
kit-evals                 → contracts (19), core (19), ai (23), agents (6), platform-cloudflare (2), testkit (18)
```

**No cycle** (Tarjan over the package graph, `--graph`). No import goes upward. The diagram:

```
                 kit-contracts
          ┌───────────┼──────────────────┐
       kit-core     kit-ui             kit-cli
          │           │
        kit-ai        │
          │           │
      kit-agents      │
       ┌──┴───┐       │
   kit-mcp  kit-platform-cloudflare
       └──────┬───────┘
           kit-sdk  ◄── kit-ui
              │
   kit-tools · kit-testkit · kit-evals   (B2)
```

Three single lines cross what the packages may express, all found by the codemod (`escape`):

1. `plugins/api/identity.ts` (kit-sdk) imports `units/sso.ts` (shell): the SSO policy line, the
   one shell crossing left in the boundary baseline (step 12's note).
2. `apps/cli/src/package-info.ts` (kit-cli) imports `../package.json`, the app's. After the move it
   would silently read kit-cli's own `package.json`: the CLI's `--version` would print the kit
   version. The lint does not see JSON imports.
3. `tests/kit/integration.ts` (kit-testkit) imports `tests/ui/helpers/renderWithProviders.tsx`, a
   shell test helper. The lint does not scan `tests/ui/`. (B2, with the test kit.)

**Why not split `kit-core`.** Classified into nine areas (db, http, identity, org, permissions,
dispatch, observability, platform, uploads), the areas form **one** strongly connected component.
For example identity → org has 12 imports and org → identity 8; http → dispatch has 51;
org → db 76 and db → org 18 (the schema slice). Every cut would need a seam and would turn internal
imports into ledgered API. That is what decision 20 predicted, and the numbers confirm it. The fix
for "kit-core is a grab bag" is folders, not packages.

**Why kit-ai stays one package.** Its contexts are already clean: one crossing to a later context
(`configs.ts` enqueues the re-embed, pinned by a test). Splitting would give a clean
`kit-ai ← kit-knowledge ← kit-chat`. But other packages reach into every context: kit-agents uses
inference 41 times, spend 10, conversation 10 and knowledge 6. That would be three packages where
decision 24 chose one. The folders give the reader the same map at no cost.

### 1.3 Alternatives considered

The owner's tests: (a) can you guess the package from the name; (b) a small, coherent public API
per package; (c) a shallow acyclic graph you can draw; (d) a typical app change touches only
scaffold and a predictable set of imports; (e) each package stands alone, with its README, tests
and a smoke test.

| | A. Today's map, today's insides | B. By layer: `kit-contracts`, `kit-data`, `kit-services`, `kit-http`, `kit-ui`, `kit-cli` | C. By capability: `kit-identity`, `kit-org`, `kit-files`, `kit-observability`, `kit-models`, `kit-knowledge`, `kit-chat`, `kit-agents`, `kit-mcp` + platform, contracts, ui, cli, sdk… (~18) | **D. Today's boundaries, one package shape, capability folders inside (chosen)** |
|---|---|---|---|---|
| (a) guess the package | Package yes; module no (`services/agents/x`) | Layer yes, but "where are agents?" is answered "in four packages" | Yes for the package, until two capabilities share a table | Package and module both |
| (b) small public API | 430 public modules, spread over paths that no longer mean anything | One `kit-services` with about 60k lines and most of the 3.5k public rows | Smaller per package; every cut inside core's SCC becomes new ledgered API | Same 430 modules, findable |
| (c) graph | 12 nodes, acyclic | 6 nodes, a straight line | ~18 nodes; core's SCC needs new seams first (identity ↔ org, db ↔ org) | 12 nodes, acyclic (above) |
| (d) app change | Imports guessable only from the docs | Each feature imports from four packages | Predictable, but more packages per change (members: org, identity, permissions) | Predictable: `kit-core/org/members`, `kit-agents/runs`… |
| (e) stand alone | Possible | `kit-services` is not ejectable in any useful sense | Yes, but 18 READMEs and 18 smoke tests | Yes, 12 |
| Eject of agents (the block copies edit) | Small | Impossible alone | Small | Small |
| Cost against Phase A | none | Redo the map, every entry list, the ledger, baselines, contexts | Redo the map plus new seams inside core | Re-key entries and ledger rows through a key map (§1.5); boundaries unchanged |

D wins on every test except raw simplicity of the graph, where B wins and fails everything else.

### 1.4 The package shape (one convention, every package)

```
packages/kit-<name>/
  package.json        name, version (the kit's), "private": true, type, sideEffects, exports, deps
  tsconfig.json       extends ../../tsconfig.base.json; no paths, no baseUrl; explicit types
  README.md           purpose (one paragraph), the public modules (generated from the ledger),
                      the folder map, what it depends on; the "where do I find" lines for its area
  CLAUDE.md           `@README.md` (Claude Code loads CLAUDE.md, not README.md; one text for both)
  src/
    unit.ts           the package's kind:'kit' unit: jobs, crons, grants, features, prompts
    config.ts         its config slice
    schema.ts         its schema slice: every table it owns, re-exported
    database.ts       its database view (KitDatabase / AiDatabase / …)
    relations.ts      the relation parts the shell's relations() spreads
    registry.test-d.ts  the test-only type registration for its alone typecheck (above kit-core)
    <area>/           a capability, a noun: org/, identity/, knowledge/, runs/
      <module>.ts     one concept per module: members.ts, invitations.ts
      tables/<t>.ts   the area's tables, one file per table (as today)
      internal/       modules other kit packages may import and an app may not (kit-internal)
    testing/          fakes the package ships for others' tests (kit-core, platform-cloudflare)
  tests/              its own tests (B2: tests follow their package)
```

Rules:

1. **A package that holds one capability is flat** (`kit-agents`, `kit-mcp`, `kit-sdk`, `kit-cli`,
   `kit-platform-cloudflare`, `kit-evals`). **A package that holds several has one folder per
   capability** (`kit-core`, `kit-ai`, `kit-contracts`). `kit-ui` keeps the React layout.
2. **Folder names are nouns for what the code is about**, never layers inherited from the app
   (`services/`, `api/`, `db/schema/pkg/`). `http/` is kit-core's one technical area: the
   middleware.
3. **A module's tier is visible in its path.** Public: anywhere but `internal/`. Kit-internal:
   under `internal/`. Private: not in `exports`. Today a copy cannot read a module's tier
   (step 8 D's note). With this rule, an app import containing `/internal/` is visibly wrong, to a
   person and to an agent.
4. **Standard root files** are present when the package has that kind of thing, and never named
   otherwise.
5. **Names:** packages `kit-<noun>`; files kebab-case for modules, PascalCase for components,
   `useX` for hooks (as today); tables keep their file names.

The resulting trees, two levels deep (module counts are today's files; the table at the end of
§1.5 maps every old folder):

```
kit-contracts/src/   registry/ (12: builders, the type registry)  ai/ (17)  routes/ (30)
                     plugins/ (2)  <area>.ts ×24 (access-requests, auth, errors, pagination…)
kit-core/src/        unit config schema database relations types units
                     db/ (client, tenant-scope, rls, helpers)       http/ (middleware ×20, route utils ×5)
                     identity/ (auth ×23, keys, sessions, idp, the identity-events router)
                     org/ (members, tenants, invitations, groups, grants, settings, access,
                           activity, notifications, admin, home; tables/ ×11)
                     permissions/ (×11 + member-ability, rules-sql, access-sql)
                     jobs/ (queue dispatch, cron, tenant tasks, job actor, handlers)
                     events/ (×4)  email/ (×3)  realtime/ (service, ws router)  features/
                     files/ (uploads ×2, storage, files tables)  observability/ (×9, span table)
                     platform/ (interface ×4)  testing/ (×8 fakes)
kit-ai/src/          unit config schema database relations
                     spend/ (budgets, tokens, usage, home-spend, ledger table)
                     models/ (client, providers, resolve, configs, egress-guard, errors, tracing,
                              rerank, decisions/, prompts/, agui; tables)
                     tools/ (agent-loop, surfaces, egress, governance, context…)
                     knowledge/ (documents, chunking, retrieval, ingest, files, facts/, handlers; tables)
                     chat/ (chat-turn, history, conversations, stats, compact, agui-route; tables)
kit-agents/src/      unit config schema database relations
                     runtime definition runs run-stream visibility timeline replay decisions …
                     (the 37 modules of services/agents, flat)  budgets feedback evals traces
                     workflow-body  tables/ (×14)  internal/
kit-mcp/src/         unit schema database  server authorization tools tokens settings …  routers/
kit-platform-cloudflare/src/  as today (database, queue, storage, notifications-hub, workflows…)
kit-ui/src/          components/ hooks/ lib/ stores/ styles/   (as today)
kit-sdk/src/         as today, flat (agent-runs, ai, db, jobs, knowledge, ui-kit, ui-wiring…)
                     plugin-types (was plugins/types)  schema-symbols (was db/schema/kit)
kit-cli/src/         as today (commands/, plugins/, utils/)
```

The exact old-folder → new-folder table is data, not prose (`LAYOUT` in `kit-packages.mjs`,
written in S0h and reviewed there). The trees above are the proposal it implements. Where a file's
area is ambiguous, the tie-break is "where would the README for that area send a reader".

### 1.5 Where do I find / where do I put

| Task | Where |
|---|---|
| Add a domain | `apps/web/src/<id>/` (scaffold, as today; CONCEPTS §20). Imports: `@rocketflare/kit-sdk/*`, `@rocketflare/kit-core/<area>/*` public modules, its contracts from `@rocketflare/kit-contracts/*` |
| Add a route and its page | Route in `apps/web/src/api/routes/` or the domain's `server/`; page in `ui/pages/` or the domain's `ui/`. Logic in a service the route calls; UI parts from `@rocketflare/kit-ui/components/*` |
| Add an agent or a tool | The domain's `server/agents/`; types from `@rocketflare/kit-agents/definition`, tools from `@rocketflare/kit-ai/tools/*` |
| Change what a role may do | `apps/web/src/kit.ts` (`withCells`), roles from `packages/shared/src/units.ts` (`docs/ROLES.md`) |
| Find how members are listed | `@rocketflare/kit-core/org/members` (service), `kit-contracts/routes/members` (contract), `kit-ui/hooks/useMembers`, `kit-cli/commands/members` |
| Find a kit table | `<package>/src/schema.ts` lists them; the file is `<area>/tables/<table>.ts` |
| Find a package's jobs or crons | `<package>/src/unit.ts` |
| Find a config key | `<package>/src/config.ts` (the slice); the app composes them in `apps/web/src/config.ts` |
| Change one kit component | `kit:copy-out kit-ui/components/X` (B2) into `ui/components/`; until then, a recorded local edit |
| Write a test against the kit | `@testkit/integration` and `@testkit/unit` (the alias stays, pointed at the test kit's package in B2) |

### 1.6 What B1 moves, and what waits

**B1 moves nine packages:** kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk and kit-cli. That is 703 files and 108.3k lines
(*measured*).

**B2 moves kit-tools, kit-testkit and kit-evals,** with the new upgrader. The reasons, each
measured or pinned:

- **The handover contract** (`d8d3f4b4`, `upgrade-replant.test.ts`). A 0.52.x copy's upgrader
  hands the run to the TARGET release's `scripts/upgrade.mjs` and copies all of `scripts/lib/`.
  The script must contain `UPGRADE_ROOT_ENV` and import nothing outside `scripts/lib`. Today its
  closure is 20 files and 16.8k lines (`upgrade.mjs` plus 19 libraries, `plugin-lib` and
  `surface` among them). So `scripts/upgrade.mjs` stays at that path **in every 1.x release**, as
  the refuser that names the replant. B2 cuts it down to a small refuser over a self-contained
  `scripts/lib/replant.mjs`. The 1.x upgrader proper is a `kit-tools` bin, and `scripts/` is left
  holding that refuser and the kit-only maintainer tooling.
- **Kit-only tooling:** 47 of kit-tools' files are `kitOnly` (the boundary lint, the ledger, the
  release cutter, the nudges, the codemod itself). The rename deletes them, so they cannot sit in a
  byte-identical package. Recommended: they stay in `scripts/`, which becomes the kit repository's
  maintainer folder.
- **Tests:** 581 test imports reach private modules (*measured*; 333 test files). 87 API test
  files use the test kit's private helpers. Moving the test kit is the same decision as moving the
  tests (§12 of the plan, spike 3 item 7). It belongs with it, not ahead of it.
- **The test kit imports kit-tools** (8: `test-db`, `source-roots`, `plugin-lib`, `migrate`…),
  and kit-evals imports the test kit (18). The three move together.

### 1.7 What changing the map costs, against Phase A

| Phase A artefact | Cost of D | Where |
|---|---|---|
| `PACKAGE_ROOTS` (folder-prefix map) | Becomes `LAYOUT`, old folder or file → new subpath; `subpathOf` reads it | S0h |
| `PACKAGE_ENTRIES` / `INTERNAL_ENTRIES` (430 + 130 strings) | Rewritten through the key map, generated, diffed | S0h |
| Ledgers (`docs/ledger/*.json`, 5012 rows) | Re-keyed. Proof: every old row maps to exactly one new row with the same hash. The dry run showed hashes do not move with paths (Part 8.1) | S0h |
| `kit-ai` context globs | Become folder claims (simpler) | S0h |
| Boundary, actor, conformance and thin-pages baselines (path-keyed lines) | Rewritten by the path map, never `--update`d, so a new line cannot hide | S2 |
| `docs/plugin-api.md`, `docs/plugin-surface.json` | Regenerated. Old plugin entries unchanged while stubs stand | S2 |
| `docs/KIT-API.md`, CONCEPTS, rules, skills | Subpaths in prose rewritten | S3 |
| Plugins' `uses` | Keyed by the entries plugins write (`@/plugins/api#x`): unchanged | none |
| Step 11's plugin 1.0 majors | Not published yet: they import the new names from the start | B3 |

Re-keying before the move (S0h) keeps the move itself a pure move. Every check that holds the move
to "nothing changed" (identical ledger hashes, identical CSS, Worker equal modulo paths) then
applies to it unchanged.

### 1.8 The structural questions for the owner (one line each)

1. **Insides by capability folders with one package shape (D), or today's insides (A)?** Recommend D.
2. **Rename `kit-sdk`?** Recommend no: "SDK" says "what you build a unit against"; the README says it.
3. **Rename `kit-core`?** Recommend no: `kit-server` and `kit-foundation` are no clearer; its folders carry the meaning.
4. **Kit-internal modules under `internal/` in the path?** Recommend yes: a copy and its agent can then see a module's tier.
5. **A package's guidance: `README.md` plus a `CLAUDE.md` of `@README.md`, sealed?** Recommend yes: no `KIT.md` split inside a package, which an app cannot edit anyway.
6. **B1 moves nine packages; kit-tools, kit-testkit and kit-evals move in B2 with the upgrader and the tests?** Recommend yes.
7. **`scripts/` becomes the kit-only maintainer folder plus the permanent 0.x refuser `scripts/upgrade.mjs`?** Recommend yes.
8. **`kit-contracts/kit/` renamed `registry/`?** Recommend yes; plugins name it only from their 1.0 majors.

---

## Part 2. The target tree after B1

### 2.1 Packages and their manifests

Each `package.json` is written by the codemod (*as written in the dry run*, with the fixes it
found):

- `name` `@rocketflare/kit-<x>`, `version` the kit's (lockstep), `"private": true` (vendored; npm
  publishing is later, #201), `"type": "module"`, `scripts.typecheck: "tsc --noEmit"`
  (`package-typecheck.test.ts`).
- `exports`: **one key per public and kit-internal module**, `"./<subpath>": "./src/<file>"`, no
  wildcard, `.` first. Types and code are the same file (no `types`/`default` split, no build).
  kit-ui adds `"./styles.css": "./src/styles/kit.css"`. A private module has no key, so it does not
  resolve by name: that is §10's "deep imports don't resolve", and the dry run proved it (a test
  importing `@rocketflare/kit-cli/api` failed to typecheck, which is the intent).
- `sideEffects: false`, except kit-ui `["**/*.css"]` (step 7 U8; *measured* effect in Part 8.2).
- `dependencies`: workspace links (`workspace:*`) to the kit packages it imports, plus the
  third-party libraries its source imports (*measured* lists below), on the workspace's versions.
- `peerDependencies` + the same name in `devDependencies`: every `UI_SHARED_LIBRARIES` name, plus
  `drizzle-orm` and `hono` (one copy, plan §11, §16). `typescript` and, for kit-ui,
  `@types/react` and `@types/react-dom` as dev dependencies (the dry run's kit-ui failed without
  them).

| Package | Third-party imports (*measured*) |
|---|---|
| kit-contracts | `zod`, `@casl/ability` (types), `@ag-ui/core` |
| kit-core | `hono`, `@hono/zod-validator`, `hono-pino`, `pino`, `drizzle-orm`, `postgres`, `@neondatabase/serverless`, `jose`, `openid-client`, `@casl/ability`, `zod` |
| kit-ai | `@anthropic-ai/sdk`, `@ag-ui/encoder`, `drizzle-orm`, `hono`, `zod` |
| kit-agents | `drizzle-orm`, `hono`, `zod` |
| kit-mcp | `@modelcontextprotocol/server`, `drizzle-orm`, `hono`, `hono-pino`, `zod` |
| kit-platform-cloudflare | none (`cloudflare:*` only) |
| kit-ui | `react`, `react-dom`, `react-router`, `@tanstack/react-query`, `zustand`, `zod`, `@heroicons/react`, `@casl/ability` (peers); `react-markdown`, `remark-gfm`, `date-fns` |
| kit-sdk | `drizzle-orm`, `hono`, `react`, `zod` |
| kit-cli | `chalk`, `commander`, `open`, `zod` |

`tsconfig.json`: extends `../../tsconfig.base.json`; `types: []` for neutral packages; `["node"]`
for kit-cli; the Workers runtime file for kit-platform-cloudflare (§8.3); kit-ui
`["vite/client"]` **or** (recommended, S0e) no Vite types, with the two `import.meta.env.DEV` reads
made a prop the app passes. `jsx: "react-jsx"` for kit-ui and kit-sdk. No `paths`, no `baseUrl`.
Each package above kit-core includes `src/registry.test-d.ts` with the two registrations of §18 B1
(the measured table: `AiSchema`/`AiConfig` for kit-ai, `McpSchema` with `McpConfig & AgentsConfig`
for kit-mcp and above).

### 2.2 How each tool resolves the packages: source, no build

**Recommendation: workspace source imports, no build step**, as `packages/shared` is today.
Evidence from the dry runs, with no tool config changed except the CSS `@import`:

- `tsc` (TypeScript 7) resolves `@rocketflare/kit-*` through `exports` under
  `moduleResolution: bundler`. Each package typechecks alone (kit-contracts with `types: []`,
  kit-cli with `["node"]`, kit-ui with its dev types), and the app's program typechecks them again
  under its registry, which §8.4 requires.
- **wrangler/esbuild** bundles them: Worker 5,607.79 → 5,608.27 KiB (gzip 1,099.86 → 1,099.92).
  After normalising module paths and identifier numbers, the bundle differs in 92 lines: the
  module keys, and 10 fewer lazy `init_*()` calls where a barrel now imports the package module.
- **Vite** builds them. The CSS is byte-identical. The JS start-up changes (Part 8.2).
- **esbuild for the CLI** bundles them: `cli.js` +2 KB, the same code in another module order.
- **vitest** runs them. The API project (187 files) and the UI projects pass, apart from tests
  that read kit files by path (Part 8).
- **drizzle-kit** follows imports into packages (spike 2). The dry run's `db:generate` with the
  analytics plugin installed wrote its migration as before.
- **Biome** lints them, as part of the repository (sealed packages leave lint in B2, §16).

A build step would add a second resolution mode (dist vs source), source maps for every stack
trace, and a watch process for `pnpm dev`. It would buy nothing B1 needs: nothing is published,
and hot reload of package files already works (spike 3).

### 2.3 What stays the app's after B1

- `apps/web/src`: routes, pages, `api/index.ts`, `worker.ts`, `config.ts`, `kit.ts`, `env.ts`,
  `brand.ts`, `ui/brand/`, `ui/{App,main,kit,nav}.tsx|ts`, `index.css`, `theme.css`, `units/`,
  `app*.ts`, the agents registry and examples, the schema barrel and `relations.ts`, the plugin
  barrels and `plugins/api/{index,peers,ui}.ts`, domains, plugin trees, `host/`. Unchanged.
- **Stubs** at the old paths of published plugin entries (§4.3).
- `apps/web/tests`: every test file (B2 moves package tests), the test kit, helpers and mocks
  (kit-testkit, B2), except the neutral fakes and binding fakes, which move as kit-core's and
  kit-platform-cloudflare's `testing/` (10 files).
- `apps/web/scripts`, `scripts/`: unchanged in B1.
- `apps/cli/src`: `cli.ts`, `app.ts`, `plugins/index.ts`, the plugin trees, the two stubs.
- `packages/shared`: the app's contracts (`units.ts`, `app.ts`, `contracts.ts`, the composers,
  barrels, domains' and plugins' contract trees), **plus a stub per public kit-contracts module**.
  Its `exports` map is unchanged (`./*` serves the stubs). Its `tsconfig.kit*.json` and
  `type-tests/` move to kit-contracts (S0f).
- `apps/evals`: unchanged (kit-evals is B2).

---

## Part 3. The codemod

`scripts/codemod/b1.mjs` (kit-only; library `b1-lib.mjs`, tests
`apps/web/tests/kit-only/codemod-b1.test.ts`). Committed with this design as a **dry-run tool**.
S2 completes it.

### 3.1 What it does

1. **Plan.** Classifies every file in the map's scope with the boundary lint's own classifier
   (`compileMap`/`classifyFile`), places each package file with `PACKAGE_ROOTS` (later `LAYOUT`),
   and fails on a file no root places or two files folded onto one destination. It prints files and
   lines per package.
2. **Graph** (`--graph`). Every module-path literal in the scope and around it (tests, configs,
   type tests, evals) is resolved with the lint's resolver. Package pairs become a graph; Tarjan's
   algorithm lists every cycle (exit 1); upward edges are listed.
3. **Rewrites** (`--imports`). Each literal that names a moved file, or sits in a moved file, is
   rewritten:
   - same package: relative between the new places, written the way the original was (extension
     kept for `.mjs`, `./x.js` for a `.ts` kept, a folder `index` kept as the folder);
   - another package, the shell, a domain, a plugin, a test or a config: by name,
     `@rocketflare/<pkg>/<subpath>`, **only through an entry** (public or kit-internal);
   - otherwise a problem: `private` (by name into a module the package does not export),
     `escape` (a package file reaching the shell).
   Literals covered: static imports and re-exports, `import()` with a literal, `typeof import()`
   types, `import x = require()`, `declare module '…'` (augmentations move to the declaring
   module, §18 spike 3 item 3), and the first argument of `vi.mock`, `vi.doMock`, `vi.unmock`,
   `vi.doUnmock`, `vi.importActual`, `vi.importMock`, `require`, `require.resolve`.
4. **Text paths** (`--strings`). It counts text that names a moved file by its repo path or its
   `apps/web`-relative path, by area. S2's version rewrites exact path strings in code, JSON,
   YAML and guidance, and never in history (`docs/upgrades/**`, `CHANGELOG.md`, `docs/plans/**`).
5. **Apply** (`--apply --root <scratch> --packages …`). It rewrites every importer in place, then
   `git mv`s the files. It writes each `package.json` and `tsconfig.json`, writes stubs for public
   modules a plugin imports, and adds workspace links to `apps/web`, `apps/cli`, `apps/evals` and
   `packages/shared`. It refuses its own checkout. It refuses a subset that imports a package that
   is neither moved nor in the subset. It is deterministic: the same base gives the same tree.
   `--private-relative` lets a test outside every package reach a private module by a relative
   path (the B1 state; B2 moves the tests).

### 3.2 What S2 adds to it (found by the dry runs)

| Gap found | Fix |
|---|---|
| Rewrote the vendored `example-feature`'s imports, so its manifest's `uses` went stale and `plugin add` refused | Leave every plugin tree's imports alone: the vendored plugin then exercises the stubs exactly as a published one does, and moves in B3 |
| Wrote stubs for kit-internal modules, which `kit:boundaries` then flagged as shell → internal crossings | Stubs for **public** modules only (fixed in the committed script) |
| Stubs written over the moved file break git's rename detection: 1,129 files, 16,086 insertions in the diff | Two commits in one merge: (1) `git mv` and rewrites, (2) stubs as new files. With copy detection the same change is 3,844 insertions |
| CSS `@import "./styles/kit.css"` not rewritten | Rewrite CSS `@import`/`@source` that name moved files (`index.css` → `@rocketflare/kit-ui/styles.css`) |
| The map does not know a package has moved | `kit-packages.mjs`: a package whose folder holds a `package.json` is claimed by its folder (its globs empty), its root is `packages/<id>/src/`; `packageEntries` claims by folder; stubs classify as shell. Patched into the dry run's map, where `kit:boundaries` then passed and the ledger checked identical; S0g builds it properly with fixtures |
| kit-ui alone lacks `@types/react`, `@types/react-dom`, Vite's types | Dev dependencies; S0e removes the Vite reads |
| Biome import order and JSON format after the rewrite (21 diagnostics) | `pnpm lint:fix` over the changed files as the last step |
| Guidance files (`KIT.md`, `CLAUDE.md`) in emptied folders are ignored by the map | S3: each package gets README/CLAUDE.md; emptied folders' guidance is folded in and the stubs deleted |
| `.rocketflare.json` globs (`core`, `guidance`, surfaces) name old paths | Rewritten by the path map; surfaces per S0c |
| `PACKAGE_ROOTS` folds folders by prefix | `LAYOUT` (S0h) |

### 3.3 Stubs: which, for how long, for whom

**For whom:** only importers the kit does not own and cannot rewrite, which means published
plugins built against 0.52, and the vendored `example-feature` standing in for them. The kit's own
code, its tests, the app's shell and the domains are rewritten to package names. A stub is never
an import path the kit itself uses (S2 adds a check).

**Which** (*measured* against both plugin repositories' current imports):

| Old path a plugin imports | Stub | Count in the plugin repos |
|---|---|---|
| `@/plugins/api`, `@/plugins/api/peers`, `@/plugins/api/ui` | none needed: they are shell files and stay; their own imports are rewritten | 343, 28, 103 |
| `@/plugins/api/ui-wiring` | `apps/web/src/plugins/api/ui-wiring.ts` → `@rocketflare/kit-sdk/ui-wiring` | 20 |
| `@/plugins/types` | `apps/web/src/plugins/types.ts` → `@rocketflare/kit-sdk/plugins/types` | 1 |
| `@/db/schema/kit` | `apps/web/src/db/schema/kit.ts` → `@rocketflare/kit-sdk/db/schema/kit` | 44 |
| `@rocketflare/shared/<module>` (every public kit-contracts module: declared "every shared module") | `packages/shared/src/<module>.ts` → `@rocketflare/kit-contracts/<module>`, 77 stubs | 10 distinct modules used (`plugins/api`, `pagination`, `errors`, `tenants`, `groups`, `ai/agents`, `ai/embeddings`, `ai/prompts`, `ai/interrupts`, `ai/config`, `ai/evals`) |
| CLI `'../api'`, `'../types'` from `apps/cli/src/plugins/<id>/` | `apps/cli/src/plugins/{api,types}.ts` → `@rocketflare/kit-cli/plugins/*` | 10 |
| `@testkit/*` | **no stub**: the alias is re-pointed when the test kit moves (B2); in B1 it does not move | 89, 23 |
| `@/db/client` (the sites plugin's recorded crossing, `vi.mock` and `typeof import`) | **no stub works for `vi.mock`**: a mock of the stub does not intercept the package module the host imports. The crossing is recorded through sites 0.13.1; the current sites release must not use it, or must mock `@rocketflare/kit-core/db/client` | 3 |

**Class identity** holds: a stub is `export * from '<package module>'`, so `HttpError` from the stub
and from the package are one class (spike 3's 403-to-500 failure needs two module instances, and
a stub makes none). The API suite's error mapping passed in the dry run.

**The five kit-internal kit-contracts modules** (`ai/decisions`, `ai/models`, `ai/traces`, `idp`,
`kit/name`) get no stub. A plugin could import them under "every shared module". No published
plugin does (checked). Their 55 plugin-entries ledger rows go: the only ledger change the dry run
produced.

**How long:** until every published plugin has its 1.0 major importing package names. Step 11 puts
those majors **after kit 1.0** (its §4: "Phase B, one major per plugin, after kit 1.0"). The plan's
§18 lists B3 (move the plugins) **before** B5 (release 1.0). That disagreement is open question
O1. Under step 11's order, the stubs ship in 1.0.0 as deprecated paths and go in the first minor
after the last plugin major (≥ 1.1, by the one-minor rule). The stubs are ledgered through
`plugin-entries.json`, so their removal is a declared `removed` row.

### 3.4 Generated files: regenerated, never edited

`docs/ledger/*.json` (`pnpm kit:ledger`), `docs/plugin-api.md` and `docs/plugin-surface.json`
(`plugin-api-doc.mjs`), `worker-configuration.d.ts` (unchanged), the roles table (unchanged), the
plugin barrels (re-written by `plugin-lib`'s writer: **its templates name `@rocketflare/shared/…`
and must be updated**, found by the dry run's barrel-writer test), `pnpm-lock.yaml`
(`pnpm install`), each package's README public-module table (new generator, S3).

### 3.5 Tests: what moves in B1

Only the test **support** that is package code moves: the eight neutral fakes
(`tests/mocks/{email,jobs-queue,limits,models,public-site-switches,realtime-hub,runs,storage}.ts`)
become `kit-core/src/testing/`, and the two binding fakes become
`kit-platform-cloudflare/src/testing/`. Every test file stays where it is, its imports rewritten.
The 236 imports of private modules (from 94 test files for the nine packages) become relative
paths into the package's `src/`. That is a deliberate, visible interim state, with one list (the
codemod's report). B2's "tests follow their package" removes it.

---

## Part 4. The order of work

Every slice ends green on the full gate (`pnpm gate`, `kit:ledger --check`, `kit:boundaries`,
`kit:thin-pages`, `release-check --unreleased`), with the two CI plugins installed for the plugin
run (working rules, §22).

### 4.1 One move, not one per package: the evidence

- **Speed.** Planning the whole map takes 1.3 s; applying three packages took 8.6 s. Re-running
  from a clean base is cheap, so the move is regenerated, never rebased.
- **Every package touches the same files.** kit-contracts alone rewrote 750 files; with kit-cli
  and kit-ui it was 890; the nine together rewrite 1,226. Nine slices would re-touch most of those
  files nine times, conflict with parallel work nine times, and need the interim map rule and
  stubs at every state between them.
- **Reviewability does not come from small diffs here.** Nobody reads 1,226 files of import lines.
  The review is the report plus the invariants: ledgers byte-identical (or identical under the
  S0h key map), CSS identical, Worker equal modulo paths, the same tests passing. Those hold for
  one move exactly as for nine.
- **The fallback is proven.** Partial moves work (two dry runs): if the single move stalls, it can
  be cut into contracts+cli+ui, then core+ai+agents+mcp+platform+sdk, with no tool change.

### 4.2 Slices

| Slice | What | Size | Risk / rollback |
|---|---|---|---|
| **S0a** Cut the escapes | `package-info.ts`: the CLI's version comes from `cli.ts` (`CliNames`), not a JSON import. `identity.ts` → `units/sso.ts`: the SSO policy reaches kit-sdk as a value (the baselined shell crossing; step 12's open line) | ~6 files | Low; normal revert |
| **S0b** Empty `SPLIT` for the nine | `prompts.ts`'s example prompts to the shell (the example recipes edit it); re-check `abilities.ts`, `chat` route, `ChatPage`, `FactsBrowser` (§22 says thin; drop them from `SPLIT` or fix) | ~10 files | Medium (example recipes); `examples-removed` CI job |
| **S0c** Surfaces off package files | 40 surface entries name a file the move seals (*measured*): `feature-chat`, `-agents`, `-knowledge` list package files; `example-cli-commands` lists `members`, `keys`, `activity` in kit-cli; `demo-seed` lists `deterministic-embedding.ts`; `example-agent-*` edit `prompts.ts`. Per §8.9, a feature surface becomes its scaffold (route, page, nav, registration in `kit.ts`); the CLI example becomes the registration lines in `cli.ts` | manifest + recipes + `kit-manifest`/`example-recipes` tests | Medium; owner Q O3 |
| **S0d** Plugin trees not rewritten | The codemod leaves every plugin tree's imports alone, with a test (folded into S2) | in S2 | — |
| **S0e** kit-ui without Vite types | `import.meta.env.DEV` (2 sites) becomes a prop or a kit-ui flag set by `createKitUi` | 3 files | Low |
| **S0f** kit-contracts' type tests | `packages/shared/{tsconfig.kit*.json,type-tests/}` belong to kit-contracts; make their paths package-relative so the codemod moves them | ~6 files | Low |
| **S0g** The map knows a moved package | Folder claim, `packageEntries` by folder, stub classification, `subpathOf` for moved files; fixtures in `kit-boundaries-lib.test.ts`; `repoRoot` threaded (the dry-run patch read the real tree under fixtures and broke two fixture tests) | `kit-packages.mjs` + tests | Low |
| **S0h** The layout (if Part 1 D is approved) | `LAYOUT` data and `subpathOf` over it; entry lists re-keyed; ledgers re-keyed with a hash-equality check through the key map; kit-ai contexts as folders; `KIT-API.md` examples | ~10 files, 560 entry strings, 12 ledgers | Medium: every subpath changes. Before 1.0, nothing published depends on them |
| **S0i** Path-independent guards | Tests that read kit files by computed paths (`path.resolve(__dirname, '../../src/ui') + 'styles/kit.css'`) go through one helper over the map, so the move needs no hand edits. *Measured:* 16 test files failed this way in the dry runs; the scan counts 254 mentions in 94 code files for the nine | ~40 files | Low |
| **S1** — | No empty-package scaffolding slice: the codemod writes manifests with the files, and an empty package proves nothing the dry run did not | — | — |
| **S2** The move | Run `b1.mjs --apply` on the integration branch's tip for the nine. Commit 1: moves and rewrites. Commit 2: stubs, manifests, workspace links, `pnpm install`, `lint:fix`, baselines rewritten through the path map, generated files regenerated. Then the gate | ~1,226 files rewritten, 703 moved; about 4k inserted lines with copy detection | High by size, low by kind; revert the merge commit, re-run on a later base |
| **S3** Guidance and docs | Per package README + `CLAUDE.md`; fold the emptied folders' `KIT.md` (`services/{agents,ai,knowledge,mcp}`, `middleware`, `permissions`, `db`, `db/schema`, `ui/lib`, `workflows`, `queues`) into them; `.claude/rules/kit/*.md` `paths:` globs; CONCEPTS, KIT-API, SETUP/DEPLOY paths; `rf-*` skills; `kit-guard-rules.mjs` (78 path mentions); `guidance` lists in `.rocketflare.json`; porting fragment (replant class) | ~60 files | Low |
| **S4** Guards that name files (§18 B1) | `driver-results` exempt `src/db/client.ts`; `unscoped-allowlist` keys; `schema-slices` (`pkg/*.ts`, barrel lines); composition tests (`platform-ai`, `platform-jobs`, `agent-directory`, `plugin-context-platform`); `ui-sources` `@source` globs per UI package; `shared-imports` (5 failures in the dry run: its scan of `packages/shared/src/kit`); `platform-conformance-imports` allowlist (4); `release-lib`'s audit cadence globs; `rename-safe-identifiers` and `runtime-names` allowlists; `kit-conformance` callers; `example-recipes`. Most land in S2 by the string rewrite; S4 is what remains, by hand, measured on S2's tree | ~20 files | Low |
| **S5** Bundle ceilings | Home's lazy view moves 23.6 → 25.8 kB with kit-ui's `sideEffects` (Part 8.2): raise the ceiling to the measured value with the reason (owner decision of 2026-12-02), and re-set both ceilings before 1.0 | 1 line | Low |

S0a–S0i are independent and can be built in parallel (S0g before S0h). S2 runs after all of them.
S3–S5 can be in S2's merge or follow it at once.

---

## Part 5. Every B1 item and every Phase B item of §22, mapped

### 5.1 §18 B1's list

| Item | Slice |
|---|---|
| `package.json` named `@rocketflare/kit-<name>`, `typecheck: tsc --noEmit`; tsconfig with no paths/baseUrl, explicit types | S2 (codemod; dry run passes `package-typecheck`'s shape) |
| Exports follow the entry rule `source-roots.mjs` resolves | S2. `exports` lists files explicitly; the entry rule (`x.ts` or `x/index.ts`) is what the codemod writes. Note that `packageSpecifierTarget` ignores `exports`, so S4 makes it read them |
| Rewrite `@/`, `@testkit` and relative imports leaving a package; a package's tests use the test kit by name | S2 (imports); tests by name: B2 (no package test moves in B1) |
| Path-keyed guards: map globs and kit-ai contexts; `driver-results`; `unscoped-allowlist`; `schema-slices`; composition tests; `ui-sources` | S0g, S0h (map, contexts), S4 (the rest) |
| `DECLARED_PACKAGE_ENTRIES` (kit-sdk, kit-contracts, kit-testkit): settle, and whether published names become package names | Settled for B1: the plugin-facing packages are kit-sdk, kit-contracts, kit-cli's two plugin entries, and kit-testkit (B2). Published names stay the old paths through stubs until each plugin's major (O1) |
| `UI_PACKAGES`, `CONTRACT_PACKAGES` | Unchanged (`kit-ui`, `kit-contracts`) |
| kit-ui's `package.json`: exports from `KIT_UI_ENTRIES`, `styles.css`, no wildcard, `sideEffects: ["**/*.css"]`, peers, own deps; `ui-single-copy` | S2 (dry run: written, single copy held, CSS identical) |
| `@/ui/<entry>` → `@rocketflare/kit-ui/<entry>`; `index.css` → `@rocketflare/kit-ui/styles.css`; refuse while the `internal` baseline has a line | S2 (imports done in the dry run; CSS by hand there, codemod in S2; the internal baseline is empty) |
| kit-ui's own tests move with the package | B2 (tests). In B1 they reach private kit-ui modules relatively: 83 imports, *measured* |
| `vite.config.ts` start-up rule survives; check the printed start-up | Survived (Part 8.2); S5 for Home |
| The carrier registration per package (`registry.test-d.ts`) | S2 writes it for the six packages above kit-core in B1 |
| B3: a plugin package's anchor | B3 |
| Spike 3 item 3: stubs, one class identity, `sideEffects`, server-only vs pure entries, augmentations at the declaring module | Stubs §3.3; identity holds; `sideEffects` S2; entries are per module (no barrel pulls a server module into the UI); `declare module` rewritten to the package's module (5, passed typecheck) |

### 5.2 §22 items tagged for Phase B

| Item | Where |
|---|---|
| Per-package alone typecheck + test-only registration (step 6) | S2 |
| Deep imports stop resolving; kit-ui area barrels (§10, N-UI) | S2 (no wildcard). Area barrels: none added; step 8 measured that they pull lazy code to start-up, and the measured `sideEffects` effect (Part 8.2) is the same mechanism |
| `agent-run.ts` moves with the manifest | S2 + S0c (the `feature-agents` surface anchor) |
| Three sites entries in `PUBLISHED_PLUGIN_CROSSINGS` | B3 (sites' major); `@/db/client` has no working stub for `vi.mock` (§3.3) |
| `.claude/settings.json` hooks become kit-tools bins | B2 |
| Package database tests stay in the app's `api` projects | B1 keeps them there; B2 decides |
| `@testkit/unit` builds its platform with `cloudflarePlatform` at six sites | B2 (test kit) |
| Plugin-facing packages; tests import the test kit by name; plugin packages are surfaces | B1 settles the first (above); the rest B2/B3 |
| Registry keys not in the ledger; the upgrader's export scan | B2 |
| The 33 actor-baseline functions | Unchanged by a move; they shrink when touched (B2+) |
| `SPLIT` entries | S0b |
| The 1.0.0 handover (`scripts/upgrade.mjs` + `scripts/lib`) | Untouched in B1; B2 (§1.6) |
| The "Gate on a renamed copy" CI job | Must run on S2's tree: the rename must leave `packages/kit-*` byte-identical (§6) |
| Ten pending breaking fragments with no `app_steps` | Moot for apps: 1.0.0 is the replant release (owner, 2026-12-03). B1's own fragment is a replant-class note |
| Four doc comments that still name the kit (runtime names allowlist) | S3 |
| Porting notes' form for step 5 | Owner decision: replant release; none needed |

---

## Part 6. What changes for the tooling

| Thing | Change in B1 |
|---|---|
| `scripts/rename.mjs` | Must skip `packages/kit-*` entirely (principle 9). A test asserts that a renamed copy's packages hash equal to the kit's: the first `kit:verify`. `rename-lib`'s three `apps/web/src` paths re-pointed |
| Upgrader and manifest | Not changed in B1 (B2 replaces it). `.rocketflare.json` `core` globs (22, matching 971 package files) are rewritten by the path map; surfaces per S0c; `guidance.kit` lists the package READMEs |
| `kit-guard` | `kit-guard-rules.mjs` names 78 `apps/web/src` paths for its seam advice: re-keyed by the path map. The sealed tier for `packages/kit-*` is B2 |
| `pnpm examples` | Recipes that edit package files (S0c) are gone; the command needs no change |
| Plugin tooling | `plugin-lib.mjs` barrel templates (`@rocketflare/shared/…` imports) and its 32 `apps/web/src` mentions; `surface.mjs`'s `LEDGER_ENTRIES` keep the old import labels (stubs) with new `file`s; `docs/plugin-api.md` regenerated |
| Ledger | Paths unchanged (rows keyed by subpath); re-keyed only by S0h |
| CI (`kit.yml`) | One `apps/web/src` mention; job list unchanged. The plugin job proves the stubs |
| `KIT.md`, rules, skills, docs | S3 |
| Start-up bundle | Measured (Part 8.2): −6.7 kB gzip at start, +2.2 kB for Home's lazy view, 79 → 86 chunks |
| Copies' `CLAUDE.md` stubs | None exist in a copy for 1.0 (replant brings a fresh tree). In the kit, the stubs of emptied folders are deleted with their `KIT.md` |

---

## Part 7. Risks and open questions for the owner

| # | Question | Recommendation |
|---|---|---|
| O1 | Plugins' 1.0 majors: before 1.0.0 (plan §18, B3 before B5) or after it (step 11 §4)? It decides whether the stubs ship in 1.0.0 | After, as step 11 says. Stubs ship in 1.0.0, deprecated, and go in the first minor after the last major |
| O2 | The structure questions of §1.8 | As recommended there |
| O3 | The CLI's `members`, `keys`, `activity` commands: examples (the manifest) or sealed generic commands (§8.10)? | Sealed commands; the example is their registration in `cli.ts` |
| O4 | One move for the nine packages (§4.1) | Yes |
| O5 | Tests in B1 reach private modules by relative path (236 imports) until B2 | Yes, as a listed interim state; the alternative, promoting test-only modules to entries, enlarges the public API for tests' sake |
| O6 | kit-ui's `sideEffects` shrinks start-up by 6.7 kB and grows Home's view past its ceiling | Accept; raise Home's ceiling to the measured value now, re-set both before 1.0 |
| O7 | `scripts/` after B2: kit-only maintainer tooling plus the permanent `scripts/upgrade.mjs` refuser | Yes |

Risks:

- **Concurrent work.** The move rewrites 1,226 files. Every open branch conflicts. Mitigation: the
  move is regenerated on the tip, and open branches merge the tip, then re-run the codemod's
  rewrite on their own new files: the same script, `--packages` over the already-moved set.
- **A plugin that `vi.mock`s a moved module** loses the mock silently (sites' `@/db/client`). Only
  one recorded case exists. The plugin run catches a behavioural difference only if a test depends
  on it.
- **Module init order** changed in the Worker (10 lazy inits fewer). The test suite passed, but an
  import-time side effect in kit-core would show here first. `sideEffects: false` on server
  packages is not yet proven by a full-move build.
- **Text paths** in prose the scan cannot see (computed paths, paths in strings split over lines).
  The measured residue was 16 test files for three packages. The full move will have more; S0i
  shrinks it beforehand.

### Claims not verified

- The full nine-package move was planned (counts above) but **applied only for three packages**
  (kit-contracts, kit-cli, then with kit-ui). kit-core, kit-ai, kit-agents, kit-mcp,
  kit-platform-cloudflare and kit-sdk were not moved, so the Worker bundle with server packages as
  workspace packages, `sideEffects: false` on them, and drizzle-kit over moved tables are unproven
  here (drizzle-kit is proven by spike 2).
- The driver suite under `neon` did not run (the test runner stops at the first failed step). The
  move did not touch `db/client.ts`.
- `wrangler dev`, Vite's dev server and hot reload of a package file were not run (spike 3 ran them).
- The re-layout (S0h) was not prototyped. The claim that ledger hashes do not move with paths rests
  on the three moved packages' rows being identical.
- Only the analytics plugin was installed on the moved tree; web-knowledge (the second CI plugin)
  and the commercial plugins were not.
- The `LAYOUT` trees in §1.4 are a proposal from folder and file names, not from reading every
  module.

---

## Part 8. Dry run results

Scratch clones of `kit/1.0-phase-a` at `90e0cb39` under `/tmp`, `pnpm install --prefer-offline`,
Node 26, the shared test Postgres on :5433 (a database per checkout). Deleted afterwards.

### 8.1 Run 1: kit-contracts and kit-cli

`node scripts/codemod/b1.mjs --apply --root /tmp/… --packages kit-contracts,kit-cli`

- **Applied in 2.5 s:** 114 files moved, 750 files rewritten (1,444 specifiers: 1,431 by name,
  3 `declare module`), 84 stubs (79 once limited to public modules).
- **Problems reported:** 10 (9 tests importing private modules, 1 escape: `package-info.ts`).
- **`pnpm typecheck`:** 19 errors in `apps/cli/tests` (the private imports) and 1 in a kit-only
  test. Every package typechecked alone: kit-contracts with `types: []`, kit-cli with `["node"]`.
  After pointing the 10 imports at the package files: **green**.
- **`pnpm lint`:** 21 diagnostics (import order and JSON format); after `lint:fix`, **clean**.
- **`pnpm build`:** **green.** Worker 5,607.79 → 5,608.27 KiB (gzip 1,099.86 → 1,099.92),
  differing only in module keys and 10 fewer lazy `init_*()` calls. CLI +2 KB (module order and
  identifier numbering only). UI start-up 195.8 → 194.8 kB gzip (+0.2 kB in the plugins chunk).
- **`pnpm test`** (3 min 1 s): cli 282/282, evals 50/50, web `api` 187 files all passed; the
  second pass 422 of 435 files, 6,464 of 6,494 tests. **All 30 failures are guards and tooling
  that name files or allow-list specifiers:** `shared-imports` (5), `platform-conformance-imports`
  (4), and kit-only `kit-boundaries`, `kit-manifest`, `plugin-lib`, `surface`, `ledger-hash`,
  `kit-conformance`, `release-lib`, `example-recipes`, `rename-safe-identifiers`,
  `runtime-names-rename`, `actor-rule`. No API, UI or driver test failed.
- **With the map patched** to know moved packages (S0g's shape): `kit:boundaries` **ok**, every
  baseline unchanged. `kit:thin-pages` ok. `kit:ledger --check`: **all twelve package ledgers
  byte-identical**. `plugin-entries.json` lost only the 55 rows of the five kit-internal shared
  modules that no longer have stubs.
- **The analytics plugin 3.18.0, installed unmodified from its tag:** `plugin add` found all 109
  symbols it uses in the ledger. Typecheck green. Its tests pass: api 94 (after `db:generate`),
  ui 26, config 38. `plugin check` failed only on the vendored `example-feature`, whose imports the
  codemod had rewritten (§3.2).

### 8.2 Run 2: kit-contracts, kit-cli and kit-ui

- **Applied in 8.6 s:** 295 files moved, 890 rewritten (2,290 specifiers; 83 private imports from
  tests made relative), 84 stubs.
- **Typecheck:** kit-ui alone failed until `@types/react`, `@types/react-dom` and Vite's client
  types were added (2 `import.meta.env.DEV` reads). Then **green**; lint clean after `lint:fix`.
- **Build:** the CSS is **byte-identical** (same hash). JS chunks 79 → 86. Start-up (4 files):
  196.3 → 189.6 kB gzip. With `sideEffects` declared, the bundler drops 18 modules of the
  `components/shared` barrel from the entry (`Modal`, `PageHeader`, `RunsChart`,
  `PaginationControls`, `SearchInput`…) into their pages' chunks. Home's lazy view grows
  23.7 → 25.8 kB, so `check-ui-bundle` **fails its 24 kB ceiling** (S5). Worker unchanged from
  run 1.
- **UI tests:** 106 of 109 files pass; the 3 that fail read kit-ui files by path (`kit.css`,
  `dev-accounts.ts`).
- **Diff:** 1,129 files. Without copy detection: 16,086 insertions, because stubs over moved files
  defeat rename detection. With `-C --find-copies-harder`: 3,844 insertions (§3.2).

### 8.3 The full plan (not applied)

| | All twelve | The nine of B1 |
|---|---|---|
| Files moved | 991 (186.3k lines) | 703 (108.3k lines) |
| Specifiers rewritten | 7,434 in 1,402 files | 5,949 in 1,226 files (4,942 static by name, 655 relative, 101 dynamic, 5 `vi.mock`, 5 `declare module`, 2 `typeof import`) |
| Cannot resolve by name | 589 (581 from tests; 3 escapes) | 236 test imports of private modules (made relative); 2 escapes (S0a) |
| Text naming a moved file by path | 4,070 mentions | 1,534: code 254 in 94 files; guidance 140 in 34; manifests 171 in 4; other 44; history 825 and plans 100, never rewritten |
| Cycles | none | none |

---

### As built: S0a, S0e and S0f (`kit/b1-cuts`, 2026-12-03)

**S0a, the two escapes.** `CliNames` gained a required `version`; `cli.ts` imports its own
`package.json` and passes `version: pkg.version`, and `api.ts` sends `<bin>-cli/<version>` (a
context built by hand without names sends `<bin>-cli`). `package-info.ts` is deleted, with its
entry in `CLI_ENTRIES` and `KIT_ROOT_NAMES` and its two ledger rows. In the plugin SDK,
`identityFor(c, pluginId, sso)` takes the `SsoCheck` as a required value; the shell barrel
`plugins/api/index.ts` binds it from `units/sso` through a function-scope import, so a plugin's
`identityFor(c, id)` and `plugin-entries.json` are unchanged (the sso plugin at `sso-v0.12.0` calls
only that two-argument form). The test kit's identity conformance suite passes a check over the
host's units. Measured: the built CLI's `--version`, `-V`, `--help` and the User-Agent of `status`
and `whoami` are byte-identical before and after (`0.1.0`, `rocketflare-cli/0.1.0`). The boundary
baseline lost its shell line; the codemod's `escape` count went 3 → 1, the one left being
`tests/kit/integration.ts` → `tests/ui/helpers/renderWithProviders.tsx` (B2). Passing a check
that always allows made three SSO identity tests fail, so the binding is exercised.

**S0e, kit-ui without Vite's types.** `<KitUiProvider dev>` (default false), read by
`useDevBuild()` (false with no provider); `ErrorBoundary` and `ProtectedRoute` use it, and the
app's `App.tsx`, which already reads `import.meta.env` for the query devtools, passes
`dev={import.meta.env.DEV}`. No `import.meta` is left in kit-ui's files. A flag through
`createKitUi({ dev })` was tried first and dropped: `ui/kit.ts` is compiled by programs with no
Vite types (`apps/evals` reaches it through `@/plugins/api/ui`), so it cannot read
`import.meta.env`. Measured with `pnpm web build:ui`: same 92 assets, start-up 195.8 kB gzip and
Home 23.6 kB both unchanged at the checker's precision; only `index.js` changed size, +171 B raw
and +50 B gzip (the second context and the ternary). The app's flag folds to `dev:!1`, so
production shows the same text, but the fallback now holds a runtime `r?e.message:` ternary where
the build used to leave only the literal: the "dev branch" is a property read, with no string of
its own to grep. The TanStack devtools branch in `App.tsx` is still eliminated (no devtools chunk
or string before or after). Not verified: the dev server by hand (ports 3000/3001 are off limits
here); under the vitest transform, a dev-mode one, `import.meta.env.DEV` is true.

**S0f, kit-contracts' type tests.** Their paths were already relative to the package
(`../../src/kit/*`, `src/kit/**/*`, `../../tsconfig.base.json` at the same depth); only two
comments named `@rocketflare/shared`. The planner now has `COMPANIONS` (b1-lib, tested):
`packages/shared/type-tests/` and `tsconfig.kit{,-fixture}.json` move beside kit-contracts'
`src/`, count as its own files (so their imports stay relative: 0 rewrites, where the plan had 32
by-name rewrites before), and `--apply` adds the moved programs to kit-contracts' `typecheck` and
removes them from shared's. Proved on a scratch clone with `--apply --packages kit-contracts`: 95
files moved (85 + 10), kit-contracts' typecheck runs all three programs and passes, `pnpm -r
typecheck` runs them, and breaking one `Assert` in `kit-alone/alone.ts` fails it (TS2344); the same
break in today's tree fails `@rocketflare/shared`'s typecheck. Left for S2 and S0h:
`scripts/lib/ledger-hash.mjs` names `packages/shared/type-tests/kit-fixture/units` by repo path
without an extension, which the string rewrite (needles carry `.ts`) will miss, and
`ledger-hash.test.ts` pins it; the tsconfigs' `src/kit/**/*` globs are JSON the codemod does not
rewrite, so S0h's `kit/` → `registry/` must change them; `--apply` leaves the emptied
`packages/shared/type-tests/` folders on disk (untracked, harmless).

---

## As built: S0g, the map knows a moved package

Built on `kit/b1-map` (2026-12-03), in `scripts/lib/kit-packages.mjs`, the classifier in
`scripts/lib/kit-boundaries.mjs`, and two lines of the codemod. Fixtures in
`apps/web/tests/kit-only/kit-packages-moved.test.ts` (15 tests; every rule below was mutated
and a test failed each time).

- **Moved** means `packages/<id>/package.json` exists in the checkout handed in (`isMoved`,
  `movedPackages`). `compileMap({ repoRoot })` (or `{ moved }`) empties a moved package's globs
  and keeps them as `old`; without a root nothing has moved, so the map never reads a tree it was
  not given. `analyse` and `planMove` pass theirs.
- **The folder is the only claim** for a file under `packages/kit-<x>/`, whatever another glob
  says. Contexts divide `src/` only; a moved kit-ai's context globs are relocated with it.
- **One seam for the layout:** `movedPathOf(id, oldPath, roots)` (old path or glob → path in
  the package). `subpathOf` reads a moved file under `src/` and an unmoved one through it; the
  codemod's `destinationOf` is it. S0h replaces its body with the `LAYOUT` lookup; contexts then
  need folder claims, since a table has no row for a glob.
- **Entries:** `packageEntries` reads a moved package from its folder under the same subpaths.
  The lists stay in the map (they carry the tier; `exports` cannot), and `exports` is a generated
  copy held to them: `expectedExports`/`exportsDrift`, reported by `kit:boundaries` as a problem
  of `packages/<id>/package.json`. `EXTRA_EXPORTS` holds kit-ui's `./styles.css`; the codemod
  reads it.
- **Stubs:** a file whose statements are only re-exports of one `@rocketflare/kit-<x>[/<sub>]`
  specifier, at least one `export *` (`stubTarget`), at an old path of a moved package, is shell
  with `stub` set. It must name a public module, and the one that moved from that path; else, and
  for any other file at an old path, a problem (never baselined). A plugin's import of a stub at a
  declared entry is declared. Reports count an import of a stub as one of its module.
- **Unmoved tree:** the boundaries output, baselines, ledgers, `docs/plugin-api.md` and
  thin-pages regenerate byte-identical; every file's classification, every violation list and
  every package's entries are identical. The only differences are kit-tools' own line counts and
  one edge (`b1-lib` → `kit-packages`), from editing those files.
- **Scratch proof** (kit-contracts, kit-cli, kit-ui moved by `b1.mjs --apply`, map unpatched):
  `kit:boundaries` ok with every baseline unchanged, its entries table identical; the twelve
  package ledgers byte-identical; `plugin-entries.json` loses 55 rows (47 of the five kit-internal
  contracts modules, 8 of the three private ones: no stub for either); `kit:thin-pages` and
  `plugin-api-doc --check` ok; entries' subpaths and tiers identical for all twelve packages.
  Hand edits, none in the map: kit-ui's `@types/react`/`@types/react-dom` (the ledger's type
  walk needs them, §3.2), and restoring `example-feature`'s imports (S0d), after which
  `pnpm plugin check example-feature` passed. Seen there: `package-info.ts` now resolves to
  kit-cli's own `package.json` (S0a's escape).
- **Not verified:** a move of the six server packages on a real tree (the all-nine fixture
  checks every real file's package, context and subpath, and every entry, by path); the gate on
  a moved tree.
- **Left for S0h / S2:** S0h, `movedPathOf`'s body and contexts as folders. S2 writes `exports`
  from `packageEntries` (`expectedExports`), keeps `EXTRA_EXPORTS`, and passes `repoRoot` from
  the guards that still call `compileMap()` bare (`runtime-names-guard`, `schema-slices`: S0i's).

### As built: S0i, path-independent guards

- **The helper:** `scripts/lib/kit-files.mjs` (+ `.d.mts`), beside `source-roots.mjs`. It ships to
  copies and plugin hosts (not `kitOnly`; the upgrader hands over all of `scripts/lib`), so a guard
  a copy keeps still runs after the rename deletes the map. A kit file is named by key,
  `<package>/<subpath>` (`kit-ui/styles/kit.css`, `kit-core/db/client`): `kitFile`, `kitDir`,
  `kitFiles(key | keys, { match })`, `readKitFile`, `fileOf` (a key or an app path), `importTarget`
  (what a specifier names, through a moved package's `exports`), `kitPackageMoved`. A package with
  `packages/<id>/package.json` has moved and is read under its `src/`; one that has not is read
  through `IN_PLACE_ROOTS`, a copy of the map's roots. The kit-only `kit-files.test.ts` holds those
  roots equal to `PACKAGE_ROOTS`, places every classified package file (in place or moved, stubs
  skipped) at its key, and checks every literal key in tests and scripts against the classifier: a
  file key names a file of that package; a folder key holds all of the package's files under it and
  is listed with every other package that has files there. No change to `kit-packages.mjs`.
- **Converted** (40 files, plus the helper, its types and its test): 24 config and ui guards (`driver-results`, `unscoped-allowlist`,
  `instance-checks`, `shared-imports`, `platform-conformance-imports`, `platform-{ai,jobs,realtime,
  runs,storage,rate-limits,public-site-switches}`, `agent-directory`, `plugin-context-platform`,
  `plugin-ui-kit-graph`, `plugin-api-load-order`, `plugins`, `search-text-config`, `theme-names`,
  `ui-sources`, `ui-bundle`, `contrast`, `dev-accounts`, `kit-tokens`); 12 kit-only
  (`schema-slices`, `role-name-comparisons`, `runtime-names-{guard,rename}`,
  `rename-safe-identifiers`, `design-docs`, `kit-conformance`, `kit-widening`, `cron-rules`,
  `release-lib`, `tool-egress`, `actor-rule`); 4 scripts: `release.mjs`
  (`AUDIT_CADENCE_GLOBS` as keys, `auditCadenceGlobs()` resolves them), `kit-actor-rule.mjs`
  (`ACTOR_FILE`, `ACTOR_EXEMPT` as keys; baseline lines compared by `<package>/<subpath>#name`, so
  the baseline survives the move and `--update` rewrites it at the new paths), `kit-host-pairs.mjs`
  (`HOST_OF_FILE`), `plugin-lib.mjs` (the core tools' file in egress/governance findings). Import
  checks compare resolved targets, never specifier text.
- **Guards proved to bite** (one break each, red, reverted): `driver-results`,
  `unscoped-allowlist`, `instance-checks` (the access-control guard; `rls-coverage` reads the
  schema, not paths, and was not converted), `shared-imports`, `platform-conformance-imports`,
  `role-name-comparisons`, `kit-widening`, `schema-slices`, `ui-sources`. `shared-imports` again
  after it learned stubs and siblings.
- **Mentions** (the codemod's `--strings` scan, code files, the nine): 278 in 97 files at
  `kit/1.0-phase-b` → 206 in 84. What remains is not a guard reading a real file: comments 63;
  `kit-guard-rules.mjs` 18 (S3); fixtures and pure-function inputs about 37; the codemod's own data
  and tests 24; the map and its tests 20; the surface and ledger entry tables 23 (S2/S0h);
  kit-guard tests 13; vitest's `cloudflare:workers` alias 3; user-facing text 2.
- **Left for S3** (not code): docs prose 182 mentions in 13 files; `.claude/rules` 31 in 7;
  `CLAUDE.md`/`KIT.md` 25 in 10; skills 11 in 6; `.rocketflare.json` 46; other 22 in 7; plans 104
  and history 830 never rewritten; baselines 37 in 3 (regenerated). A line in the testing rules
  pointing tests at `kit-files.mjs` belongs there too (the file is at its size cap).
- **Scratch** (this branch merged with `kit/1.0-phase-b`, `b1.mjs --apply` for kit-contracts,
  kit-cli and kit-ui, no hand edit; S0g's map in): `config ui kit-only` 10 files failing of 379
  (base run: 24). Of the 16 files of Part 8, 10 pass (`shared-imports`,
  `platform-conformance-imports`, `ledger-hash`, `kit-conformance`, `release-lib`,
  `rename-safe-identifiers`, `runtime-names-rename`, `actor-rule`, `contrast`, `dev-accounts`), as
  do the other path guards the base run failed. Still failing: `kit-tokens`, rightly: the codemod
  leaves `ui/index.css`'s `@import "./styles/kit.css"` pointing at a moved file (S2: rewrite CSS
  imports); `kit-boundaries` (8 tests on stubs and type-tests, S0g/S2), `kit-packages-moved`
  (expects all nine moved), `kit-manifest`, `example-recipes`, `surface` (S0c), `plugin-lib` (the
  rewritten example plugin, S0d); two database tests fail only because a kit-only run creates no
  checkout database.
- **The governance matrix:** `agents-governance-guards`' route × role test sent 90 requests in
  one test, about 15 ms each through the whole middleware stack (no repeated setup): 3.4–4.2 s
  alone under the machine's usual load, 5.0 s (timeout) beside a scratch run. One test per row
  now: the longest 265 ms alone, 434 ms under a concurrent `config ui` run.
- **Not verified:** a move of the six server packages; the gate on a moved tree; `kit-files` in a
  renamed copy (it carries no kit-only import, and its callers there are the guards a copy keeps).
