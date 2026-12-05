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
  every package. So: **one package shape everywhere** (§1.4), capability folders inside the four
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
| `kit-agents` | 56 files, 14.1k lines; 139 rows; 20 + 8 | Durable agent runs: the runtime, run access and queries, decisions, budgets above the engine, the audit record | **Right.** History: `services/agents/` adds nothing inside a package named agents, and 37 modules flat at one level is too many to scan: six folders (§1.9). Also here because they read runs: traces, feedback and evals readers (`evals/`). Say so in its README. |
| `kit-mcp` | 20 files, 3.8k lines; 34 rows; 6 + 3 | The MCP server and the OAuth authorisation server it needs | **Right.** Flatten `services/mcp/` (15 modules at the root). |
| `kit-platform-cloudflare` | 21 files, 2.2k lines; 20 rows; 10 + 3 | Cloudflare's implementation of kit-core's `Platform` interface, and the two classes Cloudflare constructs | **Right.** Already flat. |
| `kit-ui` | 181 files, 17.6k lines; 566 rows; 120 + 0 | React building blocks: primitives, shell renderers, hooks, API and stream clients, feature components, the kit stylesheet | **Right.** `components/ hooks/ lib/` is the layout every React developer expects; keep it, with the 25 loose components in feature folders and the API, stream and navigation modules out of `lib/` (§1.9). |
| `kit-sdk` | 28 files, 5.3k lines; 391 rows; 27 + 0 | What a domain or a plugin is handed: the context family (`ctx.db`, jobs, events, AI, knowledge, runs), the plugin slot types and the build-time table symbols | **Right, with an honest README.** "SDK" is a fair word for "what you build a unit against". Not renamed (§1.7 Q2). |
| `kit-cli` | 29 files, 2.9k lines; 111 rows; 26 + 0 | The CLI framework and the generic commands as factories | **Right.** One problem: three commands the manifest calls examples (`members`, `keys`, `activity`) are in it (§3, S0c). |
| `kit-tools` | 194 files, 62.1k lines; 6 rows; 3 + 7 | The bins an app runs: dev servers, database, seed, gate, guard, plugin, bootstrap, upgrade | **Wrong today, fixed in B2.** 47 files (12.9k lines) are kit-only maintainer tooling and cannot be in a byte-identical package. `scripts/lib` is 113 files flat. The app's own `vite.config.ts` and `vitest.config.ts` import five of its private modules. |
| `kit-testkit` | 76 files, 12.6k lines; 219 rows; 45 + 6 | The harness and the conformance suites an app's tests and a plugin's tests run on | **Right purpose, wrong public API.** 87 app API test files import its private `helpers/` (*measured*). Either those helpers are the app's test API, and public, or the tests are kit tests that move with their packages. B2 decides, with the test move. |
| `kit-evals` | 18 files, 3.3k lines; 95 rows; 3 + 0 | The eval harness | **Right.** |

Things a reader would look for in the wrong place, and the fix for each:

| A reader looks for | Finds it in | Fix |
|---|---|---|
| File uploads | `kit-core` (`uploads`, the `files` table) **and** `kit-ai` (`services/ai/files.ts`, documents) | Name both: `kit-core/files/` stores bytes and the files index; `kit-ai/knowledge/` makes documents from files. One line in each README. |
| Budgets | `kit-ai` (`ai/budgets.ts`, the engine) and `kit-agents` (`services/budgets.ts`, the run, agent and domain levels) | `kit-ai/spend/internal/budgets` (the engine) and `kit-agents/budgets/budgets` with the run's meter beside it (`budgets/meter`); the README says which is which. |
| Traces | `kit-core/observability` writes spans, `kit-agents/traces` reads them | It is in kit-agents because it joins spans to runs. Keep it; README. |
| A package's tables | `db/schema/<table>.ts`, the slice in `db/schema/pkg/<pkg>.ts`, its database view in `db/schema/pkg/<pkg>-database.ts` | Standard files (§1.4): `schema.ts`, `database.ts` (`internal/database.ts` where kit-internal), `relations.ts`, tables under `<area>/tables/`. |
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
    database.ts       its database view (KitDatabase / AiDatabase / …); internal/database.ts when
                      kit-internal (kit-ai, kit-agents, kit-mcp)
    relations.ts      the relation parts the shell's relations() spreads
    supplements.ts    SQL its table files cannot declare (kit-agents only)
    registry.test-d.ts  the test-only type registration for its alone typecheck (above kit-core)
    <area>/           a capability, a noun: org/, identity/, knowledge/, runs/
      <module>.ts     one concept per module: members.ts, invitations.ts
      <job-type>.ts   a job handler, in the area that owns the job, named after it (tenant-purge.ts)
      <name>-router.ts  a router the app mounts (ws-router.ts, agui-router.ts)
      internal/       its kit-internal modules: another kit package may import them, an app may not;
                      its kit-internal tables too, in internal/tables/ (one internal/ per area)
      tables/<t>.ts   the area's tables, one file per table (as today)
      <sub-area>/     only where the area is too big to scan (identity/sign-in, knowledge/facts)
    testing/          fakes the package ships for others' tests (kit-core, platform-cloudflare)
  tests/              its own tests (B2: tests follow their package)
```

Rules:

1. **A package small enough to scan is flat; a bigger one has a folder per capability.** Flat:
   `kit-mcp` (15 modules at the root), `kit-platform-cloudflare` (18), `kit-cli` (10, plus
   `commands/`), `kit-sdk` (28, a listed exception: one module per member of the context family).
   Folders: `kit-core`, `kit-ai`, `kit-agents`, `kit-contracts`. `kit-ui` keeps the React layout by
   kind (`components/`, `hooks/`), with feature folders inside `components/`; its assembly,
   `kit-ui.tsx` (`createKitUi`), sits at the root as `unit.ts` does in a server package, and it
   has no `lib/` (§1.9, the refinements).
2. **Folder names are nouns for what the code is about**, never layers inherited from the app
   (`services/`, `api/`, `db/schema/pkg/`), and never a grab-bag (`misc`, `utils`, `common`,
   `helpers`). `http/` is kit-core's one technical area: the middleware and the route helpers.
3. **A module's tier is visible in its path, decided by the tier, not by hand.** **Everything
   kit-internal in an area is under that area's `internal/`.** A module the map lists as
   kit-internal lands in the `internal/` folder directly below the area its layout rule names
   (`org/groups.ts` → `org/internal/groups.ts`; a root `database.ts` → `internal/database.ts`),
   and an area's tables are part of the area, so a kit-internal table is
   `org/internal/tables/groups.ts`, never `org/tables/internal/`. A sub-area a rule names
   (`http/middleware/`, `identity/sign-in/`, `knowledge/facts/`) is an area, with its own
   `internal/`. A public or private module never does. Private modules sit beside the
   public ones: what makes them private is that `exports` does not list them. Today a copy cannot
   read a module's tier (step 8 D's note); with this rule an app import containing `/internal/` is
   visibly wrong, to a person and to an agent.
4. **Standard root files** are present when the package has that kind of thing, and named as
   above. kit-ai's context database views are `<context folder>/internal/database.ts`.
5. **Names:** packages `kit-<noun>`; files kebab-case for modules, PascalCase for components,
   `useX` for hooks (as today); tables keep their file names. **A file keeps its basename** through
   the move; it is renamed only to take a standard name, to keep two files apart in one folder
   (`queues/jobs.ts` and `services/jobs.ts` become `jobs/consumer.ts` and `jobs/producer.ts`), when
   its name names a layer or nothing (`service.ts`, `_helpers.ts`, `auth.ts` inside `identity/`),
   or to mark a router (`-router`). 21 renames besides the standard names, each listed with its
   reason in the tree. A
   basename that repeats its folder (`activity/activity`) is kept (§1.9, question 1).
6. **Size:** at most about 20 modules at one level (a folder's `internal/` counted with it), and
   at least 2 files in a folder, or a reason listed in the data (`large`, `single`). Measured, and
   pinned by `codemod-layout.test.ts`.

The resulting trees, top-level folders with their file counts (every file is in
`hybrid-kit-1-0-phase-b1-tree.md`, generated from `scripts/codemod/layout.mjs`):

```
kit-contracts/src/   errors pagination paths gate activity admin branding budgets files home
                     notifications uploads mcp oauth (14 at the root)
                     registry/ (12: the generic halves, the type registry; was kit/)
                     routes/ (30, one per app router)  ai/ (17)  org/ (4)  identity/ (6)  plugins/ (2)
kit-core/src/        unit config schema relations
                     activity/ (4)  admin/ (2)  config/ (3: builder, registry, vars)  crypto/ (3)
                     db/ (6: client, tenant scope, rls, columns, like, text)
                     email/ (5: outbound, inbound, addresses, mailbox, email-send)
                     events/ (6)  features/ (3)  files/ (5: uploads, upload targets, storage)
                     home/ (1)  http/ (7 + middleware/ 20)
                     identity/ (admission, profile; tables/ 6; sign-in/ 9, sessions/ 3,
                                api-keys/ 3, providers/ 8, idp/ 3)
                     jobs/ (6: producer, consumer, scheduled, job actor, tenant tasks, validated jobs)
                     notifications/ (2)  observability/ (11)
                     org/ (25: tenants, members, invitations, groups, domain grants and settings,
                           tenancy, tenant creation, tenant-purge; tables/ 10)
                     permissions/ (15: roles, abilities, actors, access and row SQL, member ability)
                     platform/ (3)  realtime/ (2)  units/ (3)  testing/ (8 fakes)
