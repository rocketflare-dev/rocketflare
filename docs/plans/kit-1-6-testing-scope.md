# Kit 1.6: testing scope (the plan for the main slice)

Kit-only plan. Base: 1.5.0 (`295ddc1df`). Source decisions: the grilling of 2026-12-13 (owner's
plan file, "Decisions from the grilling", findings F1 and F5); field rows from the private fix list
(F/U/P). Rule used for every row below: **name the app choice that would fail the check**. None →
the check is the kit's (kit-only or a package test). Harm → fails in an app. Opinion → warns.

Conventions for destinations:

| Short name | Path | What goes there |
|---|---|---|
| `checks/<kind>/` | `packages/kit-testkit/checks/{api,config,driver}/<name>.test.ts` | the always-tier test files (thin: call a suite or a scanner, read inputs) |
| `scan:` | `packages/kit-tools/src/checks/<name>.mjs` (public subpath `./checks/<name>`) | static scanners returning findings `{ file, line, severity, message }`; `pnpm plugin check` reuses them (as `dev/job-payloads`, `dev/tool-egress` are reused today) |
| `suite:` | `packages/kit-testkit/src/conformance/<name>.ts` | DB-backed suites, marked `conformance('<id>', …)` |
| `ko/` | `apps/web/tests/kit-only/…` | kit-only: `ko/scaffold/<name>.test.ts` (no DB, project `kit-only`), `ko/ui/scaffold/<name>.test.tsx` (`kit-only-ui`), `ko/api/<name>.test.ts` (**new** `kit-only-api` project, DB) |
| `pkg:` | `packages/<id>/tests/<kind>/<name>` | the subject is one package's own behaviour |
| `kc.<key>` | `apps/web/src/kit-checks.ts`, `export default defineKitChecks({ … })` | app inputs/exemptions, each `{ [what]: reason }`; type and `defineKitChecks` from `@rocketflare/kit-contracts/checks` (type-only, so `src/` may import it; nothing in the Worker imports the file) |
| `comp` | `testApp()` / `composedUnits()` / `composes()` (`packages/kit-testkit/src/fixtures/{test-app,composition}.ts`) | what the app composes, read at run time |