kit-ai/src/          unit config schema relations internal/database
                     spend/ (6: usage, budgets, tokens, Home's spend; context: spend)
                     models/ (15: client, providers, resolve, configs, agent models, errors,
                              tracing, usage tap, rerank, embeddings stand-in)   ┐
                     prompts/ (4: registry, admin, visibility)                  │ context:
                     decisions/ (3: Jev, the chat-model fallback)                 │ inference
                     tool-loop/ (10: the loop, egress, governance, surfaces)     ┘
                     knowledge/ (retrieval, fusion, Home's part; documents/ 15, facts/ 20,
                                 tools/ 7, tables/ 6; context: knowledge)
                     chat/ (10: turn, history, compact, stats, conversations, AG-UI, home
                            sections; context: conversation)
kit-agents/src/      unit config schema relations supplements internal/database definition
                     runtime/ (14: step bodies, decide, spawn, fanout, journal, cancel, keys,
                               recording, versions, replay, the Workflow body)
                     runs/ (18: lifecycle, reads, actions, stream, AG-UI projection, visibility,
                            subject, settle, artifacts, timeline, stats, Home, sweeps, triggers)
                     interrupts/ (4: asks, interrupts, hitl)  budgets/ (4: budgets, meter, run spend)
                     governance/ (5: audit, autonomy limits, inventory, loop admission)
                     evals/ (4: traces, feedback, evals)
kit-mcp/src/         flat: unit config schema internal/database, mcp-router oauth-router, server
                     tools caller listing admin connections authorization cimd seal retention,
                     internal/ (settings, tokens), tables/ (mcp, oauth)
kit-platform-cloudflare/src/  flat: one adapter per Platform capability, agent-run (the Workflow
                     class), notifications-hub; testing/internal/ (2 binding fakes)
kit-ui/src/          kit-ui (the assembly, createKitUi)
                     components/ (shell 16, guards 4, plugins 4, identity 5, shared 24, agents 27,
                                  chat 5, documents 4, knowledge 4, mcp 1, permissions 5)
                     hooks/ (57)  api/ (6)  streams/ (5)  navigation/ (6)  display/ (4)
                     styles/ (3: the stylesheet, theme tokens, stacked-table classes)
kit-sdk/src/         flat (28): agent-runs ai auth chat db … workflow, plugin-types (was
                     plugins/types), schema-symbols (was db/schema/kit)
kit-cli/src/         flat (9: cli-names config context errors api auth routes logger output)
                     commands/ (17)  plugins/ (2)
```

The exact old path → new path table is data, not prose: `LAYOUT`, in `scripts/lib/kit-layout.mjs`
since S0h (§1.9; `scripts/codemod/layout.mjs` keeps the reports and reads it from there). Where a file's area is ambiguous, the tie-break
is "where would the README for that area send a reader".

### 1.5 Where do I find / where do I put

| Task | Where |
|---|---|
| Add a domain | `apps/web/src/<id>/` (scaffold, as today; CONCEPTS §20). Imports: `@rocketflare/kit-sdk/*`, `@rocketflare/kit-core/<area>/*` public modules, its contracts from `@rocketflare/kit-contracts/*` |
| Add a route and its page | Route in `apps/web/src/api/routes/` or the domain's `server/`; page in `ui/pages/` or the domain's `ui/`. Logic in a service the route calls; UI parts from `@rocketflare/kit-ui/components/<feature>/*` |
| Add an agent or a tool | The domain's `server/agents/` (an agent) or its unit's `tools` (a tool: a tool lives with what it serves, as the kit's own knowledge tools are `@rocketflare/kit-ai/knowledge/tools`); types from `@rocketflare/kit-agents/definition`. `kit-ai/tool-loop/` is the loop that calls tools and what it checks first (egress, autonomy tiers), not where a tool goes |
| Find date formatting or an activity sentence | `@rocketflare/kit-ui/display/*`: pure functions a page shows kit data with |
| Change what a role may do | `apps/web/src/kit.ts` (`withCells`), roles from `packages/shared/src/units.ts` (`docs/ROLES.md`) |
| Find how members are listed | `@rocketflare/kit-core/org/members` (service), `kit-contracts/routes/members` (contract; the records in `kit-contracts/org/tenants`), `kit-ui/hooks/useMembers`, `kit-cli/commands/members` |
| Find how a person signs in | `kit-core/identity/sign-in/*` (flows), `identity/sessions/*`, `identity/providers` (the registry); `kit-contracts/identity/auth`, `routes/auth`; `kit-ui/hooks/useAuth`, `components/identity/*` |
| Find a run, or how one executes | `kit-agents/runs/*` (as people read and act on runs), `kit-agents/runtime/*` (executing one), `kit-agents/interrupts/*` (asks) |
| Find a model, a prompt or a decision engine | `kit-ai/models/*`, `kit-ai/prompts/*`, `kit-ai/decisions/*` |
| Find a job's handler | In the area that owns the job, named after its type: `email.send` → `kit-core/email/email-send`, `document.index` → `kit-ai/knowledge/documents/document-index`. The unit that registers it: `<package>/src/unit.ts` |
| Find a router the app mounts | `<area>/<name>-router.ts`: `kit-core/realtime/ws-router`, `kit-ai/chat/agui-router`, `kit-mcp/mcp-router` |
| Find a kit table | `<package>/src/schema.ts` lists them; the file is `<area>/tables/<table>.ts` |
| Find a package's jobs or crons | `<package>/src/unit.ts` |
| Find a config key | `<package>/src/config.ts` (the slice); the app composes them in `apps/web/src/config.ts` |
| Tell whether an app may import a module | A path with `/internal/` is kit-internal (no); otherwise public if the package's `exports` lists it |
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
| `PACKAGE_ROOTS` (folder-prefix map) | Became `LAYOUT` (`scripts/lib/kit-layout.mjs`, §1.9) for the nine; `movedPathOf` reads it, `subpathOf` through it. The three B2 packages keep folder roots | S0h, done |
| `PACKAGE_ENTRIES` / `INTERNAL_ENTRIES` (495 strings for the nine) | Rewritten by script through the layout (302 changed), diffed | S0h, done |
| Ledgers (`docs/ledger/*.json`, 5018 package rows + 3376 plugin-entry rows) | Re-keyed. Proved by `scripts/codemod/rekey-check.mjs`: every old row maps to exactly one new row with the same hash (2647 re-keyed, none added, dropped or merged) | S0h, done |
| `kit-ai` context globs | Became folder claims | S0h, done |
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

### 1.9 The exact layout, as data (written 2026-12-03, for sign-off)

The owner agreed §1.0–1.8 on one condition: three layouts tightened and the whole tree written out
file by file before anything moves. That is:

- **`scripts/codemod/layout.mjs`** (kit-only): `LAYOUT`, per package a purpose line, a folder map
  (one line per folder) and ordered rules `[from, to, reason?]` from today's path to the path under
  `packages/<pkg>/src/`; `layoutDestination(pkg, file, tier)` applies them and inserts `internal/`
  by tier. S0h moved `LAYOUT` and `layoutDestination` unchanged into `scripts/lib/kit-layout.mjs`,
  which the map's one seam, `movedPathOf`, reads, so `destinationOf` and `subpathOf` read it with
  no second path (`layoutRoots()` is gone).
  `--sizes` and `--graph` measure it; `--tree` prints the reviewed tree.
- **`hybrid-kit-1-0-phase-b1-tree.md`**: every one of the 702 files (703 before S0a deleted
  `package-info.ts`) as `new ← old`, its tier and
  the import a copy writes, and every public subpath before and after. Generated; a test compares.
- **`apps/web/tests/kit-only/codemod-layout.test.ts`** pins: every file the planner assigns to the
  nine is placed exactly once, by one rule, and every rule places a file; no two files share a
  destination and no two modules a subpath; kit-internal ⇔ an `internal/` folder; the standard
  root files; the size limits; no grab-bag folder; a description for every folder; the tree file.
- **`b1.mjs --layout`** plans, graphs and applies with it (Part 8.4).

**Reservation 1: `kit-core/org/` carried too much.** It now holds the organisation's structure
only: the tenant (`tenants`, `tenant-admin`, `tenancy`, `tenant-creation`, the `tenant-purge`
job), who belongs (`members`, `invitations`, `invitation-admin`), how they are grouped (`groups`,
`group-admin`) and what each group may do per domain (`domain-grants`, `domain-settings`,
`domain-switch`, `public-site-switch`, `domain-grant-admin`): 15 modules and 10 tables. Activity,
notifications and the admin console have their own folders; Home has `home/` (one file, listed);
the person's profile went to `identity/`, sign-up admission (`services/auth.ts`, now
`identity/admission`) with it. **Access, grants and groups:** the measured import graph splits
them. Row visibility (`access`, `access-sql`, `rules-sql`) and the ability a member holds now
(`member-ability`) are authorisation and sit in `permissions/`, beside the pure `domains.ts`
(per-unit roles from grant rows). The grant and group *records*, which tenant admins administer,
stay in `org/`. With that cut, org → permissions is 15 imports (services checking abilities) and
permissions → org is 4 (`access` reads groups; `member-ability` reads grants, settings and
groups). Moving grants and groups into `permissions/` instead would pull their admin services,
tables and the `users` joins with them and make permissions import org's tables both ways.
*Rejected:* `org/` with sub-folders (`org/members/`, `org/groups/`…): two- and three-file folders
and `kit-core/org/members/members`; one top-level folder per concept (`tenants/`, `members/`,
`groups/`…): 26 top-level folders in kit-core.

**Reservation 2: `kit-agents` flat with 37 modules.** Six folders, cut along the import graph and
the words the docs use:

- `runtime/` (14): executing a run: the step bodies (`runtime`, `agent-run-body`), the primitives
  an agent's `run()` is handed (`decisions`, `fanout`, `children`, `cancel`, `keys`, `recording`,
  `turns`, `versions`) and `replay`, which drives those primitives over a past run.
- `runs/` (18): runs as people read and act on them: `runs` (the lifecycle), `run-reads`,
  `run-actions`, `run-stream`, `agui-projection`, `visibility`, `subject`, `settled`,
  `artifacts`, `timeline`, `stats`, `home`, `sweeps`, `triggers`, `run-actor`.
- `interrupts/` (4): asks: `asks`, `interrupts`, `hitl`. `budgets/` (4): `budgets`, the run's
  `meter` (was `budget.ts`), `run-spend`. `governance/` (5): `audit`, `autonomy-limits`,
  `inventory`, `loop-admission`. `evals/` (4): `traces`, `feedback`, `evals`.
- At the root: the standard files and `definition` (what an agent is), which every folder imports.

*Measured:* runtime → runs 17 imports and runs → runtime 3 (reading recorded decisions, and the
sweep pruning turns); before `replay` moved to `runtime/` it was 9. runs ↔ interrupts stays
two-way (9 and 6): an ask is part of a run, and both are read together. *Rejected:* the owner's
starting guess of a `decisions/` and an `audit/` folder: `decisions.ts` is one module (ctx.decide
is a runtime primitive like spawn and fanout), and `audit` sits with the three other modules that
decide or record what an agent may do; `interrupts` merged into `runs/` (21 modules, over the
limit, and "where are asks?" has no answer).

**Reservation 3: `kit-ai/models/` was a grab-bag.** Split into four folders of the inference
context, each one noun: `models/` (which model a tenant gets and what wraps a call: `client`,
`providers`, `resolve`, `configs`, `agent-models`, `errors`, `tracing`, `usage-tap`, `rerank`,
`connection-test`, `deterministic-embedding`, `types`), `prompts/` (the registry, admin,
visibility), `decisions/` (the engines behind `ctx.decide`) and `tool-loop/` (the loop that calls
tools, and what it checks before each call: egress and its guard, governance, surfaces, the
autonomy-limits table; named so that "where do I add a tool?" does not land there). The built-in knowledge tools move to
`knowledge/tools/` (the knowledge context already holds them). `agui.ts` moves to `chat/` with its
router: inside kit-ai only `chat-turn` imports it, so it leaves the inference context for
conversation, and the context lint keeps passing (S0h made contexts folder claims:
spend = `spend/` + `config.ts`; inference = `models/ prompts/ decisions/ tool-loop/`; knowledge =
`knowledge/`; conversation = `chat/` + the other root files). *Rejected:* an `inference/` umbrella
(`kit-ai/inference/models/client`: one level deeper for no reader); an `agui/` folder of one file.

**The same test, applied to every folder** (more than about 20 modules at one level, or one file):

| Folder | Was | Now |
|---|---|---|
| `kit-contracts` root | 24 files | 14: `org/` (tenants, tenant settings, groups, domain grants) and `identity/` (auth, API keys, user settings, access requests, linked providers, idp) mirror kit-core |
| `kit-contracts/routes` | 30 | kept, listed: one contract per app router, named like it |
| `kit-core/http` | 20 middleware + 7 | `http/` 7 and `http/middleware/` 20 (18 + 2 internal) |
| `kit-core/identity` | ~36 in the design's proposal | root 2 + `tables/` 6, and `sign-in/` 9, `sessions/` 3, `api-keys/` 3, `providers/` 8, `idp/` 3 |
| `kit-ai/knowledge` | ~57 | `documents/` 15, `facts/` 20 (18 + 2 internal), `tools/` 7, root 4, `tables/` 6 |
| `kit-ui/components` root | 25 | `shell/` 15, `guards/` 4, `plugins/` 3, `identity/` 3; `RoleBadge` to `permissions/`, `icons/` (1) to `identity/`, `ai/` renamed `chat/` |
| `kit-ui/lib` | 31 | no `lib/`: `api/` 6, `streams/` 5 (with the one store), `navigation/` 6; the rest beside what it serves or in `display/` 4 (the refinements below) |
| `kit-ui/hooks` | 57 | kept, listed: `use<Concept>` carries the area; question 3 |
| `kit-ui/components/shared` | 24 | kept, listed: one public barrel, every file behind it private |
| `kit-sdk` root | 28 | kept, listed: one module per member of the context family |
| `kit-cli/utils` | 2 | folded into the root (10 modules) |
| single-file folders | — | `kit-core/home`, `kit-ui/components/mcp`, each with its reason (`kit-ui/styles` now holds 3) |

**The folder graph** (`layout.mjs --graph`, imports between top-level folders, type-only
included). kit-core keeps the one strongly connected component §1.2 measured; the folders show its
layers rather than hide them. Bases, imported widely and importing almost nothing: `db` (by 16
folders, imports 1), `platform` (14, 3), `config` (9, 1), `crypto` (4, 1), `observability` (9, 4).
Services, importing widely and imported by few: `org` (imports 16, 143 imports; imported by 14,
61, of which `identity` 15 and the schema slice 16), `identity` (13), `admin` (15, imported by
none), `files`, `jobs`. One folder both imports and is imported by 13: `units/`, because `CoreUnit`
names one type from each capability and every capability reads the unit list. It is the contract
between kit-core and every unit, so the hub is that contract, not a wrong cut. The two-way pairs
that matter are identity ↔ org (15 and 13: sign-up creates tenants; members end sessions) and
http ↔ permissions/identity (the middleware authenticates; route helpers read the auth context).
kit-ai's folders follow its contexts, lowest first, with two-way pairs only inside inference
(models ↔ prompts, models ↔ decisions, models ↔ tool-loop) and the one pinned crossing
(`models/configs` → `knowledge/documents/reindex`). kit-agents: above. kit-ui: `api/` is the base
(imported 84 times, imports 1); `hooks/` and `components/` import each other (a hook renders a
toast; a component calls a hook), as in any React app. kit-contracts: `routes/` and `plugins/` are
leaves; `registry/` and `org/` are the bases.

**One word for one concept** across kit-core (or the package that serves it), kit-contracts, kit-ui
and kit-cli. Where they disagree:

| Concept | Server | Contract | UI | CLI | Verdict |
|---|---|---|---|---|---|
| members, invitations | `kit-core/org/members`, `org/invitations` | `routes/members`, `routes/invitations`; the records in `org/tenants` | `useMembers`, `useInvitations` | `commands/members` | Keep: the records file is one module ("tenant, membership and invitation contracts"); splitting it is a module change, not a move |
| API keys | `identity/api-keys/` | `identity/api-keys`, `routes/keys` | `useApiKeys` | `commands/keys` | Keep: `keys` is the URL (`/api/keys`) and the command (`rocketflare keys`), which are behaviour |
| sign-in and the session | `identity/` | `identity/auth`, `routes/auth`, `routes/session` | `useAuth`, `components/identity` | `auth.ts`, `commands/login` | Keep: "identity" is the area everywhere; "auth" names the session bootstrap (`/auth/session`) inside it |
| the person's profile | `identity/profile` | `identity/user-settings`, `routes/me` | `useProfile` | — | Moved the contract into `identity/` (was going to `org/`); names differ by file, question 5 |
| "access" | `permissions/access` (who may read a row) | `identity/access-requests`, `routes/access` (the sign-up queue) | `useAccessRequests`, `useMemberAccess`, `AccessPicker` | — | Two concepts share the word. Propose (not done): `routes/access` → `routes/access-requests` when the next route-contract change lands |
| documents | `kit-ai/knowledge/documents` | `ai/embeddings` (documents and search), `routes/documents` | `useDocuments`, `components/documents` | `commands/docs` | Propose (not done): rename `ai/embeddings` → `ai/documents`; question 4 |
| facts | `kit-ai/knowledge/facts` | `ai/knowledge-facts`, `routes/knowledge` | `useKnowledge`, `components/knowledge` | `commands/facts` | Keep: `knowledge` is the route and page name for facts |
| governance | `kit-ai/tool-loop/internal/governance` (judging a tool SET: the autonomy tier, the trifecta) and `kit-agents/governance/` (applying that to agents: audit, autonomy-limit admin, inventory, loop admission) | — | — | `agents inventory`, `agents audit` | Keep: one concept, tool governance, at two levels; kit-agents' folder calls the kit-ai module |
| evals | `kit-agents/evals/` (traces, thumbs feedback, promoting a run to an eval case) and the `kit-evals` package (running eval suites) | — | — | `traces`, `evals promote` | Keep: the two halves of one loop. Promotion writes the cases `kit-evals` runs, and the CLI already calls it `evals`; `feedback/` would mis-file traces, `review/` collides with facts review |
| chat | `kit-ai/chat` | `ai/chat`, `routes/chat` | `useChat`, `components/chat` (was `components/ai`) | — | Fixed |
| live updates | `kit-core/realtime` | `registry/realtime` | `streams/` (WebSocket and AG-UI streams) | — | Keep: kit-ui's folder holds both kinds of stream |
| files | `kit-core/files` (bytes, uploads) and `kit-ai/knowledge/documents/files` (reading a stored file as a person) | `files`, `uploads`, `routes/uploads` | `api/upload-routes` | — | Known (§1.1): kit-ai's `files.ts` decides `routes/files`; question 6 |

**Public subpaths, before and after** (the 1.0 promise): 378 public modules in the nine packages;
185 change subpath, 193 keep it. kit-contracts 19 of 77 change, kit-core 65 of 71, kit-ai 22 of
22, kit-agents 20 of 20, kit-mcp 6 of 6, kit-platform-cloudflare 1 of 10, kit-ui 48 of 120, kit-sdk
2 of 27, kit-cli 2 of 25. 117 kit-internal subpaths all gain `/internal/`. Every one is listed in
the tree file.

**Questions for the owner**, each with a recommendation:

1. A basename that repeats its folder (`kit-core/activity/activity`, `kit-agents/budgets/budgets`,
   `kit-ai/chat/chat-turn`): keep the file's name (recommended: names stay grep-able and history
   readable, and nothing is invented), or make a folder's main module its `index.ts` so the import
   is `kit-core/activity` (shorter, but many files named `index.ts`, and an index that is not a
   barrel).
2. `kit-core/config.ts` (the slice) beside `kit-core/config/` (the builder every package uses):
   keep (recommended), or name the folder `config-slices/`.
3. `kit-ui/hooks/` flat at 57: keep (recommended; `use<Concept>` is the index), or one folder per
   feature as `components/` has.
4. Rename `kit-contracts/ai/embeddings` → `ai/documents` now (cheap before 1.0: plugins keep
   `@rocketflare/shared/ai/embeddings` through its stub)? Recommended yes, as its own small change
   after sign-off; not in this layout.
5. `kit-core/identity/profile` and `kit-contracts/identity/user-settings` name one concept twice.
   Recommended: leave until a module change touches them.
6. kit-ai's `files.ts` (reading and deleting a stored file, `routes/files`) is file service, not
   knowledge. Recommended: leave it in `knowledge/documents/` for B1 (it reads documents'
   visibility) and record it for a later move to kit-core.
7. `kit-agents/evals/` holds traces, feedback and evals ("reading AI traffic to improve it"),
   beside a `kit-evals` package. Recommended: keep the name; promotion writes the cases
   `kit-evals` runs, so they are one loop, and `quality/`, `feedback/` or `review/` is no easier
   to guess (one-word table).

**Refinements after the first read** (the coordinator's, 2026-12-03, applied as data):

- **One `internal/` per area.** Kit-internal tables were `<area>/tables/internal/<t>.ts`, which
  made `tables/` look tiered; they are now `<area>/internal/tables/<t>.ts` (5 tables: activity,
  events, files, and org's two). Rule 3 (§1.4) states it; the test pins it.
- **kit-ai `tools/` → `tool-loop/`.** kit-ai had two `tools/` folders: the loop with its checks,
  and `knowledge/tools/`, the built-in tools. `tool-loop` is the code's own noun (`runToolLoop`,
  "the tool loop, the egress check and every tool builder" in `context.ts`); the 10 files keep
  their names. No public subpath count changes (`agent-loop`, its one public module, was moving
  already).
- **kit-ui `lib/` dissolved** (15 files). `kit-ui.tsx` to the root (the assembly, as `unit.ts`);
  `tokens` and `stacked-table` (class names, not a component) to `styles/`; `dev-accounts` and
  `dev-account-label` to `components/identity/` (the sign-in page offers them); `environment` to
  `components/shell/` beside `EnvironmentBadge`; `highlight` and `knowledge-search` (the search
  page's pure parts) to `components/documents/`; `home-runs` to `components/agents/`;
  `plugin-extensions` to `components/plugins/`; `member-access` to `components/permissions/`.
  Four remain, the view logic of pages the app owns, with no kit component folder to sit beside:
  `format`, `activity-words`, `group-in-use`, `domain-flows`, in `display/` ("pure functions
  that turn kit data into what a page shows, tested without a browser"). No single-file folder was
  made. kit-ui's public subpaths that change: 36 → 48 (the 12 public modules of `lib/`); no
  basename changes, so the 40 renames stand.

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
| `PACKAGE_ROOTS` folds folders by prefix | `LAYOUT` (`scripts/lib/kit-layout.mjs`, §1.9); the map and `b1.mjs` read it through `movedPathOf` (S0h, done; `--layout` is gone) |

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
| `@/plugins/types` | `apps/web/src/plugins/types.ts` → `@rocketflare/kit-sdk/plugin-types` | 1 |
| `@/db/schema/kit` | `apps/web/src/db/schema/kit.ts` → `@rocketflare/kit-sdk/schema-symbols` | 44 |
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
after the last plugin major (with the plugin majors, Stage 8 of the finish plan). The stubs are ledgered through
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
| **S0h** The layout (done, see As built) | `LAYOUT` data (moved from `scripts/codemod/layout.mjs` once signed off, §1.9) and `subpathOf` over it; entry lists re-keyed; ledgers re-keyed with a hash-equality check through the key map; kit-ai contexts as folders; `KIT-API.md` examples (it had none keyed by subpath) | ~10 files, 560 entry strings, 12 ledgers | Medium: every subpath changes. Before 1.0, nothing published depends on them |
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
| Path-keyed guards: map globs and kit-ai contexts; `driver-results`; `unscoped-allowlist`; `schema-slices`; composition tests; `ui-sources` | S0g, S0h (map, contexts, and every kit-files key re-keyed), S4 (the rest) |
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
- The re-layout (S0h) was not prototyped here. S0h has since proved it: re-keyed in place, no hash
  moved; applied in a scratch clone for all nine, the package ledgers regenerate byte-identical.
- Only the analytics plugin was installed on the moved tree; web-knowledge (the second CI plugin)
  and the commercial plugins were not.
- The layout (§1.9) was placed from each module's header comment and the measured import graph,
  not from reading every module through. It was applied for three packages only (Part 8.4).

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

### 8.4 Run 3: the layout (§1.9), planned for nine and applied for three

`node scripts/codemod/b1.mjs --layout` on `kit/b1-layout` (from `kit/1.0-phase-b` at `ca1672d2`).

- **Plan, the nine:** 703 files placed, no problem. 6,902 specifiers rewritten in 1,290 files,
  against 5,949 in 1,226 without the layout. The difference is relative imports inside a package
  (655 → 1,591, plus 15 `import()` types and 3 dynamic), whose folders now change. Imports by name
  (4,942), the 236 test imports of private modules and the 2 escapes are unchanged.
- **Graph:** the package graph is the same as §1.2, with no cycle. A layout moves files inside a
  package, never across one.
- **Applied** (`--apply --packages kit-contracts,kit-cli,kit-ui --private-relative` on a scratch
  clone, deleted afterwards): 295 files moved, 926 rewritten, 79 stubs, 6.8 s. kit-ui alone needed
  the dev types Run 2 found (`@types/react`, `@types/react-dom`, Vite's client types, §3.2). Then
  `pnpm typecheck` over the workspace passed with **0 errors**. UI tests: 106 of 109 files pass;
  the 3 that fail read kit-ui files by path (`contrast`, `dev-accounts`, `kit-tokens`), the same
  3 as Run 2 (S0i). CLI tests: 282 of 282.
- **Not run on it:** lint, build, the API and config suites, and any of the six server packages
  applied.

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
`ledger-hash.test.ts` pins it (S0h routed the two kit modules there through kit-files keys; the
type-test path is S2's); the tsconfigs' `src/kit/**/*` globs are JSON the codemod does not
rewrite, so the move's `kit/` → `registry/` must change them (true until S2; S2's hand step); `--apply` leaves the emptied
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
  codemod's `destinationOf` is it. S0h replaced its body with the `LAYOUT` lookup and made
  contexts folder claims, since a table has no row for a glob.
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
- **Left for S0h / S2:** S0h (done), `movedPathOf`'s body and contexts as folders. S2 writes `exports`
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

---

## As built: the exact layout (kit/b1-layout, 2026-12-03)

Built: `scripts/codemod/layout.mjs` (the layout as data, with `--tree`, `--sizes`, `--graph`),
`b1.mjs --layout` and `planMove`'s `placementOnly`, `apps/web/tests/kit-only/codemod-layout.test.ts`
(10 tests), the generated `hybrid-kit-1-0-phase-b1-tree.md`, and §1.1, §1.4, §1.5, §1.7, §1.9,
§3.2, §3.3, §4.2 and Part 7 brought in line with the data.

Measured: 703 files in 9 packages (379 public, 117 kit-internal, 207 private), placed by
308 rules; 40 files renamed, 19 of them to a standard root name; 173 of 379 public subpaths
change. Every folder is inside 2–20 modules at one level except the 7 listed with a reason. The
three reservations are resolved as §1.9 says.

Not verified: the six server packages applied with the layout (planned only); lint and build on
the applied tree; whether S0h's ledger re-keying through the layout keeps every row's hash (the
claim rests on Run 1). Nothing moved on the branch, and no ledger was re-keyed. (S0h has since
verified the last two: see "As built: the map and ledgers re-keyed to the layout".)

**Refined the same day** (§1.9, "Refinements after the first read"), after merging
`kit/1.0-phase-b` (S0a, S0e–S0g, 0.52.3): one `internal/` per area (kit-internal tables in
`<area>/internal/tables/`), kit-ai `tools/` renamed `tool-loop/`, kit-ui's `lib/` dissolved into
the root assembly, `styles/`, five component folders and `display/`. `b1.mjs --layout` now goes
through the map's one seam: `movedPathOf` accepts its table as a function, and
`layout.mjs`'s `layoutRoots()` is that function. Measured: 702 files (378 public, 117 kit-internal,
207 private) placed by 323 rules; 40 renames unchanged; 185 of 378 public subpaths change. The plan
for the nine: 6,905 specifiers in 1,291 files. Applied for kit-contracts, kit-cli and kit-ui on a
scratch clone (304 moved, 928 rewritten, 79 stubs): workspace typecheck 0 errors with kit-ui's
React types added by hand (§3.2); UI tests 106 of 109 files, the same 3 path readers; CLI 282 of
282. The full gate was not run for the refinement (the machine was saturated; CI runs it on the
integration branch).

---

## As built

### S0b and S0c: `SPLIT` empty, surfaces off package files (branch `kit/b1-surfaces`)

- **`SPLIT`: 8 entries → 0.** `prompts.ts` (kit-ai → ai, shell) was cut: the three example
  prompts now live in their agents' files (`examples/<key>.ts`), are listed in `registry.ts`'s
  `AGENT_PROMPTS`, and reach the prompt registry through `createKitAgentsUnit(agents, prompts)`;
  `CORE_PROMPT_REGISTRY` keeps the kit's seven. Dropped with evidence: `abilities.ts` (a generic
  builder over units, no subject named), `routes/chat.ts` (no drizzle; the rules are in
  `services/ai/conversations.ts`), `ChatPage.tsx` and `FactsBrowser.tsx` (thin by
  `kit:thin-pages --report`), `agui.ts`, `mcp.ts`, `oauth.ts` (protocol routers, wholly their
  package's; `agui.ts`'s three thread queries are a package-internal tidy-up).
- **Surfaces: 51 entries named a file of the nine → 0** (measured on the base: 4 anchors,
  31 paths, 10 registries, 6 recipe edits; the design's 40 counted the manifest entries before
  the recipes). `tests/kit-only/surfaces-off-packages.test.ts` re-measures and pins the six
  entries left in kit-tools and kit-evals (agent replay, the evals tree, the demo seed) for B2.
  `feature-chat`, `-agents`, `-knowledge` are their pages, routes, page tests, mounts, `App.tsx`
  routes, `NAV` items and `HOME_SECTIONS` entries (agents: also its unit's line in `kit.ts`),
  anchored on their page; `example-cli-commands` is the registrations in `cli.ts` (anchor: a new
  `apps/cli/tests/example-commands.test.ts`); `demo-seed` is `seed.ts` (the embedder stays in
  kit-ai: the platform fake and the seed both use it).
- **Removal proofs** (scratch clone, scaffold removed by hand): each feature's routes answer 404,
  its pages and nav items are gone from the build, and the agents unit's two crons stop. What
  stays: the services and their jobs (`chat.compact`, the `document.*` jobs), the `documents`
  upload target, Home's server sections (computed, not rendered), the `AgentRunWorkflow` export.
  The kit's own tests of the removed feature fail in such a copy (agents 63 files, knowledge 36,
  chat 13 + 6), as on 0.52; they move into the packages with S2.
- `check-ui-bundle` asks for the `RunPage` chunk only when the app has the page.
- The example prompts now follow the kit's seven in the registry (and in Settings → Prompts);
  the composition fixture records it. The agent governance role matrix (90 requests in one test,
  2.5–4.3 s alone under load, timing out in the gate) is one test per row.
- Gates on the tip: the worktree's `pnpm gate`, and in scratch clones the `renamed` and
  `examples-removed` jobs of `kit.yml`, all green.

## As built: the map and ledgers re-keyed to the layout

S0h, on `kit/b1-rekey` from `kit/1.0-phase-b` at `75403ec4`. Nothing moved: every source file is
where it was, and no import specifier changed. What changed is every name the kit's tooling gives
a module: its subpath now comes from the layout.

- **The layout is in the map's library.** `LAYOUT`, `layoutDestination` and `layoutSubpath` live
  in `scripts/lib/kit-layout.mjs`, a sibling of `kit-packages.mjs`: about 800 lines of signed-off
  data, kept apart from the map's rules and pure. `movedPathOf` is the one lookup. For the nine
  packages it reads `LAYOUT`. kit-tools, kit-testkit and kit-evals (B2) keep folder roots in
  `PACKAGE_ROOTS`. `subpathOf`, `placeInPackage`, `packageEntries`, the codemod's
  `destinationOf` and `b1.mjs` all read through it. `b1.mjs` has no `--layout` flag: the layout
  is its only mode. `scripts/codemod/layout.mjs` keeps `--tree`, `--sizes` and `--graph`, and
  reads the data from the lib. Its `--tree` output is byte-identical to the reviewed tree
  document. The "before" column now comes from the old folder-prefix roots, kept there as
  `PREFIX_ROOTS`.
- **The tier/placement circle** (the tier comes from the lists, which are keyed by subpath, and
  the subpath depends on the tier) is broken in one place. A file is placed without a tier, and
  it is kit-internal exactly when its `internal/` placement is on `INTERNAL_ENTRIES`.
- **Entries.** 302 of the 495 entry strings of the nine were rewritten by script and diffed:
  185 public, 117 kit-internal. The public subpaths reconcile row for row with the tree
  document: 378 public subpaths, 185 changed. 41 change their last segment: the 40 renames, plus
  `./permissions` → `./permissions/internal`, a folder index that is not a rename.
- **Ledgers.** Regenerated with `pnpm kit:ledger`. `scripts/codemod/rekey-check.mjs` compares
  every ledger with a git ref's ledger through the key map built from the map itself. Run
  against `kit/1.0-phase-b`, it finds 8394 old rows and 8394 new rows, all equal: 5018 package
  rows plus 3376 plugin-entry rows, 2647 of them re-keyed. No row was added, dropped or merged,
  and no hash moved. Run before the regeneration, it fails (DIFFERENT), so it does bite.
  `plugin-entries.json` is keyed by what plugins write, so it is unchanged.
- **Contexts are folder claims** on the package's tree after the move: spend = `spend/` +
  `config.ts`; inference = `models/ prompts/ decisions/ tool-loop/`; knowledge = `knowledge/`;
  conversation = `chat/`, `unit.ts`, `schema.ts`, `relations.ts`, `internal/`. A file in place is
  matched at the place the layout gives it. Per-file classification, before against after,
  covers 994 files. Package, tier and context are identical for each, and each subpath equals the
  layout's (444 changed), with one expected exception: `api/services/ai/agui.ts` moves from
  inference to conversation, as §1.9 says. `kit:boundaries` still counts one context crossing.
- **kit-files keys.** kit-files ships to copies, so it cannot import the map. It reads a
  generated table, `scripts/lib/kit-files-in-place.json` (702 rows, written by
  `layout.mjs --in-place`; `codemod-layout.test.ts` and `kit-files.test.ts` hold it to the map).
  New: `kitKeyOf` (file → key) and `KIT_PACKAGE_IDS`. A folder that the layout gathers from
  several old folders is not one folder in place: `kitDir` refuses it and `kitFiles` lists its
  files. 149 keys in the guards and scripts were re-keyed by script: 122 plain keys and 27
  record labels (`'<key>: <words>'`). The key check now reads labels too. Eight folder keys were
  rewritten by hand: `agent-directory`, `platform-ai`, `platform-jobs`, `plugin-api-load-order`,
  `ui-sources`, `kit-tokens`, `schema-slices`, and the release's audit cadence globs. Three of
  those sets are wider than before: `agent-directory` scans all of kit-agents and kit-sdk plus
  the run workflow; `platform-ai` covers all of kit-ai plus the four core job handlers; the
  cadence covers 85 globs, a superset of the old list.
- **Path-keyed tooling.** `ledger-hash.mjs` now finds the registry module by kit key
  (`kit-contracts/registry/registry`, not the suffix `kit/registry.ts`). Its fixture keys name
  `kit-core/schema` and `kit-core/config` by kit key (`{kit:…}`). The `units` fixture path stays
  a repository path, for S2. The codemod's relative specifier no longer names a folder when the
  target is a module beside it: `config/registry.ts` importing `config.ts` gets `'../config'`,
  not `'./'`. Found by the scratch proof below, where it moved two kit-core hashes. One
  conformance offer changed: `units:hooks` → `./units/units`.
- **Boundary baselines** are keyed by file path, so they did not change. The actor baseline
  compares through `subpathOf`, so it survives the move.
- **Scratch proof** (a /tmp clone of `96b909fd`, deleted afterwards). `b1.mjs --apply` ran for
  kit-contracts, kit-cli and kit-ui, then for the other six (kit-core, kit-ai, kit-agents, kit-mcp,
  kit-platform-cloudflare, kit-sdk; the server packages refuse to move without kit-core).
  Results:
  - After each step, all twelve package ledgers regenerated byte-identical to the re-keyed ones.
  - `plugin-entries.json` lost 55 rows: those of the eight `@rocketflare/shared/*` modules the
    move gives no stub (`ai/decisions`, `ai/models`, `ai/traces`, `gate`, `idp`, `kit/name`,
    `linked-providers`, `paths`). The same 55 go under the old folder roots, so this belongs to
    the move, not the layout.
  - `kit:boundaries`: after the path-keyed baselines were rewritten through `movedPathOf`
    (37 paths; the actor baseline untouched), only one line was new, and it is a false
    positive. `packages/kit-contracts/type-tests/kit-alone/alone.ts` reads
    `RegisteredBindings['JOBS_QUEUE']`, which counts as a binding read once the type tests sit
    in the package folder. The same happens under the old roots.
- **Mutation.** One destination changed (`routes/agui.ts` → `chat/agui-routes.ts`):
  - `kit:boundaries`, `kit:ledger --check` and `rekey-check` stop on
    `packageEntries: kit-ai entry chat/agui-router names no file`.
  - Eight tests fail: the reviewed tree, the in-place table, three entry-list tests in
    `kit-boundaries.test.ts`, two kit-files table tests, and the ledger-hash entry lists.
  - `plugin-api-doc --check` and `kit:thin-pages` still pass, as they should: neither reads
    subpaths.
- **Checks on the tip:** `kit:boundaries` (1254 files), `kit:thin-pages`, `kit:ledger --check`,
  `plugin-api-doc --check` (882 members, unchanged), `rekey-check`, `release-check --unreleased
  --base kit/1.0-phase-b` (no behaviour change, no fragment needed), lint, typecheck and the full
  `pnpm gate`.

**What S2 must do by hand** (beyond the `exports` and stubs it already owns):
- `packages/kit-contracts/tsconfig.kit{,-fixture}.json` include `src/kit/**/*`. That is true until
  the move, which must change it to `src/registry/**/*` (the codemod moves the file, not the glob).
- Add `@types/react` and `@types/react-dom` as dev dependencies of kit-sdk as well as kit-ui:
  without them `PluginRoute`'s hash moves.
- Rewrite the path-keyed boundary baselines through `movedPathOf`; never `--update`.
- Stop the kit-contracts type tests from counting as binding reads (classify `type-tests/`, or
  teach the binding rule a type-level index).
- Decide the 55 plugin-entry rows of the eight stub-less shared modules: stub them or drop them
  deliberately.
- Delete each moved package's rows from `kit-files-in-place.json` (or the whole table once the
  nine have moved). `kitFile` already prefers the moved folder.
- `ledger-hash.mjs`'s `units` fixture path (`packages/shared/type-tests/kit-fixture/units`).
- The CLI and web tests that import private modules (b1's list of 85 imports).
- `kitDir('kit-ui/components/shared')` (`ui-bundle.test.ts`) stays one folder in place and moved;
  any new `kitDir` of a gathered folder must become `kitFiles` until its package moves.

**Not verified:** lint, typecheck, build and the gate on the applied scratch tree; only the
ledgers and `kit:boundaries` were run there. The typecheck stopped at the CLI tests named
above. No plugin was installed on the applied tree.

## As built: the move (`kit/b1-move`, 2026-12-03)

S2, on `kit/b1-move` from `kit/1.0-phase-b` at `4aed4241`. The nine packages moved in one apply
of `scripts/codemod/b1.mjs --apply --stage --private-relative`, run from a clone of the codemod's
own commit onto a clean clone of the base. Its output is three commits, unedited: the moves and
rewrites (712 files moved, 1284 rewritten, 2 stylesheets), the manifests and programs, and the 82
stubs. 16 plugin imports are left to the stubs. Everything after those three is a separate commit
with its reason.

- **Sealing.** 702 source files under the nine `packages/kit-*/src/`, the tree document's count.
  The `exports` maps hold 378 public subpaths, 117 kit-internal ones and kit-ui's `./styles.css`;
  the 207 private files have no export. Per package (files, exports): kit-contracts 85/82,
  kit-core 178/140, kit-ai 105/51, kit-agents 56/28, kit-mcp 20/9, kit-platform-cloudflare 21/13,
  kit-ui 181/121, kit-sdk 28/27, kit-cli 28/25. `exportsDrift` is empty, and a test now holds it
  on this checkout.
- **Ledgers.** Every package ledger regenerated byte-identical. `plugin-entries.json` drops the
  55 rows of the eight shared modules left with no stub (`ai/decisions` 16, `ai/models` 7,
  `ai/traces` 11, `gate` 5, `idp` 12, `kit/name` 1, `linked-providers` 2, `paths` 1). None of the
  eleven published plugins imports one at its latest tag. `example-feature`'s manifest drops the
  five `ai/decisions` hashes; its other 361 hashes and 100 uses are unchanged.
  `docs/plugin-api.md` and the plugin surface are unchanged (882 members).
- **Baselines** were re-keyed by script through `movedPathOf`: 33 actor-baseline paths and 1
  contexts line. Each is set-equal to the old set, and no line was added or dropped.
  `kit:boundaries` counts no new crossing (1369 files, 1 context crossing as before). The
  binding-read rule now skips type tests, instead of the baseline taking the kit-contracts type
  test's `RegisteredBindings['JOBS_QUEUE']`.
- **Output.**
  - CSS is byte-identical.
  - The Worker is the same code modulo paths: sorted and normalised, the only lines that differ
    are 9 lazy-init wrappers (75 `init_*()` calls) that are no longer emitted, because the
    packages declare `sideEffects: false`. 5,742,868 → 5,755,624 bytes, all of it longer module
    paths.
  - The CLI grows from 238,061 to 239,419 bytes. That is path comments and the two new
    `workspace:*` lines of the bundled `package.json`.
  - The UI splits differently: start-up JS is 195.8 → 189.2 kB gzip, and Home beyond start-up is
    23.6 → 25.8 kB, so its ceiling was raised to the measured value.
  - "Of plugins" goes 0.8 → 1.0 kB. That is attribution only: the plugins chunk no longer
    carries 14 shared contract modules, so the same plugin modules take a larger share of its
    gzip bytes.
  - kit-core's `jose` drifted to 6.2.16 in the lockfile. It is pinned back to 6.2.14, the version
    the base bundled.
- **Tests.** Base gate: web 6603 passed, 5 skipped. Now: 6615 passed, 5 skipped. cli (283),
  evals (50), driver (2221 + 2 skipped) and the isolated three (20) are equal.
  - Of the per-test differences, 163 on each side are the same tests under new names: their
    names carry a file path.
  - 11 went with the in-place table, or were rewritten for the moved checkout.
  - 23 are new: the codemod's plugin-tree, stylesheet, include and alone-typecheck tests; the
    type-test binding fixture; and the moved-checkout checks.
  - No test failed, and no limit was raised.
- **Hand fixes** after the codemod's output, each its own commit:
  - the `cloudflare:workers` alias by kit key;
  - kit-files without its in-place table, and the layout planner reading the tree document back;
  - the guards and tests that read old paths: brand values, kit-boundaries, kit-packages-moved,
    role names (it scanned nothing, and now lists two kit-contracts comparisons), schema slices,
    shared-imports, driver-results and kit-guard-lib;
  - the core guard's route list;
  - the plugin barrel writer's import order;
  - the ledger-hash `units` fixture;
  - the jose pin.

  One fix went into the codemod: a moved program's `include`. kit-contracts' `tsconfig.kit*.json`
  kept `src/kit/**/*`, which matched nothing once `name.ts` went to `registry/internal/`. The
  codemod now takes the deepest folder holding every moved file, `gatheredFolder`. It accepts
  that folder only when no other file lands under it, and stops the apply if no folder
  qualifies. The codemod commit was re-applied before the move, so the move commits carry
  `src/registry/**/*`.
- **Checks on the tip:**
  - `pnpm gate` (lint, typecheck, test, build);
  - `kit:ledger --check` and `--registries`, `kit:boundaries`, `kit:thin-pages`;
  - `plugin-api-doc --check`, `release-check --unreleased --base kit/1.0-phase-b`;
  - `plugin check example-feature`.
- **CI variants** in /tmp clones, each with its own test database:
  - The renamed copy (`rename.mjs my-app`, then the kitOnly checks) and the examples-removed copy
    (the same, then `examples remove --all`, and the migration drops only the example tables) both
    ran the full gate green on the tip before the include fix. The renamed copy ran lint,
    typecheck and build again on the final tip.
  - Both copies kept all nine `packages/kit-*`.
- **Porting note:** `docs/upgrades/unreleased/kit-packages-moved.md` (breaking, manual, replant).

**Not verified:** the examples-removed copy on the final tip (only on the tip before the include
fix, which changes two globs of one package's type-test programs). No published plugin was
installed on the moved tree. The commercial plugins were scanned for imports of the 55 rows, not
built.

## As built: guards after the move (`kit/b1-guards2`, 2026-12-03)

S4, on `kit/b1-guards2` from `kit/1.0-phase-b` at `981bbfd8`. The question was which guards still
pass only because they now look at nothing. Two kinds of vacuity turned up, and only the first
shows in a file count: a scan whose file list lost the packages, and a check that compares a
resolved import or a specifier with an old path, which reads every file and matches nothing.

**How it was measured.** A Node preload (`--import`) patched `fs.readFileSync`, `readFile`,
`readdirSync`, `readdir` and their promise forms, and recorded every source file (`apps/*/src`,
`packages/*/src`, `packages/*/type-tests`, `apps/evals/kit`) read by a stack that passes through
repository code (so the module loader's own reads do not count), attributed to the vitest test
file running (`__vitest_worker__.filepath`), or to the script, and inherited by child processes.
It ran over the `config`, `config-isolated`, `kit-only`, `ui` and `ui-isolated` projects, the CLI's
tests, and eight checking scripts, once on a scratch worktree of the pre-move tree (`4aed4241`)
and once on the tip. Both runs: web 5354 / 5366 tests, the same two kit-only database tests
failing on each side for want of a checkout database; CLI 283 each. The api project's
filesystem readers were read by hand: they read fixtures, migrations and `.env.test`, no source;
`rls-coverage` reads the live schema. `packages/shared` has no tests of its own. Where it mattered,
sites were counted by instrumenting the guard itself on both trees: `unscoped-allowlist` examines
529 tenant-table queries in 110 files before and after (97 of those files now in packages);
`driver-results` 11 `execute()` calls in 7 files before and after. Then a literal scan of tests
and scripts for path strings that name no file found 108 that went stale with the move; each was
read (most are comments, fixtures or the plugin tooling's suggestion table, below).

**The audit** (source files read; "after" counts the package files among them). A row's verdict
says what was wrong and what was done; an unchanged count was not taken as proof, and the guards
in the fix list were also proved by mutation.

| Guard | Before | After (in packages) | Verdict |
|---|---|---|---|
| `config/agent-directory.test.ts` | 88 | 91 (87) | ok |
| `config/driver-results.test.ts` | 786 | 917 (705) | ok; floor added |
| `config/guidance-split.test.ts` | 38 | 38 (0) | ok |
| `config/instance-checks.test.ts` | 719 | 867 (698) | ok |
| `config/isolation-contract.test.ts` | 8 | 8 (0) | ok |
| `config/kit-guard-lib.test.ts` | 1 | 1 (1) | ok |
| `config/platform-ai.test.ts` | 124 | 125 (121) | count ok; **runtime-import check vacuous, fixed** |
| `config/platform-jobs.test.ts` | 17 | 17 (17) | count ok; **runtime-import check vacuous, fixed** |
| `config/platform-public-site-switches.test.ts` | 1 | 1 (1) | ok |
| `config/platform-rate-limits.test.ts` | 15 | 15 (10) | count ok; **runtime-import check vacuous, fixed** |
| `config/platform-realtime.test.ts` | 6 | 6 (6) | ok |
| `config/platform-runs.test.ts` | 18 | 18 (16) | count ok; **runtime-import check vacuous, fixed** |
| `config/platform-storage.test.ts` | 11 | 11 (8) | count ok; **runtime-import check vacuous, fixed** |
| `config/plugin-api-load-order.test.ts` | 177 | 177 (176) | ok |
| `config/plugin-context-platform.test.ts` | 28 | 29 (29) | count ok; **runtime-import check vacuous (kit:boundaries held it), fixed** |
| `config/plugin-ui-kit-graph.test.ts` | 351 | 353 (321) | ok |
| `config/plugins.test.ts` | 948 | 1045 (714) | ok |
| `config/search-text-config.test.ts` | 1 | 1 (1) | ok |
| `config/shared-imports.test.ts` | 101 | 178 (85) | ok; 77 stubs are the app side by design; **lists split, fixed** |
| `config/testkit-alias.test.ts` | 776 | 907 (706) | ok |
| `config/theme-names.test.ts` | 725 | 881 (707) | ok |
| `config/tool-egress.test.ts` | 288 | 295 (229) | ok |
| `config/tool-governance.test.ts` | 48 | 48 (0) | ok |
| `config/ui-bundle.test.ts` | 24 | 24 (24) | ok |
| `config/ui-shell-csp.test.ts` | 1 | 1 (0) | ok |
| `config/ui-shell-identity.test.ts` | 1 | 1 (0) | ok |
| `config/ui-sources.test.ts` | 5 | 5 (1) | ok; **which packages are UI packages was unchecked, fixed** |
| `config/units.test.ts` | 923 | 1020 (706) | ok |
| `config/unscoped-allowlist.test.ts` | 787 | 918 (706) | ok; floor added |
| `config/wrangler-parity.test.ts` | 1 | 1 (0) | ok |
| `kit-only/actor-constructions.test.ts` | 787 | 212 (0) | **defect, fixed**: read the app only; now every root, keys |
| `kit-only/actor-rule.test.ts` | 950 | 1055 (715) | ok |
| `kit-only/brand-look.test.ts` | 4 | 4 (0) | ok |
| `kit-only/brand-values.test.ts` | 181 | 181 (181) | ok |
| `kit-only/codemod-b1.test.ts` | 0 | 36 (0) | new tests (fixtures) |
| `kit-only/codemod-layout.test.ts` | 719 | 702 (702) | ok |
| `kit-only/cron-rules.test.ts` | 3 | 3 (3) | ok |
| `kit-only/design-docs.test.ts` | 4 | 4 (1) | ok |
| `kit-only/example-recipes.test.ts` | 82 | 82 (0) | ok |
| `kit-only/example-surfaces.test.ts` | 29 | 29 (0) | ok |
| `kit-only/gate-string.test.ts` | 988 | 1085 (714) | ok |
| `kit-only/guidance-stubs.test.ts` | 19 | 19 (0) | ok |
| `kit-only/keep-look.test.ts` | 4 | 4 (0) | ok |
| `kit-only/kit-boundaries.test.ts` | 950 | 1055 (715) | ok |
| `kit-only/kit-conformance.test.ts` | 958 | 1055 (715) | ok |
| `kit-only/kit-files.test.ts` | 19 | 101 (0) | ok; reads stubs to check them |
| `kit-only/kit-host-pairs.test.ts` | 950 | 1055 (715) | ok |
| `kit-only/kit-only-mentions.test.ts` | 39 | 39 (0) | ok |
| `kit-only/kit-thin-pages.test.ts` | 788 | 213 (0) | app pages by design; **api/query rules were vacuous, fixed** |
| `kit-only/kit-wide-params.test.ts` | 950 | 1055 (715) | ok |
| `kit-only/kit-widening.test.ts` | 950 | 1055 (715) | ok |
| `kit-only/kit-with-checkout.test.ts` | 950 | 1055 (715) | ok |
| `kit-only/plugin-host-seams.test.ts` | 6 | 6 (0) | ok |
| `kit-only/plugin-lib.test.ts` | 924 | 1021 (706) | ok |
| `kit-only/plugin-resources.test.ts` | 1 | 1 (0) | ok |
| `kit-only/plugin-skills.test.ts` | 6 | 6 (0) | ok |
| `kit-only/plugin-surface.test.ts` | 542 | 558 (465) | ok |
| `kit-only/plugin-uses-check.test.ts` | 6 | 6 (0) | ok |
| `kit-only/rename-lib.test.ts` | 995 | 1092 (715) | ok |
| `kit-only/rename-safe-identifiers.test.ts` | 948 | 1045 (714) | ok; floor added |
| `kit-only/role-name-comparisons.test.ts` | 753 | 884 (706) | ok |
| `kit-only/runtime-names-guard.test.ts` | 710 | 815 (715) | ok |
| `kit-only/runtime-names-rename.test.ts` | 14 | 14 (9) | ok |
| `kit-only/schema-slices.test.ts` | 950 | 1055 (715) | ok; floor added |
| `kit-only/surface.test.ts` | 37 | 37 (0) | ok |
| `kit-only/surfaces-off-packages.test.ts` | 1 | 1 (0) | ok |
| `kit-only/units-lib.test.ts` | 1 | 1 (0) | ok |
| `kit-only/upgrade-egress-decision.test.ts` | 776 | 201 (0) | app tools by design (the upgrader asks about the app's tools; kit tools are `tool-egress`'s) |
| `kit-only/upgrade-field-report.test.ts` | 2 | 2 (0) | ok |
| `ui/contrast.test.ts` | 3 | 3 (1) | ok |
| `ui/dev-accounts.test.ts` | 1 | 1 (1) | ok |
| `ui/kit-tokens.test.ts` | 184 | 184 (181) | ok |
| `ui/theme-fallback.test.tsx` | 1 | 1 (0) | ok |

| Script | Before | After (in packages) | Verdict |
|---|---|---|---|
| `kit-boundaries.mjs` | 1042 | 1129 (715) | ok |
| `kit-ledger.mjs --check` | 1025 | 1104 (699) | ok |
| `plugin.mjs check example-feature` | 923 | 1020 (706) | ok |
| `kit-thin-pages.mjs` | 788 | 213 (0) | the app's pages by design (a package cannot import a page: `kit:boundaries`); **its api/query rules were vacuous, fixed** |
| `design-lint.mjs` | 280 | 280 (181) | ok |
| `apps/web/scripts/tool-egress.ts` | 272 | 279 (229) | ok |
| `plugin-api-doc.mjs --check` | 156 | 162 (139) | ok |
| `unit-doors.mjs --check` | 53 | 53 (0) | app units by design |

Typecheck coverage, by `tsc --listFilesOnly` over every program the gate runs: of the tracked
`.ts/.tsx/.mts` files under `apps/` and `packages/`, one is in no program before and after
(`apps/cli/vitest.config.ts`); no program's `include` matches nothing.

**Defects found and fixed** (each its own commit):

- **`actor-constructions`** (kit-only; who may build a system, person or public actor) walked
  `apps/web/src` only: 787 files before, 212 after, none of them the constructors it pins. A
  `systemActor()` forged in a package passed. It now reads every source root, names the allowed
  files by kit key, fails when a listed file stops naming its constructor, and holds a floor per
  package. The import check also learned the `internal/` path.
- **Thin pages** (`scripts/lib/thin-rules.mjs`, shared by `kit:thin-pages` and `plugin check`): the
  `api` and `query` rules compared a page's resolved import with `apps/web/src/ui/lib/*`, which the
  move emptied, so a page importing kit-ui's `api` client or query keys was never fat. Its rule
  tests kept passing because their resolver mapped the old app paths. The transports are now
  kit-files keys resolved on first use (a missing one throws); the tests resolve packages with
  the boundary check's resolver.
- **Six platform guards** (`platform-ai`, `-jobs`, `-runs`, `-rate-limits`, `-storage`,
  `plugin-context-platform`) refused a specifier containing `platform/cloudflare/`. The
  implementation is `@rocketflare/kit-platform-cloudflare` now, so an app route importing it (shell,
  which `kit:boundaries` lets import any package) passed all five neutral-side checks. Each now
  refuses the folder and the package, by name or path.
- **`process.env` and Node-only APIs**: nothing scanned for them. `package-typecheck-gate` proves
  `types: []` refuses both, but only in a fixture with no dependencies: in kit-core, kit-ai,
  kit-agents, kit-mcp and kit-sdk, pino's and undici's declarations reference `@types/node`, and a
  probe of `process.env` plus `node:fs` in each passed `tsc`. New config test `node-apis`: parses
  the app's and every package's `src/` but the CLI's, the `testing/` fakes and test files; refuses
  `process` reads, `node:*` other than `node:async_hooks`, Node built-ins by bare name, `pg` and
  `ws`. No violation exists today.
- **`shared-imports`**: one list served both roots, so kit-contracts could import itself or the
  app's side by name. kit-contracts now has the strict list (zod, type-only `@casl/ability`,
  `@ag-ui/core` in `ai/agui.ts`); `packages/shared` adds the contracts packages. Each root's
  manifest may declare only its list, and the scanner must find imports in each root.
- **`ui-sources`**: nothing said which packages are UI packages. Every kit package carrying JSX or
  `className` must be in `UI_PACKAGES`, and `ui/index.css` must import its `styles.css`.
- **Package manifests** (new kit-only `kit-package-manifests`): an unused workspace dependency
  (kit-ai on kit-ui, tried) passed everything. Each moved package's kit `dependencies` must equal
  the kit packages its `src/` imports (type-only, dynamic, `declare module` included), as
  `workspace:*`, never peer or dev, and every edge must go down the map's order.

**Floors added**: `driver-results` (every source root read, over 600 files, over 5 raw
`execute()` sites with one in a package; `unscannedRoots` in `tests/helpers/source-files.ts`);
`unscoped-allowlist` (over 300 tenant-table queries, over 5 in each of kit-core, kit-ai,
kit-agents, kit-mcp); `rls-coverage` (over 30 tenant tables, was over 0); `schema-slices` (over 40
table files); `rename-safe-identifiers` (over 600 package and 100 app files); `actor-constructions`
and `node-apis` as above. Already floored or exact: `instance-checks`, `shared-imports`,
`runtime-names-guard` (stale-entry and folder checks), `role-name-comparisons` and the unscoped
list (equality with a non-empty list), `kit-thin-pages` (over 50 pages), the cadence globs (each
must match a file).

**Non-negotiables with no path-scoped guard**, unchanged by the move: secrets (gitleaks over the
whole repository in CI; `hasCredential` at run time), routes-enqueue (behavioural tests only), the
network guard (a runtime `fetch` patch in the api setup).

**Named leftovers, checked on this tree**: `driver-results` exempts `kitFile('kit-core/db/client')`
and its fixture proves the old path is no longer exempt. `unscoped-allowlist` keys are kit keys and
read 529 sites as before. `schema-slices`, composition tests (`platform-ai` 124 → 125,
`platform-jobs` 17 → 17, `agent-directory` 88 → 91, `plugin-context-platform` 28 → 29) read at
least what they did. `ui-sources`: a vite build's CSS holds `line-clamp-3`, `gap-x-4`,
`bottom-full` and `drawer-overlay`, classes only kit-ui uses; with kit.css's `@source` removed, all
four are gone and two `ui-sources` tests fail; without the app's import of kit-ui's stylesheet,
`kit-tokens` and the new `ui-sources` test fail. `platform-conformance-imports` refuses a suite
importing the platform package by name and a private kit-ai module by relative path.
`release-lib`'s 23 cadence globs (85 before, in place) match the same 91 files, 82 of them in
packages now. `rename-safe-identifiers` and `runtime-names-guard` fail on a kit name planted in a
package. `kit-conformance` callers: a route literal planted in kit-ui and in kit-cli each fails
`kit:boundaries`. `example-recipes` reads the same 82 files and passes; `surfaces-off-packages`
holds the manifest off package files.

**Package rules**, each proved by a planted violation: an upward import (kit-ai → kit-agents), an
import of `@/…`, a relative path out of a package, an import of a stub by name and by path, and a
stub naming a kit-internal subpath each fail `kit:boundaries`; a dropped `exports` key fails
`kit-packages-moved` and `kit:boundaries`; an unused dependency fails the new manifests test (and
nothing else); an app source file reaching a private kit module by relative path fails
`kit:boundaries` (`internal`).

**Mutation list** (planted in a package file, guard red, reverted): `driver-results` (a cast
`.rows` read in kit-ai), `unscoped-allowlist` (an unscoped `conversations` select in kit-ai),
`actor-constructions` (a `systemActor` call in kit-ai and an actor literal in kit-mcp: both
green before the fix), `role-name-comparisons` (`role === 'admin'` in kit-ai), thin pages (a page
importing kit-ui's `api`: green before the fix), `node-apis` (`process.env` in kit-core, `node:fs`
in kit-sdk), `shared-imports` (`hono` and kit-core in kit-contracts, kit-core in shared, `hono` in
kit-contracts' manifest; kit-contracts importing itself green before the fix), `schema-slices` (a
table file outside the slice), `rename-safe-identifiers` and `runtime-names-guard` (the kit name in
a package), `ui-sources` (a `.tsx` with `className` in kit-sdk; the app's import removed),
`kit-package-manifests` (kit-ui added to kit-ai's dependencies), the platform guards (the platform
package imported by an app route in three of them and by kit-sdk: green before the fix), and the
floors of `driver-results` and `unscoped-allowlist` (each scan narrowed to `src/`: the floor test
red).

**B2 work list**: 234 relative imports from 154 test files reach a private module of a moved
package (`apps/web/tests/api` 91 + 12 in `security/`, `ui` 63 + 5 in `helpers/`, `config` 53 + 1,
`kit-only` 1, `apps/cli/tests` 8; by target: kit-ui 76, kit-agents 58, kit-ai 41, kit-mcp 21,
kit-core 18, kit-platform-cloudflare 11, kit-cli 8, kit-contracts 1). No non-test file does, and
`kit:boundaries` refuses one.

**Found, not fixed** (outside this slice or not a guard):

- `scripts/lib/surface.mjs`' `SUGGESTED_ENTRY` keys the advice `plugin check` prints by old
  resolved paths, so a plugin reaching into a package gets the generic suggestion. The refusal
  itself holds (`isDeclaredEntry`). The `PUBLISHED_PLUGIN_CROSSINGS` targets are B3's.
- `kit-guard-rules.mjs` rule `queue-dispatch` names `apps/web/src/platform/cloudflare/queue.ts`,
  which no longer exists; the file is steered by the `kit-packages` rule, so only the specific
  advice is lost (the docs slice owns that file). The conformance message names
  `packages/shared/src/routes` for the route contracts.
- `.rocketflare.json` `core` lists `packages/shared/type-tests/**`, which matches nothing now
  (`packages/kit-*/**` covers where it went).
- `pnpm gate --changed` runs a test that reads the repository only when its own source imports
  `fs` or `child_process` or a reading helper: seven of the 73 source-reading tests (eight before
  the move) are picked only through vitest's import graph, so a change to a package file the
  graph does not reach skips them. The full gate runs them.
- The root `CLAUDE.md` says `build:api` catches `process.env`; it does not (nodejs_compat provides
  `process`). The new `node-apis` test is what does.
- `vitest.config.ts`'s coverage `include` lists app folders only (a report, not a guard).

**Checks on the tip**: `pnpm gate` (once, after one typecheck fix), `pnpm kit:ledger --check`,
`pnpm kit:boundaries` (1369 files), `pnpm kit:thin-pages` (78 pages), `plugin-api-doc --check`
(882 members), `release-check --unreleased --base kit/1.0-phase-b` (no behaviour change, no
fragment).

**Not verified**: the guards in a renamed copy or an examples-removed copy (the copy guards read
packages through `kit-files` and `sourceFiles`, both of which ship; the floors were set with the
examples' two tables and their files in mind); the api project under instrumentation; the
`driver` project and the evals tests were not instrumented; the plugin run with the CI plugins
installed. The audit's file counts cover reads through `fs`; a guard that reads through a child
process's stdout (`git show`) is counted only when that child is Node.

---

## As built: package guidance and docs

S3, on `kit/b1-docs` from `kit/1.0-phase-b` at `981bbfd8`.

**The README shape.** Every `packages/kit-<name>/README.md` opens `# @rocketflare/kit-<name>`, a
purpose paragraph and a **Not here** line (which sibling owns the neighbouring thing), then exactly
these headings in this order: *Where it sits* (an `Imports:` line and an `Imported by:` line naming
kit packages, then the order rule); *Folders* (a table, one row per folder: `(root)` and every
top-level folder, sub-areas where the layout names them; a folder the layout describes carries the
layout's own words); *Public, kit-internal and private* (the three tiers, the rule that an app or
a plugin imports public subpaths only, the package's public modules); *How it works*; *Where a new
thing goes* (§1.4's decision rules made concrete); *Rules you must not break* (each with its
guarding test); *Testing it* (tests still in `apps/web/tests` and `apps/cli/tests` until they
follow their packages, with real commands). `CLAUDE.md` beside it is exactly `@README.md`. An area
with more to say has an **area guide**, `src/<area>/README.md` with the same one-line `CLAUDE.md`,
named from the package README; there are ten: kit-core `permissions/`, `db/`, `http/middleware/`,
`jobs/`; kit-ai `models/`, `tool-loop/`, `knowledge/`, `knowledge/facts/`; kit-agents `runtime/`,
`runs/`. Sizes: 9 READMEs 8.1–25.9k characters, area guides 8.4–34.8k (kit-core's `db/` is the
largest, mostly the table registry), 320k in all.

`apps/web/tests/kit-only/package-readmes.test.ts` holds all nine (46 tests): the title and headings
in order; under 40,000 characters; every top-level folder under `src/` has a row and every row
names a folder that exists; a folder row's words equal the layout's; `Imports` and `Imported by`
equal the `package.json` workspace dependencies both ways; every `@rocketflare/kit-*/<subpath>`
named is in that package's `exports`; every repository path named exists; every area guide is
named, capped and paired; no decision or slice number. Mutated (a renamed folder row and a
non-exported subpath in kit-agents' README): two tests failed.

**`KIT.md` files: 22 → 11.** Deleted with their `CLAUDE.md`, folded first: `api/services`,
`services/ai`, `services/knowledge`, `services/mcp`, `api/middleware`, `permissions`, `db`,
`db/schema`, `ui/lib`, `api/workflows`, `api/queues`. Where each went:

- `api/services` → kit-core README "How it works" (a service's shape, entry points, the
  organisation's life cycle, realtime, feature flags); Visibility → `permissions/README.md`.
- `api/middleware` → `http/middleware/README.md` (the order table, codes, adding one); the mount
  order also stays in `.claude/rules/kit/api.md`.
- `permissions` → `permissions/README.md`, section for section.
- `db` → `db/README.md` (slices and views, the driver seam).
- `db/schema` → `db/README.md` (the table registry, now by package and complete; conventions; RLS,
  with the revoked and excluded lists corrected against the code), and `.claude/rules/kit/database.md`
  (the schema barrel, conventions for every table, the adding-a-table checklist, domain first).
- `api/queues` → `jobs/README.md`.
- `services/ai` → kit-ai README and its `models/`, `tool-loop/`, `knowledge/` guides.
- `services/knowledge` → `knowledge/facts/README.md`; ingest and retrieval rules → `knowledge/README.md`.
- `services/mcp` → kit-mcp README.
- `ui/lib` → kit-ui README (one row per destination folder: `api/`, `streams/`, `navigation/`,
  `display/`, `styles/`, the component folders).
- `api/workflows` → the run body to `runtime/README.md`; the Cloudflare adapter and its tests to
  the kit-platform-cloudflare README.
- `services/agents` (kept: the folder holds the app's registry and examples) → runtime and runs
  rules to kit-agents' README and guides; the file is now a short guide to the registry, the
  examples and adding an agent.

Kept and brought up to date: root `KIT.md`, `apps/web/src/{ui,plugins}`, `ui/pages/{agents,chat,
documents,settings}`, `api/routes`, `apps/cli`, `packages/shared` (31k → 6k: the kit contracts went
to kit-contracts' README), `tests/driver`. Dropped as kit-only: the `binding-read` ratchet
paragraph. Corrected rather than copied: the RLS lists, the token-encryption module and column,
two helpers that are now private.

**Rules.** Every `.claude/rules/kit/*.md` `paths:` re-pointed: four globs matched nothing after the
move (`kit-config/**`, `api/scheduled.ts`, `platform/cloudflare/**`, `services/ai/tools/**`).
`apps/web/tests/kit-only/rule-paths.test.ts` fails a glob that matches no file and a kit package
source file that loads no rule beyond code quality; on the previous globs it failed both.

**Stale paths.** A scratch scanner over the guidance files (docs, rules, skills, every `KIT.md`,
`CLAUDE.md` and `README.md`, the guard's rules): 269 stale paths in 41 files before; 64 in 15
after, of which none is a moved file: 10 are the guard's match lists (below), 2 are
package-relative names the scanner misreads, the rest are `apps/web/scripts/` paths written
relative, gitignored or generated files, placeholders and paths inside a plugin's tree.
`rf-agent-docs`' `check.mjs`: rule-glob failures 4 → 0, warnings 295 → 48 (all generated
`docs/design/` paths and line-count targets); the two `/rf-replant` failures predate this.

**Root and the copy's developer.** `KIT.md`'s Architecture block draws the tree as it is (the
scaffold under `apps/web/src`, the nine packages with one line each, a paragraph on tiers and the
import order); "Changing the core" says the packages are sealed (extended through seams, replaced
whole by an upgrade) and that the guard still steers an edit to one. `docs/ADAPTING.md` §3 and
`rf-how-do-i` say the same. The guard's advice no longer names moved files (`permissions/abilities.ts`,
`coreHandlers`), its package rule says "sealed", and its session text says so first.

**Gaps in the guard, reported, not changed:**
- `packages/kit-*/**` is the `steer` tier (refused once, then allowed and recorded); §13 of the plan
  wants a `sealed` tier whose refusal names copy-out, patch and eject (B2).
- `packages/kit-*/**/CLAUDE.md` matches `app-guidance` (`**/CLAUDE.md`, the open tier, matched
  before steer), so an edit to a package's `CLAUDE.md` passes as the app's own guidance; the 0.x
  upgrader would also call it app-owned. The package READMEs were not added to `guidance.kit`:
  they are sealed package files, covered by `core` and the `kit-packages` rule, not co-owned
  guidance with an app half.
- Six steer rules match only moved paths (`auth` partly, `middleware`, `tenancy-seam`,
  `permissions`, `observability`, `ui-primitives`), so their specific advice never shows; package
  files get the generic package advice. Re-point them at the package paths, ahead of
  `kit-packages`. (`queue-dispatch` was re-pointed at the orchestrator's request.)

**Also, at the orchestrator's request:** `plugin check`'s `SUGGESTED_ENTRY` (`scripts/lib/surface.mjs`)
keyed by package paths (19 keys named files that no longer existed), held by
`tests/kit-only/suggested-entry.test.ts`; the manifest's `core` drops `packages/shared/type-tests/**`;
`KIT.md` names `node-apis.test.ts` as what keeps Node APIs out of `apps/web/src` and `packages/kit-*`
(that test is on the integration branch, not this base). The reviewed-tree check in
`scripts/codemod/layout.mjs` skips `.md` files, so area guides under `src/` are not taken for
modules.

**Structure findings** (for the owner before 1.0 freezes the paths): see the slice report; in
short, `knowledge/documents/files.ts` is file service; budgets are split across kit-ai `spend/`
and kit-agents `budgets/` with a shared error; `autonomy_limits` lives in kit-ai but is
administered only by kit-agents; `runs/sweeps.ts` holds the audit prune; `requireMultiTenant` has
two public homes; `features/` has no public subpath; LIKE escaping has no public subpath;
`FILE_SCOPES` is defined in kit-contracts and mirrored in kit-core; 85 source comments in 70
package files still name old paths.

**Not verified:** the full gate (the orchestrator runs it); the API and UI suites (no code
behaviour changed: four doc comments, three comment paths); the "Testing it" commands beyond the
package typecheck scripts' existence; every carried-over constant and per-mount detail against the
code (identifiers were grepped, values not all re-traced); CONCEPTS read end to end for prose
that went false without naming a path.

## As built: structure fixes (`kit/b1-structure`, 2026-12-03)

Phase 1 of the structure fixes the move left: every item outside kit-ai. kit-ai's share (the
document-file service, `autonomy_limits`, the budget error, its comment sweep, its two
`hasFeature(auth.features, …)` callers) waits for Phase 2. No behaviour changed; one commit per
fix.

### How to move a module after the move

The layout rules are history: each maps a module's 0.x path to where it sits now, so a stub at a
0.x path is still checked, and the reviewed tree still shows each module's 0.x name. The reviewed
tree is generated from the packages' folders, so it is never edited by hand.

1. `git mv` the file to its new place in the package (or to another package).
2. In `scripts/lib/kit-layout.mjs`, edit the rule that places it: change its `to`, or move the
   rule to the other package's `rules`. A rule moved to another package also gets a line in the
   new package's `crossed` (`'<path under src/>': '<the package it was in>'`), so the reviewed
   tree names its old public subpath under the package that had it. A module with no 0.x path
   (split out of another, or new) instead gets a line in that package's `added`:
   `'<path under src/>': '<why it exists>'`.
3. Public or kit-internal: add or rename its subpath in `PACKAGE_ENTRIES` / `INTERNAL_ENTRIES`
   (`scripts/lib/kit-packages.mjs`). A path with `/internal/` is kit-internal; one with neither is
   private.
4. Fix the imports (`rg` the old subpath and the old relative path).
5. `node scripts/codemod/layout.mjs --write` (the reviewed tree and every moved package's
   `exports`; it refuses while the plan has problems), then `pnpm kit:ledger`, and
   `node scripts/plugin-api-doc.mjs` if a plugin-API member moved. A ledger row may be re-keyed;
   a member never vanishes.
6. A public name that changes keeps working: leave a stub at the old subpath
   (`export * from '<new>'`) or re-export the member from its old module, and say which in the
   porting note. Where the move also changes the signature, a stub keeps nothing working. Leave
   none, and say so in the porting note.
7. Update the package README: the folder's line (its words are the layout's `folders` words,
   which `package-readmes.test.ts` compares), any row naming the module, and the area guide.
8. Run `pnpm kit:ledger --check`, `pnpm kit:boundaries`, `node scripts/plugin-api-doc.mjs --check`,
   the kit-only layout and README tests, and the suites for the code touched.

Before this slice step 5 was a hand edit of the generated tree followed by a regeneration that
read the tree back, and a module created after the move could not be listed at all. Now the tree
comes from the files (`layoutOrigin` inverts the rules, choosing only among the 0.x paths the tree
records and throwing on two answers), `added` lists the new modules, and `--write` writes the
tree and the `exports` in one step. Regenerating with no change was byte-identical.

### The items

- **(a) Audit prune.** `runPruneAuditEvents` moved from kit-agents `runs/sweeps.ts` to the new
  private `governance/audit-retention.ts` (listed in `added`). Same cron, same task order;
  `agent-audit.test.ts` imports it from the new module; the unscoped allow-list key is re-keyed.
- **(b) `requireMultiTenant`** has one home, `@rocketflare/kit-core/org/tenancy` (now a public
  entry); kit-core `http/route-helpers` no longer re-exports it. Its one importer, the app's
  `auth/session.ts` route, imports the new subpath. The ledger row is re-keyed with the same hash.
  Plugins: none import it (the public plugin repository and the private one, counted only).
- **(c) `hasFeature`.** One definition, public at `@rocketflare/kit-core/features/flags` (listed in
  `added`), taking the auth object; kit-sdk `auth` re-exports it instead of defining its own, and
  `@/plugins/api` keeps exporting it. The two definitions were the same `includes` over the same
  array; they differed only in the first parameter (the auth object or its `features` array) and
  the name's type (`string` or the registered `FeatureName`). The kit-only array form stays in
  `features/internal/resolve.ts` for kit-ai's two callers until Phase 2. The plugin-entry hash of
  `hasFeature` changed (the definition moved); the signature a plugin sees did not.
- **(d) LIKE helpers.** `escapeLike`, `containsPattern`, `prefixPattern` are exported by
  `@rocketflare/kit-sdk/db` and `@/plugins/api` (plugin surface 882 → 885 members);
  `.claude/rules/kit/database.md` now sends app and plugin code there.
  `like-search-literal.test.ts` proves both routes give the kit's functions. Two published
  plugins carry their own copy of `escapeLike`; they can drop it at their next release.
- **(e) `FILE_SCOPES`** is defined once, in `@rocketflare/kit-contracts/files`; the kit-core
  `files` table imports it and re-exports it and `FileScope` for existing importers.
  `pnpm db:generate`: "No schema changes".
- **(f) `BudgetExceededError`: recommendation only, not moved.** It lives in kit-ai
  `spend/internal/budgets.ts`, extends kit-core's `ApiError`, is kit-internal and on no plugin
  entry. kit-ai's chat budget throws it; kit-agents' agent and domain budgets throw it; kit-agents'
  `TenantBudgetExceededError` subclasses it. Nothing in source catches it by class (one test
  does); the error envelope serves it as an `ApiError`. It cannot go to kit-contracts (zod only,
  below kit-core), and its wire shape is already there (`budgetExceededDetailsSchema`,
  `ERROR_CODES.aiBudgetExceeded`, `BudgetScope`). Moving it to kit-core would put an AI-spend
  error in the core for one subclass's sake. **Recommendation: leave it in kit-ai `spend/`**;
  Phase 2 fixes the stale paths in its doc comment.
- **(g) Comment sweep, outside kit-ai.** Measured by the permanent test below (it also counts a
  comment naming a 0.x stub of `@rocketflare/shared` where the package module is meant): 340
  findings in 173 files before, 0 after; kit-ai 100 in 64 files, left for Phase 2. My first
  scanner, without the stub check, counted 285 in 158 files (235 paths, 38 decision numbers,
  2 fork mentions, 10 false hits on "S3"). Comments only: no code line changed. The new kit-only
  test `source-comment-paths.test.ts` parses every kit package source file (8,186 comments,
  about 790 paths checked) and fails on a path that resolves nowhere, a kit subpath not in
  `exports`, a `@rocketflare/shared` stub name, a decision number or the fork's name. kit-ai is
  held to a ceiling of exactly 100, which Phase 2 lowers to 0. Floors: over 5,000 comments, over
  700 paths. A planted stale path, decision number, stub name and missing subpath each failed it.
  Example code inside a comment (`import('./ui/pages/X')`) is not checked.
- **(h) `UI_ENTRY_ALLOWED`** (`apps/web/tests/helpers/plugins.ts`) drops three `@/ui/...` paths
  that no longer exist. No plugin imports them at any tag (public repository; the private one,
  counted only).
- **(i) Guidance splits.**
  - `apps/web/src/plugins/KIT.md` 39,915 → 35,029: its UI section is now
    `.claude/rules/kit/plugin-ui.md` (5,478), loaded for `apps/web/src/plugins/*/ui/**`.
  - kit-core `src/db/README.md` 34,827 → 10,131: the table registry is now `src/db/TABLES.md`
    (25,092), a lookup no `CLAUDE.md` loads. `package-readmes.test.ts` holds such a reference to
    the guide checks (named by the package README, under the cap, every path and subpath real).
  - `.claude/rules/kit/testing.md` 40,197 → 23,091, split by test kind: `testing-api.md`
    (11,720; background work, producers, uploads, what every API test includes; loaded for
    `apps/web/tests/api/**`, the helpers, kit `testing/` modules and a plugin's `tests/api/**`) and
    `testing-plugins.md` (6,835; a plugin's tests, `@testkit`, the host's plugin suites).
    `testing.md` now also loads for a plugin's tests, which it did not before. Its inner-loop
    example had a path from the repository root, which runs nothing; it is now from `apps/web`.

### Numbers

- Worker bundle (`dist/api/worker.js`, unminified): 5,755,622 → 5,756,352 bytes (+730). A diff
  of the two shows only comment text, which the unminified bundle keeps. Upload 5,620.72 →
  5,621.44 KiB, gzip 1,100.93 → 1,101.06 KiB.
- UI: start-up 189.2 kB JS gzip (+1.0 kB of plugins), 37.5 kB CSS, and Home 25.8 kB, the same
  before and after.
- Plugin surface 882 → 885 members (the three LIKE helpers). Ledger 5,024 rows; three rows
  re-keyed or re-hashed (`requireMultiTenant` re-keyed, same hash; `hasFeature` and `FileScope`
  re-hashed because their definitions moved), none removed.

### Not verified

- The full gate (the orchestrator runs it); `pnpm test` was run in full twice. The first run failed one kit-only test: the example-feature manifest did not record `FILE_SCOPES`, fixed by `pnpm plugin export example-feature --in-place`. The second run passed every step: cli 283, evals 50, api 2,222, the other web projects 6,695, and the driver suite under neon 20.
- Phase 2 items (above).
- The private plugin repository was searched for the changed names (counts only); a published
  plugin built against the 0.x names was not installed and run.
- The split rules were checked by `rule-paths.test.ts` (every glob matches a file) and the
  agent-docs check (no new finding), not by watching which rules a session loads.

Commits: `04e5ac4a` (layout tooling), `c3d0a2d9` (a), `3bd6cc51` (b), `4474aa27` (c), `866b713a`
(d), `95d44490` (e), `8eaa0f84` (h), `bef14a0b` (g, comments), `a9c04727` (g, test), `22865af4`,
`5f2989af` and `94d65825` (i), `0e17f98f` (porting note), `91518e3e` (example-feature manifest),
and this entry.

### Phase 2: kit-ai's share

- **The file service moved to kit-core `files/`, with the dependency inverted.** `openFile` and
  `deleteFile` are now `@rocketflare/kit-core/files/files`. The only thing the service needed from
  knowledge was one rule: a `documents`-scope file inherits its document's visibility and cannot
  be deleted on its own. That rule now goes through the seam the knowledge unit already
  registers.
  - An `UploadTarget` may carry an `owner` (`FileOwner`: `canRead`, `deleteRefusal`), and the
    `documents` target does.
  - The service takes the caller's `units` (`unitsOf(c)`) and asks the target named by the row's
    scope.
  - Answers are unchanged with knowledge installed.
  - Without knowledge, a leftover original is unclaimed. It is a 404 when read, and its uploader
    or an admin may delete it. This is a new test in `file-access-rules.test.ts`.
  - `ai-units-removal.test.ts` passes unchanged. The `.rocketflare.json` surfaces named neither
    path.
  - There is no stub at `@rocketflare/kit-ai/knowledge/documents/files`, because the signature
    gained `units`.
  - **The recipe needed one fix.** `layout.mjs` computed a crossed module's old subpath under its
    new package (`@rocketflare/kit-core/services/ai/files`, a name that never existed). It now
    reads `LAYOUT[id].crossed`, and recipe step 2 says so.
- **`autonomy_limits` is not moved, because the tool loop reads it directly.** kit-ai's
  `tool-loop/surface-limits.ts` (`unitAutonomyLimits`) selects the unit limits that the chat and
  MCP tool builders apply at call time (`knowledge/tools/index.ts`). kit-agents sits above
  kit-ai, so a table in kit-agents would be out of the loop's reach. The table stays in kit-ai's
  base schema slice. kit-agents' governance writes it and reads it through
  `@rocketflare/kit-ai/schema`.
- **`hasFeature`:** kit-ai's three calls (two in `documents.ts`, one in `facts-admin.ts`) now use
  `hasFeature(auth, …)` from `features/flags`. The kit-internal array form is removed (one ledger
  row). Two kit-contracts comments that showed the array form were updated.
- **`BudgetExceededError`** stays in kit-ai `spend/internal/budgets.ts`. Its comment now says who
  throws it, what extends it, and why kit-ai is its home.
- **kit-ai comment sweep:** 94 findings → 0.
  - The findings were stale 0.x paths, `@rocketflare/shared` stub names, a module that no longer
    exists (`@rocketflare/shared/ai/models`, now `@rocketflare/kit-contracts/ai/internal/models`),
    24 decision numbers and two references to a numbered decision list.
  - Comments only.
  - `source-comment-paths.test.ts` no longer has a ceiling: every kit package is held to zero.
- **Checks:** `pnpm db:generate` printed "No schema changes". The ledger has 5,085 rows, and
  `--registries` gives the same under two registries. Plugin surface: 885 members.
  `kit:boundaries`, `kit:thin-pages` and `plugin check example-feature` are clean.
  `release-check --unreleased --base kit/1.0-phase-b` passes with the Phase 2 fragment
  (`file-service-in-core.md`). Full `pnpm gate` passed (api 2,227, other web projects 6,720, driver under neon 20, cli 283, evals 50; start-up 189.2 kB and Home 25.8 kB unchanged; upload 5,627.56 KiB, gzip 1,102.36, measured on the merged base with the AI split).
- **Not verified:** a copy with knowledge removed was exercised only through the unit-list test
  and `ai-units-removal.test.ts`. `pnpm examples remove feature-knowledge` was not run end to end
  on a scratch copy.

Commits: `daf2c1a9` (file service), `e8fbab4c` (`hasFeature`), `11040683` (budget error comment),
`9bee8999` (kit-ai comments, test without a ceiling), the porting note, and this entry.

---

## As built: kit-ai split into units (`kit/b1-ai-split`, 2026-12-03)

### Design (written before the code)

**The problem.** kit-ai registered as one unit, `kit:ai`. A copy that removed the chat or the
knowledge scaffold kept that feature's jobs, its upload target, its tools (on chat, agent runs and
MCP), its Home part, its prompts in Settings → Prompts and its tables, because they all arrived
with the one unit.

**Three units, one package, no module moves.** The unit is a matter of registration; the folder
layout is unchanged.

| Unit | Id | File | Owns |
|---|---|---|---|
| the AI base | `kit:ai` (kept) | `unit.ts` (`kitAiUnit`) | models and resolution, prompts, decisions, the tool loop, spend; Home's `spend` part; tables `ai_configs`, `agent_models`, `prompt_overrides`, `ai_usage`, `autonomy_limits`; prompts `agent-decide`, `evals-judge` |
| chat | `kit:chat` (new) | `chat/unit.ts` (`kitChatUnit`) | job `chat.compact`; Home's `chat` part; prompts `chat`, `chat-compaction`; tables `conversations`, `messages` |
| knowledge | `kit:knowledge` (new) | `knowledge/unit.ts` (`kitKnowledgeUnit`) | jobs `document.index`, `.convert`, `.reembed`, `.contextualize`, `knowledge.extract`; what a dropped document job leaves (`onJobDropped`); the `documents` upload target and visibility resource; Home's `knowledge` part; the four knowledge tools (`search_knowledge`, `get_document`, `list_documents`, `lookup_facts`) on chat, agent runs and MCP; prompts `knowledge-extract`, `knowledge-context`, `knowledge-decide`; the re-embed when the embeddings model changes; tables `documents`, `chunks`, `document_groups`, `knowledge_entities`, `knowledge_facts`, `knowledge_value_judgements` |

None of the three has a cron or an event (the AI crons are kit-core's and kit-agents'; the kit's only
event is `kit.run.settled`). Edges: chat and knowledge each `dependsOn` `kit:ai`; chat does not
depend on knowledge; nothing depends on chat or knowledge. `dependsOn` is a governed-unit field the
admin screens read; on kit units it is only checked by the composition test (every edge present).

**Registration, one line per unit per twin.** `src/kit.ts` lists `kitAiUnit`, `kitChatUnit`,
`kitKnowledgeUnit`. The schema twin (`db/schema/index.ts`) lists one slice per unit:
`kit-ai/models/schema` (the base's tables: the set the inference context's database view already
types), `kit-ai/chat/schema`, `kit-ai/knowledge/schema`; the relations twin spreads one part per
unit (`kit-ai/chat/relations`, `kit-ai/knowledge/relations`, the base's in `kit-ai/models/relations`).
The CLI twin is the `docs` and `facts` registrations in `cli.ts` (knowledge; chat has no command).
The UI twin is the scaffold already in the surfaces (nav items, `App.tsx` routes, Home sections).
**The contracts twin gets no line** (below).

**Public subpaths: additions only.** The root `schema.ts` and `relations.ts` stay what §1.4 says,
every table kit-ai owns (they are imported for chat and knowledge tables by kit-agents, the evals,
the seed and tests), now composed of the three slices; `aiUserRelations` / `aiTenantRelations` stay
the whole package's. New subpaths: `chat/unit`, `chat/schema`, `chat/relations`, `knowledge/unit`,
`knowledge/schema`, `knowledge/relations`, `models/schema`, `models/relations`. The one public member
whose shape changes is `kitAiUnit` itself: it becomes the base. Nothing outside the app's `kit.ts`
imports it (both plugin repositories: zero imports of `kit-ai/unit`, zero readers of `kit:ai` or
`KIT_UNIT_IDS`, zero `dependsOn` naming a kit unit). `KIT_UNIT_IDS` gains `chat` and `knowledge`.

**The crossing.** `models/configs.ts` (inference) called `knowledge/documents/reindex.ts` after a
save that changed the embeddings model. Cut by a unit slot: a kit-ai unit may carry
`onEmbeddingsModelChanged`; the knowledge unit's is the re-embed. `saveAiConfig` / `deleteAiConfig`
take the app's `units` (required, so a caller cannot silently lose the re-embed) and call every
unit's hook after the commit. Without knowledge, an embeddings change re-embeds nothing, as there is
nothing to re-embed. The contexts baseline drops its one crossing.

**Tools.** The tool list (`knowledge/tools/index.ts`, used by chat, agent runs and MCP alike) adds
the four knowledge tools only when `kit:knowledge` is in the context's `units`; plugin and domain
tools are unaffected. Chat without knowledge answers with whatever tools remain (none in a bare
kit); `CHAT_KNOWLEDGE_TOOLS` keeps its meaning. The tool names stay reserved (a plugin may not
take `search_knowledge` in a copy without knowledge either).

**Prompts.** A core prompt that belongs to chat or knowledge is in the merged registry only when
its unit is in the list: Settings → Prompts, `isPromptKey` and the override routes then treat it as
unknown. The kit's own types are unchanged (`RegistryPromptKey` still names it), so no caller
changes.

**What kit-agents and kit-mcp take from chat and knowledge, and what happens when one is absent.**

- *Knowledge tools* (agent runs through `toolsFor('agents')`, MCP through `toolsFor('mcp')`, the
  inventory and the egress check through `assembleAgentTools`): absent unit, absent tools. An agent
  that looks a knowledge tool up by name gets nothing (the example `triage-research` does so; it is
  an example).
- *Chat's tables* in kit-agents' `evals/` (thumbs on a chat message, an eval case from a message,
  a trace looked up by message id): with chat absent these answer the same 404 as an unknown id
  instead of querying a table that is gone. Their deps take an optional `units` (absent = chat
  present, the old behaviour); the app's routes pass `unitsOf(c)`.
- *Chat's AG-UI pieces* (kit-agents' run projection, kit-sdk's `streamChat`): code, not the
  feature; they keep working without the chat unit.
- *kit-mcp* takes nothing else: its server lists `toolsFor('mcp')`.

**Jobs with no unit.** The consumer acknowledges a job whose type no registered unit handles (with
a warning) instead of throwing into a retry loop; with the feature's routes gone nothing enqueues
one.

**Left as they are, for the owner (contract sets, not registrations).** The closed contract sets
are kit-contracts' public constants and stay whole: `CORE_JOB_VARIANTS` keeps the six chat and
knowledge job types (a type with no handler, never sent), `CORE_FEATURES` keeps `knowledge-facts`
and `knowledge-context` (listed, inert, in Admin → Feature flags and `features list`),
`CORE_SUBJECTS` keeps `Conversation` and `Document` (cells in the role matrix, nothing behind them),
the AG-UI names and activity types stay. Moving them into per-unit contract units (the mechanism
plugins and domains use) would change those public members; recommended for the owner as a 1.0
decision, not done here. kit-ai's config slice stays one slice: `CHAT_*` and `KNOWLEDGE_*` stay
accepted, all optional with defaults.

**The recipe.** `feature-chat` and `feature-knowledge` gain a `remove` recipe in the manifest
(their scaffold paths, plus edits: the unit line in `kit.ts`, the slice lines in the schema and
relations twins, the mounts, the `App.tsx` routes and lazy imports, the nav items, the Home
section, and for knowledge the CLI registrations), applied by `pnpm examples remove <id>`, which
learns to remove an optional feature that has a recipe when it is named (never with `--all`). Two
small additions to the edit kinds make that possible without line-matching: `entries` keys an
array element that is a member expression (`KIT_NAV.chat`), a tuple (`['/api/chat', …]`) or an
object with an `id`; and a `jsx` edit removes `<Route path="…">` elements (built as `routes`).

### What was built

The design above, with these differences and additions.

- **Typing.** Taking a unit's slice out of the app's barrel took its tables out of the app's
  `Database` type, and kit-ai, kit-agents and kit-mcp are typed against views that include them, so
  a removed copy stopped compiling (1,355 errors in the first experiment). The app now registers its
  type schema as the barrel widened by every kit-ai table (`src/env.ts`:
  `typeof import('./db/schema') & typeof import('@rocketflare/kit-ai/schema')`), while the DDL and
  the runtime schema stay the barrel. `src/db/registered-schema.ts` exports `registeredSchema`, the
  barrel under that type, and every opener takes it (`kit.ts`, the seed, agent replay,
  `tests/test-app.ts`, the driver suite). A copy without chat or knowledge compiles with no kit
  change; a query against a removed table fails at run time, which is why each reader of one is
  gated by its unit (below).
- **Gated readers.** Knowledge tools and the chat and knowledge prompts by unit presence (as
  designed); feedback, eval export and traces answer a message id with 404 without `kit:chat`; the
  plugin API's five knowledge writes (`ingestDocument`, `ingestDocumentFile`,
  `deleteIngestedDocument`, `ingestPlatformDocument`, `prunePlatformDocuments`) answer 503
  `knowledge_not_installed` without `kit:knowledge`; the consumer acknowledges a job no registered
  unit handles. `searchKnowledgeWith` is not gated: its context carries no unit list.
- **Recipes.** `feature-chat` (11 files deleted, 7 edited) and `feature-knowledge` carry `remove`
  recipes; `pnpm examples` removes a feature with a recipe by name only, never with `--all`. The JSX
  edit kind is named `routes`. Recipes gained `remove.tables` (a feature's tables are a kit
  package's, not in its `paths`), and the migration name is `remove-<feature ids>`.
  `example-agent-research-topic` and `example-hr` now `require` `feature-knowledge` (the first
  searches, the second ingests: `pnpm plugin`'s own rule for an ingester), so removing knowledge
  takes them, `example-agent-triage-research` and `example-sales` in the same call; the refusal
  names them.
- **Behaviour change in a full app:** a chat or knowledge job running as the system now records
  `kit:chat` / `kit:knowledge` as `actor_unit` in activity and audit rows, not `kit:ai`.
  `tests/api/job-actor.test.ts` pins it. An envelope already stamped `kit:ai` still runs.
- **Fixed on the way** (found by the proof, independent of this slice): removing the research
  example alone did not compile. `scripts/lib/seed.ts` typed a demo run's key as the literal,
  `HomeRuns.tsx`'s `STARTER_AGENT` was the literal `'research-topic'`; both are widened.
- **Tests added:** `tests/kit-only/ai-units-removal.test.ts` (7: the app composed without chat,
  knowledge and both has none of the feature's jobs, upload targets, visibility resources, tools on
  any surface, prompts or Home parts; crons and event subscribers unchanged; every `dependsOn` edge
  met; the recipe removes the mounts, routes, nav entries, unit, schema and relation lines and CLI
  commands), `tests/api/chat-without-knowledge.test.ts` (2, part of `feature-chat`: a turn answers
  with no knowledge tool offered, and the prompt list), `tests/config/knowledge-not-installed.test.ts`
  (1), four in `examples-lib.test.ts`, one in `example-recipes.test.ts` (each feature's
  `remove.tables` equals its unit slice's tables). `schema-relations.test.ts` was split:
  the conversations probe to `schema-relations-chat.test.ts`, the documents probes to
  `schema-relations-knowledge.test.ts`, each in its feature's `paths`.
- **Tests changed:** 54 test files import chat and knowledge tables from
  `@rocketflare/kit-ai/schema` instead of `@/db/schema`, so a test that only seeds them still
  compiles in a removed copy. `units-dispatch`, `units-grants` and `kit-units-governance` accept a
  left-out optional kit unit. `units-readers-composition` probes the fixture's ids and checks the two
  new units apart. `schema-slices`, `kit-boundaries` (no crossing left) and `codemod-layout` follow
  the new files; `scripts/codemod/layout.mjs` lists the eight files added after the move
  (`ADDED_AFTER_THE_MOVE`) rather than editing the reviewed tree, and `kit-boundaries.mjs` follows
  nested `export *` barrels when attributing a context edge.

### A full app is unchanged (measured)

- `pnpm db:generate`: "No schema changes, nothing to migrate". `pnpm web db:check` needs
  `.dev.vars`, which the worktree has none of; the same script against this checkout's test
  database connects (Postgres 17, pgvector installed).
- `units-readers-composition` (kit-only): API prefixes, worker-first patterns, every route in order,
  the tools per surface and their owners, open units, knowledge sources and entity types,
  visibility resources, prompt keys, owners and domains, the prompt list, budgets, autonomy targets,
  the inventory, the egress report, requesters, placements and tenant flags are equal to the fixture
  written before units took lists.
- `schema-slices` (kit-only): the barrel's exports and every relation drizzle derives are equal to
  the before-split fixture; the barrel now composes six slices (kit-ai's three).
- Job types, crons, events: the composition test finds the same cron and subscriber lists with or
  without the units; every job type keeps exactly one handler in the full app.
- Ledger (`pnpm kit:ledger`, rows): **added** 61 in kit-ai (the eight new subpaths' members:
  `kitChatUnit`, `kitKnowledgeUnit`, three schema slices' tables, row types, enums and relations,
  three relation parts; plus `knowledgeRegistered`, `EmbeddingsModelChange`,
  `EmbeddingsModelChangeUnit`). **Changed** (hash moved): `kitAiUnit` (now the base), `KIT_UNIT_IDS`
  (two keys added), `saveAiConfig` / `deleteAiConfig` (`units` required in the deps; the
  `db: AiKnowledgeDatabase` field gone, so the narrower `AiInferenceDatabase` is enough), and seven
  kit-agents evals readers (`recordFeedbackAs`, `withdrawFeedbackAs`, `myFeedbackAs`,
  `listFeedbackAs`, `exportEvalCaseAs`, `getTraceAs`, `listTracesAs`: an optional `units` in their
  deps, source-compatible). **Removed:** none. Plugin repositories, read-only: the public one has 0
  files using `kit-ai/unit`, `kitAiUnit`, `KIT_UNIT_IDS`, `kit:ai` or `dependsOn`, and 0 calling any
  changed member; the commercial one, 0 and 0.

### The removal, proved on renamed copies

Each copy: a clone of this branch under `/tmp`, renamed (`rename.mjs my-app --domain example.com`),
`pnpm install`, `plugin-api-doc.mjs`, `lint:fix`, committed, then `pnpm examples remove … --apply`,
`pnpm db:generate`, and the checks. Each ran on its own test database
(`my_app_test_0269bbc6`, `…_b94c71fb`, `…_264c41e1`), dropped by name afterwards.

| | chat | knowledge | both |
|---|---|---|---|
| removed | `feature-chat` | `feature-knowledge` + research, triage, `example-hr`, `example-sales` | all six |
| files deleted / edited | 11 / 7 | 67 / 21 | 78 / 21 |
| migration drops | `conversations`, `messages` (and their policies) | the six knowledge tables | all eight |
| lint · build | green · green | green · green | green · green |
| typecheck | green (first run: 1 error, `tests/ui/home.test.tsx`) | green (first run: 1 error, the same file) | green (first run: 2 errors, the same file) |
| api (files / tests failing) | 24 / 75 | 64 / 289 | 76 / 349 |
| config | 1 / 1 | 3 / 4 | 3 / 5 |
| ui | 4 / 16 | 3 / 19 | 4 / 24 |
| driver | 0 | 1 / 1 | 1 / 1 |
| cli · evals | 283 · 47 passed | 283 · 45 passed | 283 · 45 passed |

The migration ran: every suite migrated its fresh database through it. The figures are after the
three fixes made from the first proof run (one test fewer in each api row than the logs, from
`kit-units-governance`, fixed after the clones and re-run in two of them).

**Every failing test is a kit test of the removed feature (B2's).** Each was read: it calls the
feature's route, seeds or reads its table, expects its tool, prompt, job, nav entry or Home part,
or lists one of its deleted files. None is a failure of something that should survive the removal.

- **Typecheck:** on the first run `tests/ui/home.test.tsx` failed, because it imported
  `pages/chat/HomeComposer` and `pages/documents/HomeDocuments` to test them beside Home. Their
  tests now sit in `home-chat.test.tsx` and `home-documents.test.tsx` (fixtures shared through
  `tests/ui/helpers/home-summary.ts`), which `feature-chat` and `feature-knowledge` list in their
  `paths`, as `feature-agents` lists `home-runs.test.tsx`. The full app passes the same 29 tests
  (20 + 6 + 3). Re-proved on three fresh renamed clones (typecheck only, the suites not re-run):
  `pnpm typecheck` exits 0 in each.
- **Chat:** api `route-conformance` (the chat routes), `chat-compaction`, `chat-stats`, `feedback`,
  `autonomy-limits-surfaces`, `ai-prompt-models-rules`, `actor-record-pins`, `job-actor`,
  `domain-budgets` (chat caps), `agent-models` and `prompt-visibility-rules`, `ai-prompts` and
  `example-sales/api/prompt-visibility` (the `chat` prompt as the sample core prompt),
  `security/chat-approval-gates`, `tool-actor`, `security/requester-urls`,
  `security/plugin-member-checks` (a chat turn), `knowledge-unit-collections` (chat's
  search), `home` (the chat part), `conversations-rules`, `ai-routes-guards`, `ai-resolve-order`
  (the chat 503), `ai-reads-rules`, `agent-run-domains` (seeds a conversation); config
  `platform-ai` (reads `routes/chat.ts`); ui `assembly-nav`, `assembly-units`,
  `navigation-entries`, `home` (the kit's nav and Home with the chat entries).
- **Knowledge:** api `route-conformance` (the knowledge routes), every `knowledge-*`, `document-*`,
  `ingest-retrieval`, `platform-knowledge`, `plugin-ingest`, `plugin-tools`, `agent-tools`,
  `agent-autonomy` (the inventory's knowledge tools), `agent-run-workflow`, the `mcp-*` tests and
  `security/mcp-*` (the knowledge tools over MCP), the role and visibility tests that seed a
  document (`role-rules-*`, `roles-*`, `group-admin-rules`, `groups`, `access-visibility`,
  `file-access-rules`, `owner-of-record-pins`, `rules-sql-agreement`, `visibility-registry`), the
  `security/knowledge-*` tests, `suspended-tenant-jobs` (document jobs), `rls-coverage` (pins
  `chunks` and `documents` as the platform-read tables), `kit-units-governance` (one case files
  knowledge under a unit), `home`, `chat`, `chat-stats`, `chat-tools`, `security/chat-approval-gates`
  (chat's knowledge tools), `ai-prompts`, `agent-models` and `ai-routes-guards`, `actor-record-pins`;
  config `tool-egress`, `platform-storage`, `platform-ai` (read `routes/ai-documents.ts` or expect the
  tools); ui `assembly-nav`, `assembly-units`, `home`; driver `driver.test.ts` (hybrid retrieval
  over documents, part of the conformance suite).
- **Both:** the union of the two lists; no file fails that fails in neither.

### What removing kit-agents would leave behind (measured, not built)

kit-agents is not removable by a line. Taking its line out of `kitUnits` would leave:

- **The Worker:** `AgentRunWorkflow` exported from `worker.ts` and the `[[workflows]]`
  `AGENT_RUN_WORKFLOW` binding in both tomls (`kit-platform-cloudflare/src/agent-run.ts` imports
  kit-agents).
- **Packages that import it:** kit-sdk (5 files: `plugin-types.ts`, `agent-runs.ts`, `ai.ts`,
  `chat.ts`, `emit.ts`, the plugin API's agent surface), kit-mcp (its database view), and
  kit-platform-cloudflare (the run's Workflow).
- **App files outside `feature-agents`:** 5 routes (`budget-overrides`, `domain-grants`, `evals`,
  `feedback`, `traces`), the agent registry and the three example agents, `config.ts` (its slice),
  the schema line and three relation spreads, `plugins/api/index.ts` (re-exports).
- **CLI:** `agents` (with `agents audit`), `traces`, `feedback`, `evals`.
- **Registries:** 10 tables (`agent_runs` and six `agent_run_*`, `ai_feedback`, `audit_events`,
  `budget_overrides`), 4 cron tasks (two prunes at 04:00, the lost-run sweep and the reminders
  hourly), the agent trigger event subscribers, the Home `agents` part.
- Domain grants and budgets are governance built on runs, so "no agents" also means deciding what
  those screens become. A unit split like this one, plus the Worker export as a registration, is
  the shape; it is a slice of its own.

### Not verified

- Neither removed copy was run in a browser or under `wrangler dev`; the build is the dry-run.
- The driver suite in the copies ran under postgres; the neon pass of `pnpm test` stops at the first
  failing step, so it did not run there. In this checkout the gate runs both.
- `pnpm kit:upgrade` porting this change into an existing copy was not exercised; the porting note
  says what to apply.
- CI's `examples-removed` job (`--all`) was not re-run locally; `example-recipes.test.ts` plans it
  and `--all` takes no feature.
- The seed with `--demo` in a copy without chat or knowledge: not run; it writes both features'
  tables and would fail there.