Classes: **HARM** (fails), **OPINION** (warns in an app, fails in the kit), **KIT-SCAFFOLD** (the
kit's test of its own pages/routes/assembly → kit-only or a package), **EXAMPLE** (deleted with the
example/feature surface), **APP-INFRA** (the test harness's own contract over app-owned harness files).

## 1. Every app test file

### 1a. `apps/web/tests/api/` (20)

| File (lines) | Asserts | Class | Destination | App inputs | Pins to drop / warn; split |
|---|---|---|---|---|---|
| agent-recordings.test.ts (49) | every recording in `tests/agent-recordings/` replays strictly under its `meta.version` | HARM (an in-flight run breaks when an agent changes without a version bump; app choice: editing its agent) | `checks/api/agent-recordings.test.ts`; body → `suite: agent-recordings.ts` | `kc.agentRecordings` (dir, default `tests/agent-recordings`); agents from `comp` (`agentDirectoryOf(units)`), not `@/api/services/agents/registry` | the one shipped recording belongs to surface `example-agent-research-topic`: with no recordings the suite skips with a reason |
| agent-replay.test.ts (401) | replay contract on `triage-research` | EXAMPLE | stays (surface `example-agent-triage-research`) | – | – |
| agent-research.test.ts (525) | `research-topic` end to end | EXAMPLE | stays (surface `example-agent-research-topic`) | – | – |
| agent-run-workflow.test.ts (379) | the app's Workflow class over `summarize-text` | EXAMPLE | stays (surface `example-agent-summarize-text`) | – | – |
| agent-runs.test.ts (107) | `summarize-text` through `/api/agents` | EXAMPLE | stays | – | – |
| agent-triage-research.test.ts (220) | `triage-research` routes | EXAMPLE | stays | – | – |
| health.test.ts (250) | health/ready, 404 envelope, API prefixes never fall to the SPA (:82), CSRF, CORS, `allowedOrigins`, body limit | **mixed** KIT-SCAFFOLD + HARM | split: `:82` "every prefix `apiPrefixes(units)` names answers an envelope" → `checks/api/api-prefixes.test.ts` (HARM, route conformance family: a unit's prefix served `index.html`); the rest → `pkg: kit-core/tests/api/http-envelope.test.ts` | `comp` (units → `apiPrefixes`) | `:13` app name / `:26` branding shape read the deployment: fine in kit-core over the fixture. **Apps appended cases** (F1) → §4 |
| inventory-public-functions.test.ts (51) | `GET /api/agents/inventory` lists `units/public-functions.json` | KIT-SCAFFOLD (route = kit-agents; freshness of a generated file = `unit-doors --check`) | `ko/api/inventory-public-functions.test.ts`; freshness → `unit-doors.mjs --check` in `kit:verify` (warn) | – | imports `@/units/public-functions.json` |
| lazy-mount.test.ts (27) | example-feature plugin mounted lazily | KIT-SCAFFOLD | `ko/api/lazy-mount.test.ts` | – | names the example-feature plugin |
| mount-middleware-once.test.ts (47) | every middleware runs once per request | OPINION (app choice: a mount in `api/index.ts`; cost: double auth/touch writes) | `checks/api/middleware-once.test.ts` (warn) | `comp` (`testApp().app`) | – |
| rls-coverage.test.ts (178) | every `tenant_id` table has RLS + policy; policy set = schema; platform-read set = composed units'; revoked tables; app role cannot bypass | HARM | `suite: rls-coverage.ts` + `checks/api/rls-coverage.test.ts` | `comp` (`testApp().schema`, units' `platformReadTables`, plugins via units not `@/plugins/server`) ; no app exemption (kit's `RLS_EXCLUDED_TABLES`, `kit-core/src/db/internal/rls.ts:133`) | none; mutation-check on move |
| roles-conformance.test.ts (11) | roles contract over the app's matrix | HARM | `checks/api/roles-conformance.test.ts` | `comp` | – |
| roles-host.ts (45, helper) | the roles suite's host | APP-INFRA | `suite: roles-host.ts` (imports only testkit fixtures already) | – | – |
| route-conformance.test.ts (445) | every route conformance suite over the app (host + seeds) | HARM | host → `suite: routes/app-host.ts`; `checks/api/route-conformance.test.ts` (keeps `// @vitest-fixture-agents`) | `kc.routeWaivers` (today `waive: {}` at :417; `Waivers` from `conformance/waivers.ts`); `@/config`, `@/db/schema`, agents registry → `testApp()` | an app's forced edit (flags) becomes `kc.routeWaivers` |
| schema-invariants.test.ts (110) | auth uniques; `*_at` timestamptz (:58); tenant FKs cascade; every `id` uuid (:105) | **mixed** HARM + OPINION | `suite: schema-invariants.ts` + `checks/api/schema-invariants.test.ts`: uniques + cascade FAIL; timestamptz/uuid FAIL on kit tables (names from composed kit units' schemas), WARN on app tables | `comp` (kit vs app table names) | F5 rows :58, :105 → warn on app tables |
| schema-relations-chat.test.ts (40) | chat relation parts spread into shell relations | KIT-SCAFFOLD (feature-chat surface) | `ko/api/schema-relations-chat.test.ts` (surface paths updated) | – | – |
| schema-relations-knowledge.test.ts (73) | knowledge relation parts | KIT-SCAFFOLD (feature-knowledge) | `ko/api/schema-relations-knowledge.test.ts` | – | – |
| schema-relations.test.ts (129) | cross-package relations typed and read back | KIT-SCAFFOLD | `ko/api/schema-relations.test.ts` | – | – |
| spa-catch-all.test.ts (84) | SPA catch-all under `not_found_handling = "none"` | KIT-SCAFFOLD (worker entry) | `ko/api/spa-catch-all.test.ts` | – | – |
| units-hooks-conformance.test.ts (21) | the kit's dispatchers call unit hooks per contract | KIT-SCAFFOLD (subject is the dispatcher; no app choice fails it except a unit that violates its own type) | `pkg: kit-testkit/tests/api/units-hooks-conformance.test.ts` (over the fixture app, §2) | – | – |

### 1b. `apps/web/tests/driver/` (6)

| File | Asserts | Class | Destination | App inputs | Notes |
|---|---|---|---|---|---|
| driver.test.ts (10) | `describeDatabase` over `openDatabase` | HARM (conditional) | `checks/driver/driver.test.ts` | `comp` (`testApp().schema`), `@/config` → `testApp().kit` | decision 3: fails only when the app runs >1 driver (both tomls' `DATABASE_DRIVER` differ, or `GATE_SUITE_DRIVER`); else the neon pass is skipped with a ⚠ line (test-plan.mjs:224–273) |
| identity.test.ts (8) | identity seam multi-step writes | HARM (conditional) | `checks/driver/identity.test.ts` | as above | – |
| unreachable.test.ts (8) | unreachable DB → 503 | HARM (conditional) | `checks/driver/unreachable.test.ts` | as above | – |
| implementation.ts (52) | the DB handed to the suites (`@/config`, `@/db/registered-schema`) | APP-INFRA | `suite: database-host.ts` reading `testApp()` | – | – |
| KIT.md (17), CLAUDE.md (5) | guidance | – | deleted; text → `packages/kit-testkit/README.md` "Driver conformance" | – | CLAUDE.md is app-owned: an app's edited stub stays (§4) |

### 1c. `apps/web/tests/config/` (48)

| File (lines) | Asserts | Class | Destination | App inputs | Pins / split |
|---|---|---|---|---|---|
| agent-directory.test.ts (80) | the agents unit carries the app's directory; registry scan | KIT-SCAFFOLD | `ko/scaffold/agent-directory.test.ts` | – | – |
| agent-docs-rule-globs.test.ts (79) | `/rf-agent-docs` glob check warns in a copy, fails in kit | KIT-SCAFFOLD (tooling) | `pkg: kit-tools/tests/config/agent-docs-rule-globs.test.ts` | – | – |
| agent-replay-script.test.ts (46) | `agent:replay` imports under Node | KIT-SCAFFOLD (feature-agents surface) | `ko/scaffold/agent-replay-script.test.ts` | – | – |
| app-prompts.test.ts (19) | `src/app-prompts.ts` reaches kit-ai's base unit | KIT-SCAFFOLD | `ko/scaffold/app-prompts.test.ts` | – | – |
| bindings-registry.test.ts (115) | `AppBindings` registered as `KitRegistry['bindings']` (`expectTypeOf`, runs in typecheck) | KIT-SCAFFOLD (proof is typecheck-time) | `ko/scaffold/bindings-registry.test.ts` | – | **F5 :113** reads `../evals/tsconfig.json`: drop in app (evals optional); an app's frozen copy missed F23 (F1) |
| dev-server-files.test.ts (65) | dev server denies `.dev.vars`/`.provision.env`, listens on loopback | HARM (secrets; app choice: `vite.config.ts` `server.fs`/`host`) | `checks/config/dev-server-files.test.ts` | – | – |
| driver-conformance.test.ts (168) | `tests/driver/` skips nothing, no per-driver expectation | APP-INFRA → KIT (the suites become the kit's) | `ko/scaffold/driver-conformance.test.ts` over `packages/kit-testkit/checks/driver/` | – | – |
| driver-results.test.ts (411) | no driver-specific raw-result reads in any source root | HARM (conditional, decision 3) | `scan: driver-results.mjs` + `checks/config/driver-results.test.ts` | – | fails only when >1 driver (as 1b), else warns |
| global-scope.test.ts (57) | the Worker loads with no random/timer/I/O at module scope | HARM | `checks/config/global-scope.test.ts` | – | – |
| guidance-split.test.ts (45) | every `KIT.md` imported by line 1 of the `CLAUDE.md` beside it; cap | KIT-SCAFFOLD (a pin; no app check) | `ko/scaffold/guidance-split.test.ts` (kit strict); in an app: none (the app's CLAUDE.md is free) | – | **F5 :29** (`@KIT.md` on line 1) dropped in apps |
| instance-checks.test.ts (91) | every name-only CASL check on a conditional pair is a listed gate | HARM | `scan: instance-checks.mjs` (kit's `KIT_GATES` inside it) + `checks/config/instance-checks.test.ts` | `kc.instanceCheckGates` (`'<file>: <action> <Subject>'` → reason) | **F5 :38** `apps/web/src/ui/pages/agents/HomeRuns.tsx` entry is scaffold → moves to the kit's list keyed by kit file, checked only where the file exists; **:84** equality becomes "every finding has a gate; every gate whose file exists matches a finding" |
| isolation-contract.test.ts (49) | a mocking api test carries `// @vitest-isolate` | APP-INFRA (app choice: an own test with `vi.mock`) | `checks/config/isolation-contract.test.ts` (fail) | – | – |
| job-payloads.test.ts (41) | every composed job payload carries ids only; allowlist entries still used | HARM | `checks/config/job-payloads.test.ts` (scanner already `kit-tools/dev/job-payloads`) | `kc.jobPayloadAllowlist` (today `APP_ALLOWLIST` :21); units from `comp` not `@/units/server` | **apps appended** (F1) → §4 |
| module-registry.test.ts (59) | a `compatibility_date` ≥ 2026-11-17 sets a registry flag | OPINION | `checks/config/module-registry.test.ts` (warn) | – | **F5 :16** |
| node-apis.test.ts (348) | no `process.env` / Node-only API in Worker or browser code | HARM | `scan: node-apis.mjs` + `checks/config/node-apis.test.ts` | `kc.nodeApiExempt` (file → reason; new slot) | timeout scales with file count (F94) |
| platform-ai-conformance.test.ts (57) | hosted-models suite over Cloudflare + in-memory | HARM\* (decision 4; app choice: only a swapped platform) | `checks/config/platform-ai.test.ts` | `testApp().kit` config | \*see "decide" in the report |
| platform-converter-conformance.test.ts (72) | converter suite | HARM\* | `checks/config/platform-converter.test.ts` | as above | – |
| platform-email-conformance.test.ts (75) | inbound email suite (uses `@/kit`) | HARM\* | `checks/config/platform-email.test.ts` | as above | – |
| platform-jobs-conformance.test.ts (57) | jobs suite | HARM\* | `checks/config/platform-jobs.test.ts` | as above | – |
| platform-limits-conformance.test.ts (56) | limits suite | HARM\* | `checks/config/platform-limits.test.ts` | as above | – |
| platform-mailer-conformance.test.ts (94) | mailer suite + "no EMAIL binding is no mailer (neither shipped toml declares one)" | HARM\* + pin | `checks/config/platform-mailer.test.ts` | as above | the shipped-toml case pins the kit's tomls (F23/F30: provisioned EMAIL) → `ko/` |
| platform-realtime-conformance.test.ts (65) | realtime suite | HARM\* | `checks/config/platform-realtime.test.ts` | as above | – |
| platform-runs-conformance.test.ts (47) | runs suite | HARM\* | `checks/config/platform-runs.test.ts` | as above | – |
| platform-storage-conformance.test.ts (47) | storage suite | HARM\* | `checks/config/platform-storage.test.ts` | as above | – |
| platform-switches-conformance.test.ts (47) | public-site switches suite | HARM\* | `checks/config/platform-switches.test.ts` | as above | – |
| plugin-list-agents.test.ts (24) | `listAgents(ctx)` shape | KIT-SCAFFOLD | `pkg: kit-sdk/tests/config/list-agents.test.ts` | – | – |
| plugin-ui-kit-graph.test.ts (72) | plugin UI kit never reaches the Home page | KIT-SCAFFOLD (#178 was a kit bug; Home is the app's) | `ko/scaffold/plugin-ui-kit-graph.test.ts` | – | – |
| plugins.test.ts (1178) | well-formed plugins: ids, query keys, header items, public mounts/sites, events, sso policy, boundary, workspace-package rule, UI entry, import rule, installed set, closed sets | **mixed** HARM + pins | `scan: plugins.mjs` + `checks/config/plugins.test.ts` | `comp` (plugins from units, not `@/plugins/*` barrels) | `:1100` "closed sets" cites the kit's exact set (kit-makeup is already kit-only) → keep only the app-agnostic half; **apps appended** (F1) → §4 |
| roles-table.test.ts (59) | `docs/roles-table.md` equals the composed matrix; renderer | OPINION (review aid; app choice: roles changed, table not regenerated) | `checks/config/roles-table.test.ts` (warn); renderer cases → `pkg: kit-core/tests/config/roles-table.test.ts` | `comp` | – |
| run-timeline.test.ts (357) | timeline reducer, grouping, column split, the app's forms | KIT-SCAFFOLD | reducer → `pkg: kit-ui/tests/config/run-timeline.test.ts`; forms half → `ko/scaffold/agent-forms.test.ts` | – | **F5 :22** imports `@/ui/pages/agents/forms` (gone with feature-agents) |
| runtime-names.test.ts (101) | jobs queue in both tomls = the one the queue entry consumes; relay `SELF`; config defaults from brand | **mixed** HARM (binding parity) + KIT | queue/relay → `checks/config/runtime-names.test.ts`; brand defaults → `ko/scaffold/` | – | kit default already pinned in `ko/app-config-defaults.test.ts` |
| seed-accounts.test.ts (44) | `seedAccounts` splits the list; seed entry hands the brand's accounts | KIT-SCAFFOLD + pin | lib cases → `pkg: kit-tools/tests/config/seed-accounts.test.ts`; entry → `ko/scaffold/seed-entry.test.ts` | – | **F5 :36** source text of `scripts/seed.ts` |
| setup.ts (22) | per-file setup of the config projects | APP-INFRA | stays (or `packages/kit-testkit/src/setup/config-setup.ts`, S1 decides) | – | – |
| shared-imports.test.ts (943) | `packages/shared` and kit-contracts import only the allowed set; composer files | OPINION in app (decision 3); kit-contracts half strict | `scan: shared-imports.mjs` + `checks/config/shared-imports.test.ts` (warn); kit-contracts half → `ko/` | `kc.sharedImports` (package → reason) | – |
| test-tiers.test.ts (43) | tsconfig includes / Biome skips agree with installed packages | APP-INFRA (app choice: a plugin package added by hand) | `checks/config/test-tiers.test.ts` (fail) | – | gains the `always` tier (§3) |
| testkit-alias.test.ts (141) | `@testkit` in tsconfig + vitest, never vite | APP-INFRA (app choice: alias in `vite.config.ts` ships the harness) | `checks/config/testkit-alias.test.ts` (fail) | – | – |
| theme-names.test.ts (137) | exactly two themes `*-light`/`*-dark` (:69); files that name a theme; no stray name in src or kit (:115) | OPINION | `checks/config/theme-agreement.test.ts`: "the toggle, theme-tokens.css, theme.css, index.html, theme-init.js name the same set" (fail = real limit: an unstyled theme); count and name shape warn | – | **F5 :69, :115** → `ko/kit-look-pins.test.ts`. Blocked by a missing seam: `THEMES` is `packages/kit-ui/src/components/shell/ThemeToggle.tsx:9` |
| tool-egress.test.ts (55) | every composed tool answers `egress` | HARM | `checks/config/tool-egress.test.ts` (scanner `kit-tools/dev/tool-egress`) | `comp` | – |
| tool-governance.test.ts (33) | trifecta / autonomy over composed tool sets | HARM | `checks/config/tool-governance.test.ts` | `comp` | – |
| ui-bundle.test.ts (46) | shared components import no markdown renderer; protobuf never in the browser | **mixed** OPINION (chunks, already warns) + limit (protobuf fails, §13.6) | `checks/config/ui-bundle.test.ts` | – | strict form already `ko/ui-bundle-discipline.test.ts` |
| ui-shell-csp.test.ts (23) | `index.html` has no inline or external script | HARM (CSP posture once `publicSites` exist; app choice: editing `index.html`) | `checks/config/ui-shell-csp.test.ts` | – | – |
| ui-shell-identity.test.ts (17) | `<title>`/description the build fills | KIT-SCAFFOLD | `ko/scaffold/ui-shell-identity.test.ts` | – | – |
| ui-single-copy.test.ts (143) | one copy of each shared UI library | OPINION | `checks/config/ui-single-copy.test.ts` (warn) | – | – |
| ui-sources.test.ts (270) | every unit UI folder scanned by Tailwind and watched by Vite | OPINION (unstyled page) | `checks/config/ui-sources.test.ts` (warn) | `comp` | – |
| units-import-order.test.ts (49) | undefined unit fails the join with `UnitListError` | KIT-SCAFFOLD | `ko/scaffold/units-import-order.test.ts` (kit-core already has its own) | – | – |
| units.test.ts (286) | boundary check (plugins/kit fail, app domains warn), crons declared in both tomls, sub-hourly warns (:144), per-tenant crons, public functions | **mixed** HARM + OPINION | `scan:` reuse `kit-tools/plugins/internal/units.mjs` via a public `checks/units` + `checks/config/units.test.ts` | `comp` | decision 3: domain↔domain = warn; crons-not-declared = HARM (binding parity: the cron never fires) |
| unscoped-allowlist.test.ts (271) | no tenant-table query in a function that never names a tenant, beyond the allow-list | HARM | `scan: unscoped.mjs` (with `CORE_UNSCOPED_ALLOWLIST` :49) + `checks/config/unscoped-allowlist.test.ts` | `kc.unscopedAllowlist` (an app had no slot; plugins keep `unscopedAllowlist`, `kit-sdk/src/plugin-types.ts:320`); tables from `comp` schema | mutation-check on move |
| wrangler-parity.test.ts (379) | toml ⇄ staging parity: bindings, DO, crons, vars keys, assets, driver/email blocks, plugins | HARM (binding parity) + naming pins | `scan: wrangler-parity.mjs` + `checks/config/wrangler-parity.test.ts` | `kc.wranglerParity` (key → reason) | **F5 :217** DLQ `${jobs}-dlq`/`-dlq-staging`, **:285** staging `name`, **:296** `-staging` suffix → warn |

### 1d. `apps/web/tests/ui/` (61: 55 tests, 4 helpers, setup, a `.d.ts`)

All page tests are the kit's tests of its own scaffold pages (decision 5) → `ko/ui/scaffold/<same name>`
(project `kit-only-ui`, already exists: `vitest.config.ts` uiProject `kit-only-ui`). Feature surfaces
(`.rocketflare.json` surfaces `feature-chat|agents|knowledge`) drop the moved paths.

| File | Class | Destination | Notes (F1 forced edits / F5 pins) |
|---|---|---|---|
| admin-access-requests, admin-tenant-list, ai-config-form, ai-settings, api-keys, auth-frame, avatar-upload, cli-confirm, document-view, documents-page, domain-access, domain-flows, groups, invite-accept, knowledge-browse, knowledge-entity-page, magic-link-confirm, mcp-settings, no-tenant-pages, oauth-consent, people, plugin-header, plugin-settings-tabs, profile-connected-apps, profile-sign-in-methods, prompts-settings, roles-added-role, search-page, select-tenant, usage-settings, agent-models-settings (31) | KIT-SCAFFOLD | `ko/ui/scaffold/` | document-view: **apps appended** (§4) |
| agents-page, home-runs, run-page, run-agent-modal, run-agent-modal-callers (feature-agents); chat-page, home-chat (feature-chat); home-documents, knowledge-review (feature-knowledge) (9) | KIT-SCAFFOLD | `ko/ui/scaffold/` | knowledge-review: SideNav/drawer pin (an app forced edit) |
| brand-assembly, brand-pins, branding, login, dev-accounts, members-access, plugin-route-tiers (7) | KIT-SCAFFOLD (look/brand/roles pins) | `ko/ui/scaffold/` | branding/brand-pins: an app; members-access: an app; plugin-route-tiers: two apps (own Home) |
| router-instance (21), ui-entry-load-order (40) | KIT-SCAFFOLD | `ko/ui/scaffold/` | – |
| contrast.test.ts (184) | OPINION (already warns in a copy) | `checks/config/contrast.test.ts` (warn); kit strict already `ko/kit-look-pins.test.ts` | – |
| kit-tokens.test.ts (168) | OPINION + limit: a token the kit reads with no declaration fails (§13.6 "real limit"); drift warns | `checks/config/kit-tokens.test.ts` | – |
| agent-form-summarize-text, agent-output-summarize-text, agent-output-research-topic, example-sales-chat-card (4) | EXAMPLE | stay (their surfaces) | – |
| helpers/renderWithProviders.tsx (145) | APP-INFRA (handed to the test kit by `tests/test-app.ts:51`) | stays | – |
| helpers/assembly-fixtures.tsx (72) | KIT-SCAFFOLD (used only by `ko/ui/assembly-units.test.tsx`) | `ko/ui/helpers/` | – |
| helpers/home-summary.ts (92) | KIT-SCAFFOLD (home-chat, home-documents, `ko/ui/home.test.tsx`) | `ko/ui/helpers/` | – |
| helpers/mcp.ts (21) | KIT-SCAFFOLD | `ko/ui/helpers/` | – |
| setup.ts (37), jest-dom-vitest.d.ts (16) | APP-INFRA | stay | – |

### 1e. Examples and CLI (11)

| File | Class | Destination |
|---|---|---|
| example-hr/{api/example-hr, api/policies, config/ui-entry, ui/leave-nav, ui/leave-query-keys} (5) | EXAMPLE | stay (surface `example-hr`) |
| example-sales/{api/example-sales, api/prompt-visibility, config/chat-cards, ui/lead-query-keys, ui/leads-nav} (5) | EXAMPLE | stay (surface `example-sales`) |
| apps/cli/tests/example-commands.test.ts (1) | EXAMPLE | stays (surface `example-cli-commands`) |

### 1f. Counts (146 files under the listed folders; helpers, setups and the two guidance files included)

| Class | api | driver | config | ui | examples+cli | Total |
|---|---|---|---|---|---|---|
| HARM (fail; incl. the 10 platform-\* HARM\* and 3 conditional driver) | 5 | 3 | 24 | 0 | 0 | **32** |
| OPINION (warn) | 1 | 0 | 7 | 2 | 0 | **10** |
| KIT-SCAFFOLD (kit-only or a package) | 8 | 0 | 12 | 52 | 0 | **72** |
| EXAMPLE | 5 | 0 | 0 | 4 | 11 | **20** |
| APP-INFRA | 1 | 1 | 5 | 3 | 0 | **10** |
| guidance (deleted) | 0 | 2 | 0 | 0 | 0 | **2** |

Mixed files, split as in their rows: health (scaffold + one HARM case), schema-invariants,
instance-checks, plugins, runtime-names, units, wrangler-parity, platform-mailer, theme-names,
ui-bundle, kit-tokens (HARM/OPINION + kit-only pins); seed-accounts, run-timeline (package half +
kit-only half). Always-tier files after the move: api 7, config 36, driver 3.

After 1.6 an app's own `apps/web/tests/` holds: harness files (test-app, shared-setup,
api-fixtures-setup, config/ui setup, renderWithProviders, d.ts), the examples' tests, and its own
tests. Every always-tier check runs from `packages/kit-testkit/checks/`.

## 2. Package tests over a kit-owned fixture app

### 2a. What reads the checkout today (counts of `packages/<id>/tests/**/*.test.ts(x)`)

| Package | Files | `@/` | `@rocketflare/shared` | drive app (`request`) | `renderWithProviders` | `@vitest-fixture-agents` | repo paths | app roles | any | Effort |
|---|---|---|---|---|---|---|---|---|---|---|
| kit-contracts | 6 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | ~0 | S (has `type-tests/kit-fixture/`) |
| kit-core | 147 | 112 | 25 | 81 | 0 | 7 | 2 | 10 | 127 | L |
| kit-ai | 94 | 56 | 19 | 45 | 0 | 5 | 3 | 4 | 69 | L |
| kit-agents | 58 | 50 | 20 | 31 | 0 | 40 | 1 | 1 | 52 | L (agent registry barrels) |
| kit-mcp | 10 | 9 | 1 | 5 | 0 | 0 | 0 | 0 | 9 | S–M |
| kit-platform-cloudflare | 16 | 13 | 3 | 3 | 0 | 0 | 7 | 0 | 14 | M (7 read `apps/web/src/api/routes/*`: e.g. `tests/config/platform-rate-limits.test.ts:377-385` → kit-only) |
| kit-ui | 70 | 5 | 6 | 0 | 28 | 0 | 1 | 1 | 41 | M (kit-owned `KitUi` + render) |
| kit-sdk | 34 | 25 | 3 | 12 | 1 | 5 | 2 | 0 | 28 | M |
| kit-cli | 17 | 0 | 8 | 0 | 0 | 0 | 1 | 0 | 7 | S (fixture contracts) |
| kit-tools | 108 | 8 | 8 | 1 | 0 | 0 | 76 | 0 | 70 | M–L (most repo readers already read fixture trees or are kit-only facts: split, don't port) |
| kit-testkit | 21 | 4 | 0 | 1 | 0 | 1 | 5 | 3 | 8 | M (hosts the fixture) |
| kit-evals | 7 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | S |
| plugin-example-feature | 6 | 0 | 0 | 2 | ~4 | 0 | 0 | 0 | 4 | S |

Most imported app modules: `@/db/schema` (198 lines), `@/config` (166), `@/kit` (103),
`@/api/services/agents/registry` (50), `@/plugins/server` (20), `@/plugins/api` (14),
`@/api/index` (13). Odd one: `kit-agents/tests/api/agent-run-routes.test.ts:41` imports
`@/ui/pages/agents/forms`. No package test calls `composedUnits()` itself; they reach it through
the conformance suites (`kit-testkit/src/conformance/index.ts:119,159-161`, `database.ts:510`).
Roles: `kit-testkit/src/setup/kit-roles.ts:32-37` swaps kit-core's unit to `kitDefaultMatrix()` for
any file matching `packages/(kit|plugin)-*/tests/` (`file-roles.ts:56-57`), opt-out `withAppRoleMatrix`.

### 2b. Existing "fixture apps"

There is no runtime fixture app. `fixtures/app`, `fixture-app`, `fixtureApp` match nothing.

- `packages/kit-core/tests/api/roles-fixture-app.test.ts:38-48`: a TEST that rebuilds `createApp`
  from the checkout's units with core's matrix replaced (same pattern: `kit-core/tests/config/role-matrix.test.ts:77-84`,
  `kit-ai/tests/api/roles-chat-only-member.test.ts:44,58`, `kit-ai/tests/api/knowledge-context.test.ts:436`).
- `packages/kit-contracts/type-tests/kit-fixture/{fixture,registry,units,roles,contracts}.ts`: a
  type-level registry (`tsconfig.kit-fixture.json`), no runtime.
- `packages/kit-testkit/src/fixtures/fixture-agents.ts`: agents pushed into the real barrels by
  `apps/web/tests/api-fixtures-setup.ts:24-31`.
- How the app reaches the kit today: `apps/web/tests/test-app.ts:13-53` → `provideTestApp` (first
  registration wins, `kit-testkit/src/fixtures/test-app.ts:112`); readers `fixtures/request.ts:23,48`,
  `platform.ts:18-41`, `server-plugins.ts:33`, `entry-points.ts:41`, `composition.ts:35`.

### 2c. Proposal: `packages/kit-testkit/src/fixtures/kit-app/`

| File | Holds |
|---|---|
| `units.ts` | every kit unit in kit order: `createKitCoreUnit(kitRoles + one added role from type-tests/kit-fixture/roles.ts)`, `createKitAiUnit(FIXTURE_PROMPTS)`, chat, knowledge, `createKitAgentsUnit(fixtureAgentDirectory)`, mcp, the fixture agents as a plugin unit; `checkedUnits(…)` |
| `contracts.ts` | the shared half (kit contracts + `fixtureShared`) standing in for `@rocketflare/shared/{contracts,units,plugins,ai/agents}` |
| `config.ts` | `buildConfig([coreConfig({ fixed brand }), aiConfig, agentsConfig, mcpConfig])` |
| `schema.ts` + `packages/kit-testkit/migrations/` | kit tables only; its own drizzle migration set, generated by a kit-only script; own database `<test db>_kit` |
| `kit.ts` | the `CoreHost & EnvHost` over `cloudflarePlatform`/binding fakes |
| `ui.ts` | a complete `KitUi` (kit nav, two themes) and a kit-owned `renderWithProviders` |
| `provide.ts` | `provideTestApp(…)` with the same `TestApp` shape, `createApp(units)` from kit-core |

Vitest: separate projects `pkg-api`, `pkg-api-isolated`, `pkg-api-fixtures`, `pkg-config(-isolated)`,
`pkg-ui(-isolated)` whose setup is `kit-app/provide` instead of `tests/test-app.ts`, include only
`packages/*/tests/**`, no `@` alias, `packageBoundaryPlugin` refusing `@/`. `testDirs`
(`kit-testkit/src/setup/isolation.ts:94`) stops listing package dirs for the app projects.
`kit-roles.ts` retires (the fixture carries `kitRoles`). Pitfalls: (1) `provideTestApp`'s first
registration wins, so app and fixture never share a worker; (2) module-scope barrels
(`agentKeySchema` over `AGENT_KEYS`, `AGENTS`, prompt registry, job table) are derived from
`@rocketflare/shared/plugins` and `@/plugins/server` at import: the fixture must provide its own
barrels or the registries must stop reading barrels at load (the largest piece of work);
(3) `runTestMigrations` is cwd-relative (`fixtures/db.ts:193,223`) and the history check
(`db.ts:144`) would drop the app's database: the fixture needs its own database name;
(4) `@/config` (166 lines) → `kit-app/config`. Tests that assert the checkout's files
(kit-platform-cloudflare's route readers, `kit-agents/tests/api/agent-run-domains.test.ts:236`
reading `apps/web/migrations/`) move to `ko/`.

Effort total: L (≈ 600 files touched, mostly import swaps `@/X` → `@rocketflare/kit-testkit/fixtures/kit-app/X`,
codemoddable; the barrel rework and migrations are the hand work).

## 3. The always tier

| Piece | Change |
|---|---|
| `packages/kit-tools/src/gate/test-tiers.mjs` | `TestTiers` gains `always: { kind: string, dir: string }[]`: `packages/kit-testkit/checks/<kind>` for `api`, `config`, `driver`, in the kit AND every app (never empty; never subject to `TEST_KIT_PACKAGES`). New `ALWAYS_PACKAGE = 'kit-testkit'`, `alwaysDirs(root, kind)`. `tiersLine` gains a second line (below). `kitChecksEdited`: kit:verify edits under `packages/kit-testkit/checks/` or `src/conformance/` or `kit-tools/src/checks/` (decision 10: ⚠ every run, never a failure) |
| `packages/kit-testkit/src/setup/isolation.ts` | `testDirs(webRoot, kind)` appends `alwaysDirs` after the app's own (so the isolation contract walks them); `kind` widens to `'driver'` |
| `apps/web/vitest.config.ts` | `driver` project include → `testDirs(…, 'driver')` (today the literal `tests/driver/**`, :291); api/config projects pick up `checks/{api,config}` through `testDirs` unchanged; new `kit-only-api` project (DB, same setup as `api`) on `tests/kit-only/api/**`, `kit-only` excludes it |
| `packages/kit-tools/src/gate/internal/test-plan.mjs` | `SUITES['kit-only']` adds `kit-only-api` (DB project list `DATABASE_PROJECTS` :322 too); the driver selection reads `checks/driver` files |
| written forms | `typecheckIncludes` always adds `../../packages/kit-testkit/checks/**/*` to `apps/web/tsconfig.json`; `test-tiers.test.ts` (moved) holds it |
| Reading the app | the check files import nothing of the app: `testApp()` (kit, schema, app, units), `composedUnits()`, and `kitChecks()` — a new `fixtures/kit-checks.ts` reading `TestApp.checks` |
| Loading `kit-checks.ts` | `tests/test-app.ts` gains `checks: async () => (await import('@/kit-checks')).default` (optional in `TestApp`: an app whose test-app.ts predates 1.6 and was edited gets `{}` plus a ⚠ "no kit-checks loader"); the file missing → `{}`. Keys: `unscopedAllowlist`, `jobPayloadAllowlist`, `instanceCheckGates`, `nodeApiExempt`, `routeWaivers`, `sharedImports`, `wranglerParity`, `agentRecordings`. A key with an entry that excuses nothing fails (as `staleAllowlistEntries` does today) |
| Severity | one helper `checkSeverity(kind)` in `packages/kit-tools/src/repository/kit-repository.mjs` beside a single `isKitRepository(root)` (Step 1b): `harm`/`limit` → `expect` fails; `opinion` → in an app a `⚠ [kit-check] <id>: …` line on stderr (the `units.test.ts:42` pattern), in the kit a failure. Divergent copy greps these lines (§5) |
| Timeouts | whole-tree scans take `scanBudget(fileCount)` (F94) |

`pnpm gate --list` (and the line `pnpm test` prints):

```
package tests: not collected — the 13 kit packages' tests ran in the kit's release; TEST_KIT_PACKAGES=<id>[,<id>…]|all runs a package's
kit checks: always (packages/kit-testkit/checks: api 7, config 36, driver 3); app inputs apps/web/src/kit-checks.ts (unscopedAllowlist 2, routeWaivers 1)
⚠ kit checks: packages/kit-tools/src/checks/node-apis.mjs edited by the app (kit:verify) — its verdict is the app's
```

`--json` adds `kitChecks: { dirs, files, inputs: { key: count }, edited: [] }`. In the kit repository
the line reads `kit checks: always (…), over the kit's app`.

## 4. Upgrade handling (today's upgrader, 1.5.0)

Confirmed in `packages/kit-tools/src/upgrade/upgrade-plan.mjs:999-1012`: a scaffold file the target
no longer ships is deleted when `untouched` (lock hash) AND `isKits` (equals the base release's file
rendered in the app's names, :943); otherwise it is kept, `plan.scaffold.keptRemovedByKit`, item
`scaffold-kept-removed-by-kit` with the kit's diff (:1604-1621). App-owned paths and guidance are
never deleted. So every moved test leaves an untouched app and stays in an edited one. No change
needed to make that happen.

Needed: a `why` on the item, as `skillAdditionsFor` gives one (`guidance-split.mjs:61`, used at
`upgrade-plan.mjs:1055`): `packages/kit-tools/src/upgrade/moved-tests.mjs`, one row per moved file
→ `{ to: 'kit check <id>' | 'kit-only', inputs?: 'kc.<key>' }`, so the item reads "now kit check
`unscoped-allowlist`: move your entries to `kit-checks.ts` `unscopedAllowlist`, then delete this file".
Plus the porting note fragment `docs/upgrades/unreleased/testing-scope.md`.

A kept copy keeps running (it is still under `tests/`), beside the always-tier check: double
coverage, and its frozen kit half can go stale or fail later. Files whose kept copy holds the
app's OWN cases (F1), and where those cases must go:

| File | Kept because | The app's cases go to | Orphan risk |
|---|---|---|---|
| `tests/api/health.test.ts` | apps appended route cases | `tests/api/<app>-health.test.ts` (their own file) | the kit half (CSRF/CORS) frozen; harmless but stale |
| `tests/ui/document-view.test.tsx` | apps appended viewer cases | `tests/ui/<own>.test.tsx` | kit page cases now kit-only; frozen copy fails when the kit changes the page AND the app takes the page (scaffold replaced) |
| `tests/config/plugins.test.ts` | apps appended plugin cases | `tests/config/<own>-plugins.test.ts` | duplicates `checks/config/plugins`; plugin barrels reads `@/plugins/*` still valid |
| `tests/config/job-payloads.test.ts` | `APP_ALLOWLIST` entries | `kc.jobPayloadAllowlist` | none once moved; until then two runs, one without the entries fails → **the always-tier check fails on the app's own exemptions until moved** (the upgrade must not finish green otherwise: list it first, decision 10) |
| `tests/config/unscoped-allowlist.test.ts` (an app), `tests/api/route-conformance.test.ts` (an app) | exemptions added in the kit file | `kc.unscopedAllowlist`, `kc.routeWaivers` | same as job-payloads: the always-tier check fails until moved |
| knowledge-review, plugin-route-tiers, agent-runs (two apps), branding, brand-pins, route-conformance (an app), members-access (an app), bindings-registry (an app) | forced edits to pass | nothing: delete the kept copy | none (the pins are kit-only now) |

Edited app-owned harness (`tests/test-app.ts`) → `scaffold-changed-by-app` diff: add the `checks`
loader line by hand (the report says so).

## 5. Initial `kit:divergent` recipe (`scripts/lib/divergent-recipe.mjs`)

Build order: reuse kit.yml `renamed` (:142-209: rename, install, plugin-api-doc, lint:fix, `rename --lock`, commit), `examples-removed` (:211-261: `examples remove --all --apply`, throwaway `.dev.vars`, `db:generate`), `exit` (:263-346: inline `edit()` helper :313-319, ports, own folder, `replanted`, kit-core edit + added file). Run in a `git worktree` as `scripts/lib/ci-local.mjs` `runJob` (:484-599) does. Then the whole `pnpm gate` with `TEST_KIT_PACKAGES=all`, exit 0 required, and every warn-classified check must print its `⚠ [kit-check]` line.

| Divergence | Field source | Exercises | Copy edit | Generate after |
|---|---|---|---|---|
| hyphenated slug, CLI bin ≠ slug | F19, F3, F5 (kit-cli helpers) | names tests, compose userinfo, kit-cli | `rename.mjs my-divergent-app`; `apps/cli/package.json` `bin` | install, `rename --lock` |
| single tenancy | F39, F40, P5 | route-conformance, roles suites | `TENANCY_MODE = "single"` in both tomls, `.env.test`, `.dev.vars.example` | – |
| own roles: `like:'member'`, a confined role, `unitGrantsAs: null` | F89, F91, F96, F97, N5, P4 | roles-conformance, kit-core roles-surfaces, dev accounts, seed | `APP_ROLES` `packages/shared/src/units.ts:58` (`confinedTo`); `withCells` on `roles` `apps/web/src/kit.ts:41` | – |
| early-access cohort | F51, U3 | 8 package tests (ai-routes-guards, knowledge-*, feature-gate-no-tenant, agent-feature-gate, roles-chat-only-member, roles-fixture-app, home) | `buildKitContracts(…, { aheadOfRollout: ['beta'] })` `packages/shared/src/units.ts:67` | – |
| own environment-gated flags | F33, F37, F40 | route tests of gated flags | a domain's `FEATURE_FLAGS`; `FEATURES_ENABLED` in both tomls + `.env.test` | – |
| third theme, own names, own fonts | F5 (theme-names :69,:115), F20, F41, U2 | theme agreement (must pass), count/name (must warn), contrast, design docs | `ui/theme.css:72,138`, `ui/index.html`, `ui/public/assets/theme-init.js`, `src/shared/theme-tokens.css`, `@font-face` + `--font-heading` | **needs a seam**: `THEMES` is kit-ui `ThemeToggle.tsx:9` (today a kit-ui edit) |
| own nav, Home moved, no drawer | F38, F53, F5 (SideNav/drawer pins) | knowledge-review / plugin-route-tiers (now kit-only), kit-ui sidenav | `apps/web/src/ui/nav.ts` (drop `KIT_NAV.home`/`search`), `ui/App.tsx:192`, `ui/pages/Home.tsx` | drawer has no app knob (seam) |
| own brand mark, NavBrand, `loginPanelArt:'none'` | F24, F29, F53 | brand pins (kit-only), Login | `apps/web/src/ui/brand/{index.ts,BrandMark.tsx}`; `APP_NAME`/`APP_TAGLINE`/`LOGIN_PANEL_ART` vars | – |
| sub-hourly domain cron + agents `sweepCron`, kit cron dropped | F28, F70, U4 | units (warn), wrangler parity, kit-core job-actor-pins | domain `scheduledTasks`; `createKitAgentsUnit(…, { sweepCron })` in `src/kit.ts`; both tomls `[triggers] crons` (`wrangler.toml:173`) | – |
| own response headers, `NO_INDEX` | U4 | kit-core no-index | tomls `[vars]` | – |
| examples and features removed (incl. chat, knowledge) | F5 (instance-checks :38/:84, run-timeline :22, bindings-registry :113, seed-accounts :36) | instance-checks gate list, feature surfaces | `pnpm examples remove --all --apply` | `pnpm db:generate --name remove-examples` |
| own domain + own table: text id, naive `timestamp` `*_at`, FK to `files` | F5 (schema-invariants :58,:105), F31, F54 | schema-invariants (must warn), rls-coverage (must fail if no `tenantIsolation()`: keep it) | `apps/web/src/<id>/`, `packages/shared/src/<id>/`; lines in `src/app.ts`, `app-ui.ts`, `app-schema.ts`, `packages/shared/src/app.ts`, `apps/cli/src/app.ts` | `pnpm db:generate --name divergent` |
| an exemption in every `kit-checks.ts` key | an app (unscoped slot), an app (waiver) | the `kc.*` readers and their stale-entry rule | `apps/web/src/kit-checks.ts` + one matching source line each | – |
| edited kit packages (kit-core + kit-tools file) | F2, F41, F45 | `kit:verify`, ⚠ edited-harm line, `TEST_KIT_PACKAGES=all` | as `exit` | – |
| provisioned Hyperdrive + EMAIL blocks | F23, F30 | wrangler parity, platform-mailer (shipped-toml case now kit-only), bindings registry | uncomment `[[hyperdrive]]` (`wrangler.toml:151`), `[[send_email]]` (:159) in both; `EMAIL_SENDER="cloudflare"` | `pnpm --filter <web> types` |
| staging names off-convention (DLQ, `-staging`) | F5 (wrangler-parity :217,:285,:296) | must warn | both tomls | – |
| moved test DB port `${TEST_DB_PORT:-5743}` | F52, F60 | checkout facts | `apps/web/docker-compose.test.yml`, `.env.test:13,16` | – |
| own CLAUDE.md, no `@KIT.md` on line 1 | F5 (guidance-split :29) | none may fail | root `CLAUDE.md` | – |
| larger tree (≈4.5k files) | F43, F50, F94 | scan budgets, start-up budget (must warn) | generated domain files | – |
| replanted record + own code folder | `exit` job | checkout manifest | `.rocketflare.json` `replanted`, `apps/web/src/<slug>/lib/own.ts` | `biome format --write .rocketflare.json` |
| agent with own form, `startedBy:'unit'` | F25, F56 | kit-agents schema-form tests | domain agent meta | – |

Lives in `scripts/divergent.mjs` + the recipe; `kit:release` refuses on failure; `pnpm ci:local --divergent`.
Each later field failure over a legitimate choice adds a row in its fix's commit.

## 6. Sub-slices

| # | Slice | Touches (exclusive) | Gate-green alone because | Order |
|---|---|---|---|---|
| S1 | **Mechanism**: `always` tier, `testDirs` + driver project + `kit-only-api` project, `TestApp.checks` + `kitChecks()`, `defineKitChecks` type (`kit-contracts/checks`), `isKitRepository` + `checkSeverity`, `tsconfig` written forms; move `tests/driver/*` and the 10 `platform-*-conformance` (no app inputs) as the proof; `driver-conformance` → kit-only; empty `apps/web/src/kit-checks.ts` | `test-tiers.mjs`, `isolation.ts`, `vitest.config.ts`, `test-plan.mjs`, `tests/test-app.ts`, `fixtures/test-app.ts`, `tests/driver/**`, `tests/config/platform-*`, rename's written form | the moved suites run from the new dir in kit and in the `renamed` copy | first |
| S2 | **Config checks**: every HARM/OPINION/APP-INFRA row of 1c (scanners to `kit-tools/src/checks/`, callers to `checks/config/`), pins split to kit-only, `kc.*` readers | `tests/config/{node-apis,unscoped-allowlist,instance-checks,global-scope,job-payloads,tool-*,driver-results,dev-server-files,testkit-alias,isolation-contract,test-tiers,wrangler-parity,runtime-names,units,plugins,shared-imports,module-registry,roles-table,theme-names,ui-*}`, `ui/{contrast,kit-tokens}`, `kit-tools/src/checks/**`, `checks/config/**` | each move deletes the app file and adds the check in one commit; mutation table for unscoped + instance | after S1; parallel with S3 |
| S3 | **API checks + API scaffold**: rls-coverage, route-conformance host, roles host, schema-invariants split, agent-recordings, api-prefixes, middleware-once → `checks/api` / `suite:`; the KIT-SCAFFOLD api rows → `ko/api/`; health http cases → kit-core | `tests/api/**` (non-example), `kit-testkit/src/conformance/{rls-coverage,schema-invariants,roles-host,database-host,agent-recordings,routes/app-host}.ts`, `checks/api/**` | DB suites already pass over the kit's app | after S1; parallel with S2 |
| S4 | **UI/config scaffold out + upgrade**: 1c/1d KIT-SCAFFOLD rows → `ko/`, package halves (kit-ui run-timeline, kit-tools seed/agent-docs globs, kit-sdk list-agents, kit-core roles-table renderer), `.rocketflare.json` surface paths, `moved-tests.mjs` `why`, porting note, CONCEPTS §13.6 + testing.md rewrite, guard rule "no kit check in `apps/*/tests`" | `tests/ui/**` (non-example), the remaining `tests/config/*`, `.rocketflare.json`, `upgrade-plan.mjs`, docs | moves only; kit-only projects already exist (S1 adds `kit-only-api`) | after S2+S3 (shares nothing with them but the docs; runs after so the docs describe the whole) |
| S5 | **Package-test fixture app** (§2c) and **`kit:divergent`** (§5) | `kit-testkit/src/fixtures/kit-app/**`, `kit-testkit/migrations/`, `pkg-*` projects, ~600 package tests (codemod), `scripts/divergent.mjs`, `scripts/lib/divergent-recipe.mjs`, `kit:release` | divergent proves S1–S4; fixture app changes no app file | fixture app may start after S1 (only vitest.config.ts overlaps S1); divergent last |

At most two at once: S1 → (S2 ∥ S3) → (S4 ∥ S5-fixture) → S5-divergent → `ci:local` → nine apps' upgrade plans.

**S1 as built.** `test-tiers.mjs` gives `always` (`api`, `config`, `driver` under
`packages/kit-testkit/checks/`, plus `checks/platform` in `config` when `platformOf(root)` names a
factory other than `cloudflarePlatform`), `alwaysEdited`, `alwaysDirs`, `alwaysLines`,
`kitChecksSummary`, `kitChecksInputs` (Node loads `kit-checks.ts` itself; `defineKitChecks` imports
nothing) and `driverSeam` (drivers = each toml's `DATABASE_DRIVER` ∪ the suite driver; two →
`fail`, one → `checkSeverity('kit-choice')`); `test-plan.mjs` takes `seam` and, on `warn`, skips the
second driver pass with a `⚠ [kit-check] driver-seam` note. `testDirs` takes `'driver'` and appends
the always dirs; the web tsconfig includes `../../packages/kit-testkit/checks/**/*` (written form,
kit and app). `TestApp` gains optional `checks` and `platform`; `fixtures/kit-checks` gives
`kitChecks()`, `kitCheckInput(key)`, `kitChecksProblems`, `unusedEntries`. kit-contracts' `checks`
holds `KIT_CHECK_KEYS` (empty), `KitChecks`, `defineKitChecks`. Moved: `tests/driver/*` →
`checks/driver/*` over `src/conformance/database-host.ts`; the platform runners and
`driver-conformance` → `tests/kit-only/`; `checks/platform/platform.test.ts` runs
`describeAppPlatform` (`src/conformance/platform-app.ts`). Not added: `kit-only-api` (S1 moved no
database-backed kit-only test; S3 adds it with its first file, the project only when
`tests/kit-only/api/` exists, and `SUITES['kit-only']`/`DATABASE_PROJECTS` in the same commit).

**S2 as built.** Every 1c config row the table classes HARM, OPINION or mixed is in
`packages/kit-testkit/checks/config/` (23 files; `theme-names` is `theme-agreement`), the app's
copies deleted. Scanners are `.ts` (Node 26 strips types; `dev/job-payloads.ts` was the precedent):
kit-tools `src/checks/{node-apis,driver-results,unscoped,instance-checks,shared-imports}.ts`, their
fixture rules in kit-tools' `tests/config/` (plus `single-copy.test.ts`). The test kit's
`fixtures/kit-checks` adds `kitChoice(id, problems, fix?)` (kit: the problems; app: `⚠` lines and
none) and `exemptionHint(key, what)`; `fixtures/tool-app` builds the egress app from the units.
Keys: `unscopedAllowlist`, `jobPayloadAllowlist`, `instanceCheckGates`, `nodeApiExempt`,
`sharedImports`, `wranglerParity`. A stale app entry fails; a stale entry of a list the kit owns
(`KIT_GATES`, the core allow-list, a plugin's) warns in an app. `KIT_GATES` applies a gate only
where its file exists. `units`: a domain↔domain finding is opinion, every other kind harm.
Split to kit-only: plugin fixture rules and closed sets (`plugin-rules`), the shared-imports
fixture rules (`shared-imports-rules`), the egress script, brand config defaults, agent forms
(from `run-timeline`), the seed entry, the `@KIT.md` line 1 (into `guidance-stubs`); the roles-table
renderer case to kit-core. Dropped kit-exact floors (node-apis' file count, isolation's api count)
and `bindings-registry`'s read of `apps/evals` where it is absent. Not done here: `ui/{contrast,kit-tokens}` (S4,
with the UI tests).

**S3 as built.** `checks/api/` holds seven checks: `rls-coverage`, `roles-conformance`,
`route-conformance` (`// @vitest-fixture-agents`, host `src/conformance/routes/app-host.ts`),
`schema-invariants`, `agent-recordings`, `api-prefixes` (the `:82` case of `health.test.ts`) and
`middleware-once` (`// @vitest-isolate`, so the app is built over its own units). Bodies in
`src/conformance/{rls-coverage,schema-invariants,agent-recordings,roles-host}.ts`; plain suites,
not `conformance()`-marked (no package caller depends on them; marking needs a declared
contract). Keys: `routeWaivers` (its own entry type, `KitCheckWaiver`; `kitChecksProblems` takes
an entry object carrying `reason`) and `agentRecordings` (folders → why; a missing folder fails).
Kit choices go through S2's `kitChoice` (its own `severity.ts` dropped at the merge). Kit tables for `schema-invariants` are the
kit packages' schema slices (core, ai, agents, mcp); a plugin's or domain's table warns. The
waiver errors name `routeWaivers`. The rest of `health` → `kit-core/tests/api/http-envelope.test.ts`;
`units-hooks-conformance` → `kit-testkit/tests/api/`; six scaffold files → `tests/kit-only/api/`
(project `kit-only-api`, in `SUITES['kit-only']` and `DATABASE_PROJECTS`). The replant's
`item-tests.mjs` also selects the roles and route checks at their new paths.

**S4a as built (scaffold tests out).** An app receives no test of the kit's scaffold (owner's
decision). 49 `tests/ui/` page tests and the helpers `mcp`, `home-summary`, `assembly-fixtures` →
`tests/kit-only/ui/` (new project `kit-only-ui-isolated` beside `kit-only-ui`, split on
`uiNeedsIsolation` as `ui` is; `SUITES['kit-only']` and the planned isolated list name it); eight
`tests/config/` scaffold files → `tests/kit-only/config/` (project `kit-only`). Package halves:
`run-timeline` → kit-ui, `seed-accounts` and `agent-docs-rule-globs` → kit-tools, `plugin-list-agents`
→ kit-sdk `list-agents`. The theme tests S2 left: `contrast` and `kit-tokens` → `checks/config/`
(a missing or unresolvable token, a token the kit reads that nothing declares, and `index.css`'s
import order fail; a pair below its floor and a token `theme.css` leaves to its fallback are kit
choices), their package halves → kit-ui `tests/config/{kit-tokens,kit-css-layers}` and the test
kit's `tests/config/theme-alias`. A fresh copy's `apps/web/tests/` holds the harness and the
examples' tests only; `tests/kit-only/app-tests-scope.test.ts` fails any test file under
`apps/*/tests/` no `example` surface names (allowed: `apps/evals/tests/{compare,datasets}`, the
app's eval harness). Not done here (S4b): the upgrade's `why` per moved file (`moved-tests.mjs`),
the guard's `config-tests` steer rule (it names `apps/web/tests/config/**`, now only `setup.ts`).

**S4b as built (package tests out, the upgrade).** In an app the gate collects no kit package's
tests, an edited one's included; `pnpm test --kit <folder>[,…]|all` (the same switch as
`TEST_KIT_PACKAGES`) runs them on request, and `pnpm test`/`gate --list` name each edited package
with its command. The guard never refuses a package edit: the first in a session goes through with
a note; the `config-tests` steer rule retired. The upgrader: `moved-tests.mjs` gives every moved
file its why; a kept copy's `APP_ALLOWLIST` / `APP_UNSCOPED_ALLOWLIST` / `GATES` / `waive` entries
are written into `kit-checks.ts` (`kit-checks-moved`, else `kit-checks-by-hand`), listed first;
`package-tests` items name each edited package a release merged into (decision 5).

**S5 `kit:divergent` as built.** `scripts/divergent.mjs` + `scripts/lib/divergent-recipe.mjs`
(kit-only; `kit:release` runs it after the plugins gate, `--skip-divergent <reason>` the escape;
`ci:local --divergent`). The copy runs its plain `pnpm gate` (S4b: no package tests). 23
divergences applied, two `blocked`: `agents-removed` (feature-agents has no `remove` recipe) and
`no-nav-drawer` (no app knob). Expected warnings: `schema-invariants`, `units`, `roles-table`,
`driver-seam`, `wrangler-parity`. Defects it found, fixed in the kit: `kit:verify` said the gate
runs edited packages' tests; the test banner promised a neon pass a one-driver app skips;
`apps/evals/tests/datasets.test.ts` pinned the kit's `knowledge-chat` dataset (now kit-only).
Not a kit fix: drizzle-kit exits 0 when it cannot prompt (one diff dropping and creating tables),
so the recipe generates a migration per removal and checks one was written. Not done from §5:
the kit agents unit's `sweepCron`, `NO_INDEX`, brand mark / `loginPanelArt`, an agent with its
own form.

**S5 follow-ups (kit/1.6-seams).** `no-nav-drawer` unblocked by a seam,
`createKitUi({ shell: { drawer: false } })` (no side nav, drawer or menu button); renamed on
kit/1.6-uiseams, before any release, to `shell: { sideNav: false }` (recipe `no-side-nav`), which
also shows `sidebarFooter` in the top bar. `SeedApp.exampleAgents`
is optional (the recipe's own seed drops `exampleAgents: {}`). `db:generate` without a terminal now
fails when drizzle-kit wrote nothing and did not say "nothing to migrate" (`unansweredGenerate`);
the recipe still generates per removal (drizzle-kit cannot ask its rename question in the copy) and
still counts the file. New divergences: `agents-sweep-cron` (F70, U4), `no-index` (U4), `own-brand`
(F24, F29), `agent-own-form` (F25, F56), which found a kit defect: a unit could not name
`AgentForm` / `AgentFormProps` (now on `@rocketflare/kit-sdk/ui-wiring`). `agents-removed` stays
blocked: the runtime is not separable from the governance routes, the Worker's Workflow and the
tables they read (its `blocked` names them; phase-b1, "What removing kit-agents would leave behind").

**How S2/S3 add a kit check.** Write the body as a suite in `packages/kit-testkit/src/conformance/`
(marked `conformance('<id>', …)`) or a scanner in `packages/kit-tools/src/checks/<name>.ts` (a
public `checks/<name>` entry in `TOOLS_ENTRIES`, a `LAYOUT` row), then a thin
`packages/kit-testkit/checks/{api,config}/<name>.test.ts` that reads the app only through
`testApp()`/`composedUnits()` and, for an app input, `await kitCheckInput('<key>')` inside a hook
or test, failing on `unusedEntries(…)`. A new input key joins `KIT_CHECK_KEYS` in
`packages/kit-contracts/src/checks.ts` (a non-`{ what: why }` key also gets its own type in
`KitChecks`). An opinion half warns through `checkSeverity('kit-choice', root)` (testkit reaches
`repository/kit-repository` only once it is an entry: add it with the first check that needs it).
Delete the app's `apps/web/tests/<kind>/<name>.test.ts` in the same commit, move its kit-only
pins to `tests/kit-only/`, update `scripts/lib/test-homes.json` (`to`) and
`scripts/lib/copy-tests.mjs` globs, run `pnpm kit:regen`; the folder needs no wiring (`testDirs`
collects it, `gate --list` counts it).

## 7. Open decisions

1. **platform-\*-conformance in the always tier** (decision 4) — no app choice fails them unless the
   app swaps the platform (a Rocketpod-style runtime). Keep (as planned), or kit-only and run only
   when the app's `src/kit.ts` names a platform other than `cloudflarePlatform`?
2. **Fixture app for package tests is L** (barrel rework + own migrations, ~600 files). In an app,
   package tests stop gating (decision 2), so the fixture matters only for `--kit` runs and the kit's
   own suite. Ship in 1.6 as S5, or move to 1.7 with "package tests are kit-only and fetched"?
3. **Themes cannot diverge without a seam**: `THEMES` is kit-ui `ThemeToggle.tsx:9`. The theme
   check can become "agree" only once the app supplies the list (a `createKitUi({ themes })` seam,
   Step 5 batch). The divergent recipe edits kit-ui until then. Also no app knob for the SideNav drawer.
4. **Name clash**: `kit-checks` is already kit.yml's job id (`scripts/lib/job-paths.mjs:11`,
   `ci-local.mjs:83-85`). Harmless (kit-only), but `kit-checks.ts` vs the job may confuse; an
   alternative file name is `apps/web/src/checks.ts`.
5. **Kept harm-suite copies fail until the app moves its exemptions** (job-payloads, unscoped,
   route-conformance, §4): the always-tier check runs without them. Accept (the upgrade report lists
   the move first), or have the reader also accept the kept file's exemptions for one release?

## 8. Decisions taken (Clifton, 2026-12-13)

1. **platform-\*-conformance: kit-only unless swapped.** Kit-only by default; they join an app's
   always tier only when its `src/kit.ts` names a platform other than the kit's Cloudflare one.
2. **The package-test fixture app moves to 1.7**, with "package tests are kit-only and fetched".
   1.6 only takes edited packages' tests out of the gate (S5 drops to `kit:divergent` alone).
3. **Themes:** a `createKitUi({ themes })` seam ships in 1.6 so the theme check reads the app's list.
4. **`apps/web/src/kit-checks.ts`** keeps its name (the kit.yml job id is kit-only).
5. **Kept harm-suite copies:** the upgrader moves their exemptions into `kit-checks.ts` where the copy
   declares a known allow-list constant, lists the move first in the report, and the always-tier
   failure names the exact `kit-checks.ts` key.

## 9. The merged head (2026-12-13)

`kit/1.6` after every slice (S1–S5, the switch, the theme and shell seams, the field ports, the
upgrader's F95/F98) was verified as one: `kit:regen --check`, `kit:boundaries`, `release-check
--unreleased` (every public change declared), the full gate, `kit:divergent` (green; only
`agents-removed` blocked) and `ci:local`. The verification fixed the documents the parallel
slices left disagreeing (the roles table warns in an app; the guard notes a package edit, never
pauses it; the scaffold ships the test harness, not tests; two fragments' interim claims), and
raised the UI start-up ceiling to 202 500 gzip bytes: each seam slice fit alone, merged they
measured 201 846 with the CI plugins (`ci:local`'s plugins job). Left
for 1.7: the package-test fixture app (§2c) with package tests kit-only and fetched, no lock,
scaffold merge-or-suggest, and the agents governance/runtime split that `agents-removed` waits on.

## 10. Upgrade rehearsals: kit wiring the app's config carried (R3–R5)

Rehearsing real apps' upgrades onto 1.6 found three defects with one root: kit behaviour that
rested on a line the kit wrote into the app's own scaffold config, which the app had edited and
the upgrader then kept, so the mechanism went silent. The rule taken: such wiring moves behind a
kit call the 1.5-shaped config already makes; where it still cannot be guaranteed, the kit says so
(harm fails, a kit choice warns). Each joined the divergent recipe in its fix's commit.

- **R3, theme list.** `applyThemeList` ran from a `themeListPlugin` in `vite.config.ts`; an edited
  config lacked it, the built page had no `data-themes` and a saved dark theme flashed light.
  Now `uiBuildReport` (in every config since 1.0; the bundle check fails a build without its
  report) reads `src/ui/themes.ts` and writes the list in dev and at build, and `check-ui-bundle`
  reads the built page back (`theme-list`: fails here, warns in an app). Recipe `own-vite-config`,
  with the recipe's new `absent: ['theme-list']`.
- **R4, route check and the cohort.** An app whose `aheadOfRollout` names `owner` failed
  `route:documents D11` and `route:knowledge N1`. The suites ask `runsAheadOfRollout(host, role)`
  and show a flag off through the organisation's override, which outranks the cohort; proven over
  a fixture app whose cohort holds owners (kit-testkit `tests/api/route-conformance-cohort.test.ts`)
  and by mutations. Recipe `cohort-holds-owners` (the copy removes knowledge, so the fixture test
  is what runs D11 and N1 with the cohort).
- **R5, the driver checks.** An edited `vitest.config.ts` kept the 1.5 `driver` include
  (`tests/driver/**`), so `checks/driver` never ran under postgres and the neon pass failed with
  "No test files found". `pnpm test` now runs vitest over the test kit's
  `setup/app-vitest.config.ts`, which loads the app's config and adds every always-tier check a
  project leaves out (`collectAlwaysTier`, `⚠ [kit-check] always-tier`); a missing project fails,
  and a failed driver run explains "No test files found". Recipe `own-vitest-config`.

## 11. As built: the fixture app and the upgrade model (2026-12-14)

§2c landed as `packages/kit-testkit/kit-app/` (not under `src/fixtures/`), with its migrations in
`packages/kit-testkit/migrations/` (written by `scripts/codemod/kit-app-fixture.mjs`) and the
package projects in `packages/kit-testkit/src/setup/pkg-vitest.config.ts` on `<test db>_kit`.
Every kit package but kit-evals runs there (`FIXTURE_APP_PACKAGES`, kit-tools'
`gate/test-tiers.mjs`); package tests name the fixture `@kit-app/<module>`; claims about a
checkout moved to `apps/web/tests/kit-only/` (`package-tests-scope.test.ts` holds the rule).
`kit-roles.ts` did not retire: it serves plugin-package tests. Package tests are not fetched:
they stay in the packages, outside an app's gate. The rest of what §9 left for 1.7 ships in 1.6.0
too (no lock, scaffold merge, gated porting steps, the kit's lists in `kit.json`):
`hybrid-kit-1-0.md` §22, "the upgrade model"; CONCEPTS §13.
