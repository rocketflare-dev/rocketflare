# Review: Rocketflare 1.0 Hybrid Kit Plan

Target document: `docs/plans/hybrid-kit-1-0.md`  
Reviewed against: `main` (`0.51.2`), `docs/POSITIONING.md`, `launch.kit.json`, and the current workspace layout.

## Overall Assessment

The core diagnosis (§2) matches the codebase and upgrade history, and the execution strategy in §18 (prepare seams in place on `main` behind a boundary lint, then run a scripted move) is sound.

The items below are concrete technical blockers, packaging/upgrade mechanics, and ecosystem/vision gaps found by checking the proposal against the codebase. They should be resolved or prototyped before Phase A begins.

---

## 1. Hard Technical Blockers

### 1.1 `APP_ROLE` (`rocketflare_app`) is baked into every table's RLS policy at module load
- **Plan:** Principle 9 states sealed packages are byte-identical across apps; §11 puts kit table definitions inside `packages/kit-*`; §18 replant carries over existing `migrations/` whole and runs `db:generate`.
- **Codebase reality:** `apps/web/src/db/schema/rls.ts:15` hardcodes `export const APP_ROLE = 'rocketflare_app'`. Every tenant table (e.g., `apps/web/src/db/schema/documents.ts:115`) calls `tenantIsolation('documents')` at **module evaluation time**, baking `to: APP_ROLE` into the `pgPolicy`. Pre-1.0 copies rename this to `<slug_snake>_app`, and `launch.kit.json:88` declares `"rlsRole": "{slug_snake}_app"`.
- **Conflict:**
  - If `kit-core` ships a fixed `APP_ROLE`, every replanting copy whose existing migrations have `TO "acme_app"` will get a spurious `ALTER POLICY` on every table during `db:generate`, and `apps/web/scripts/db-roles.ts:88` will reject its existing `APP_DATABASE_URL`.
  - `pgTable()` cannot read Worker `env` because `drizzle-kit` evaluates schemas statically in Node.
- **Decision needed:** Either standardize on one universal role name in 1.0 (e.g. `rocketflare_app` or `app_user`) with a one-time replant SQL supplement + `launch.kit.json` update, or resolve `APP_ROLE` at schema-load time via an env var / hook that both `drizzle-kit` and `db-roles.ts` read (without importing `node:fs` into Worker bundles).

### 1.2 `AgentRunWorkflow` cannot be re-exported directly from `worker.ts` without a singleton
- **Plan:** §8.3 forbids `configureKit()` / module-level singletons and passes `host` explicitly. §7 states `worker.ts` re-exports the Durable Object and Workflow classes from packages.
- **Codebase reality:** Cloudflare Workflows instantiates `AgentRunWorkflow` (`apps/web/src/api/workflows/agent-run.ts:57-71`) directly with `(ctx, env)` — there is no request or `host` parameter. Inside `run()`, `runAgentRun` (`apps/web/src/api/workflows/agent-run-body.ts:73-100`) calls `executeRun()`, which requires the app's assembled `AGENTS`, unit tools, prompts, budgets, and config schema.
- **Fix:** `kit-agents` must export a **class factory** (e.g., `export const AgentRunWorkflow = createAgentRunWorkflow(host)` or `export class AgentRunWorkflow extends createAgentRunWorkflow(host) {}`). Verify early under `wrangler deploy --dry-run` and Miniflare that Cloudflare's static export analyzer accepts a factory-returned `WorkflowEntrypoint` subclass.

### 1.3 `Cloudflare.Env` / `worker-configuration.d.ts` cannot be imported by sealed packages
- **Codebase reality:** `apps/web/src/api/types.ts:17-32,91` augments `Cloudflare.Env` and exports `AppBindings = Cloudflare.Env & { HYPERDRIVE?: Hyperdrive }`, which ~20 server files currently import (`workflows/`, `durable-objects/`, `queues/`, `scheduled.ts`, `email.ts`, `services/uploads/`, `services/mcp/`, `services/realtime.ts`, `services/admin.ts`, `plugins/types.ts`).
- `worker-configuration.d.ts` is generated per app by `wrangler types` from the app's `wrangler.toml`. Sealed `packages/kit-*` cannot depend on `apps/web/worker-configuration.d.ts`.
- **Required work:**
  1. Replace `AppBindings` / `Cloudflare.Env` across packages with narrow structural binding interfaces (as `AiEnv`, `HubEnv`, and `AgentRunEnv` already do).
  2. Decide where ambient Workers globals (`R2Bucket`, `KVNamespace`, `Queue`, `DurableObject`, `WorkflowEntrypoint`, `ExecutionContext`, `MessageBatch`, `ForwardableEmailMessage`, `ScheduledController`, `DurableObjectState`, `WebSocketPair`) come from when `packages/kit-*` runs `tsc --noEmit`, ensuring no global type collisions with `wrangler types` inside `apps/web`.

### 1.4 Hidden cycles in §6's package dependency order
§6 defines a strictly acyclic stack (`observability` → `contracts` → `core` → `identity` → `org` → `uploads` → `ai` → `knowledge` → `agents` → `mcp`), but several current modules cross upward:
- **`kit-core` → `kit-ai`:** `apps/web/src/api/queues/jobs.ts:156-172` (`afterDropped`) imports the `documents` table to mark pending docs `failed` when a tenant is suspended. Needs an `onDropped` hook on job handlers.
- **`kit-ai` → `kit-agents`:** `services/evals.ts` and `services/feedback.ts` (placed in `kit-ai` by §6) query `agentRuns`, which lives in `kit-agents` above `kit-ai`.
- **`kit-ai` ↔ `kit-knowledge`:** `services/ai/ingest.ts` enqueues `knowledge.extract` and `chat-turn.ts` calls knowledge tools, while `kit-knowledge` depends on `documents`, `chunks`, and AI resolvers in `kit-ai`.
- **Budgets:** `services/budgets.ts` spans `ai` (chat), `knowledge` (extraction), and `agents`.
- **`kit-core` permissions & registries:** `apps/web/src/permissions/abilities.ts:40-135` hardcodes `File`, `AiConfig`, `Prompt`, `Conversation`, `AgentRun`, `Document`, `KnowledgeFact`, `McpSettings`, `Trace`, and `Feedback`. Moving these into each feature package's `kind: 'kit'` unit (`grants`) is clean, and the same decomposition is needed for `CORE_SUBJECTS`, `CORE_FEATURES`, `CORE_JOB_VARIANTS`, `CORE_REALTIME_INVALIDATIONS`, `CORE_QUERY_KEYS`, and `RLS_REVOKED_TABLES`.
- **`peers.ts`:** `apps/web/src/plugins/api/peers.ts:18-60` statically imports `* as schema from '../../db/schema'` and `serverUnits`. In `kit-sdk`, `allTables()` and `extensions()` must be supplied by `host`.

### 1.5 Type inversion in `packages/shared` (§8.4) is a runtime Zod problem, not just a TypeScript problem
- TypeScript `declare module` augmentation is erased at runtime and cannot populate runtime Zod schemas.
- `packages/shared/src/auth.ts` → `packedRulesSchema` is actually **not** blocked at runtime (`packages/shared/src/permissions.ts:139-140` defines `packedRuleSchema` as `z.tuple([z.string(), z.string()]).rest(z.unknown())`).
- The real runtime blockers are `agentKeySchema` (`packages/shared/src/ai/agents.ts:41`, `z.enum(AGENT_KEYS)`), `jobEnvelopeSchema` (`packages/shared/src/jobs.ts:218`, `z.discriminatedUnion`), and `featureNameSchema` (`packages/shared/src/features.ts:53`).
- **Direction:** Sealed packages need base string schemas or schema-builder factories in `kit-contracts` (called by `packages/shared` with `SHARED_UNITS`) or composed schemas passed via `host`. Also verify that `packages/kit-*` still pass their own `tsc --noEmit` in isolation with empty/default augmentation.

---

## 2. Packaging, Tooling & Upgrade Mechanics Gaps

### 2.1 Dependency versions & duplicate singletons on upgrade (§16)
- §16's upgrade table does not address `package.json` dependencies or `pnpm-lock.yaml`.
- When a swapped `packages/kit-*` bumps or adds a dependency (`drizzle-orm`, `zod`, `hono`, `react`, `@casl/ability`), pnpm can install **two copies** of that package if `apps/web/package.json` pins a different range — breaking Drizzle types, React context, `instanceof ApiError`, or Zod schemas.
- **Recommendation:** Use pnpm's `catalog:` protocol in `pnpm-workspace.yaml` (or `peerDependencies` on `kit-*` + a kit-managed catalog block synced on upgrade), and make `pnpm install` an explicit step in `kit:upgrade` and `plugin add`.
- **Impact on §12 (`kit:verify`):** Skipping a sealed package's tests when its source hash matches is only sound if its resolved runtime dependencies also match what the kit tested. If an app upgrades `hono` or `drizzle-orm` independently, the hash still matches even if behavior broke.

### 2.2 Self-swapping `kit-tools` mid-upgrade (§16)
- Swapping `packages/kit-tools` first and re-running from it solves the "old upgrader runs the hop" bug, **provided** `kit-tools` stays zero-external-dep (Node stdlib only) or runs `pnpm install` before re-execing. Otherwise a kit release that adds a dependency to `kit-tools` will fail on re-exec.

### 2.3 Biome linting vs. sealed packages
- `biome.json` currently lints the whole workspace. If an app upgrades Biome or changes a lint rule, `pnpm lint` will fail on sealed `packages/kit-*` files the app is not allowed to edit.
- `biome.json` should exclude sealed `packages/kit-*` and `packages/plugin-*` (linting only the shell + ejected packages), and `kit:patch` should account for formatting so `pnpm lint:fix` doesn't invalidate recorded patches or hashes.

### 2.4 `drizzle-kit` resolving unbuilt TS across workspace packages
- `apps/web/drizzle.config.ts` points `schema` at `./src/db/schema/index.ts`. Verify in a quick spike that `drizzle-kit 0.31.11` cleanly resolves `workspace:*` `exports` pointing to raw `.ts` files across multiple `kit-*` packages (including transitive imports between packages).

### 2.5 Replant (§18) with deleted optional surfaces
- If a pre-1.0 copy removed an optional feature (`feature-agents`, `feature-knowledge`, `feature-chat`), its carried-over `migrations/` will not have those tables (or will have dropped them). `/rf-replant` must read the old `.rocketflare.json` `surfaces` and omit those units from `host.ts` and `db/schema/index.ts` *before* running `db:generate`, or `db:generate` will recreate deleted tables.

---

## 3. Vision & Ecosystem Blind Spots

### 3.1 Rocketpod is not mentioned
- `apps/web/src/platform/types.ts:1-13` and `apps/web/src/api/workflows/agent-run-body.ts:5` maintain an explicit platform seam so changes port cleanly between Rocketflare (Cloudflare Workers) and Rocketpod (Node + OpenWorkflow).
- Splitting into 15 `packages/kit-*` reorganizes the entire tree. If Cloudflare-specific adapters (`AgentRunWorkflow`, `NotificationsHub`, `cloudflare:workers`) are mixed directly into `kit-core` and `kit-agents`, Rocketpod will either diverge permanently at 1.0 or have to fork those packages.
- **Opportunity:** Separate a thin `kit-platform-cloudflare` adapter (or platform subpaths) so both kits can share the exact same sealed `kit-*` packages.

### 3.2 Launch (`launch.kit.json`) needs a concrete 1.0 contract
`launch.kit.json` is listed as a single risk line in §20, but several fields break under 1.0:
- `scaffold.init`: `scripts/rename.mjs` moves into `kit-tools`.
- `declaredConfig.pluginManifests`: currently `"apps/web/src/plugins/*/plugin.json"`, whereas §15 moves plugin engines to `packages/plugin-<id>/`.
- `database.rlsRole`: `"{slug_snake}_app"` conflicts with byte-identical packages (§1.1 above).
- `plugins.add`: adding a plugin now adds a new workspace package (`packages/plugin-<id>`), mutating `pnpm-lock.yaml`, while `session.install` uses `pnpm install --frozen-lockfile --prefer-offline`.
- `upgrade`: Launch runs upgrades headlessly and looks for `LAUNCH-UPGRADE:`. Define how Launch detects a pre-1.0 copy (needs replant) vs. a 1.0+ copy.

### 3.3 Principle 2 ("Never seal a route or page") vs. "One app, many domains"
- `docs/POSITIONING.md` centers Rocketflare on business **domains** (`quotes/`, `hr/`, `sales/`) built on shared platform plumbing.
- §2's own data shows copies *never* edited `mcp/*`, `uploads/*`, `observability/*`, `budgets.ts`, etc.
- Copying all **48 route files** and **~35 pages** into every app's `apps/web/src/` has two costs:
  1. **Agent context noise:** An agent working on business domains has ~80 kit route/page files sitting alongside the app's domains.
  2. **All-or-nothing upgrade cliff (§16):** Because upgrades never merge, a 1-line edit to a route file permanently opts that file out of future kit improvements.
- **Middle ground to consider:** Preserve Principles 1 and 6 (no hidden mount tables; `api/index.ts` explicitly mounts every route), but allow packages to export **optional default router factories** for pure protocol/plumbing surfaces (`createOAuthRouter(host)`, `createMcpRouter(host)`, `createLocalUploadRouter(host)`, `createTracesRouter(host)`, `createIdentityEventsRouter(host)`). An app mounts them in one line in `api/index.ts`, gets automatic upgrades, and uses `kit:copy-out` if it ever wants to fork them. Keep UX/business-heavy pages and routes as copied examples.

---

## 4. Answers to Open Questions (§21)

- **Q10 (Tailwind scanning of domain UI):** Confirmed as a real bug today. `apps/web/src/ui/index.css:12-18` only has `@source` for `./index.html`, `./**/*.{ts,tsx}`, and `../plugins/**/ui/**/*.{ts,tsx}` — domain UI folders (`example-hr/ui`, `example-sales/ui`) are not scanned. Additionally, `apps/web/vite.config.ts:81-87` (`server.watch.ignored`) also excludes `src/<domain>/ui`, so domain UI edits do not trigger Vite HMR.
- **Q5 (`kit:patch` on a table definition):** Compatible with §11's single-journal model: after `kit:upgrade` swaps the block and re-applies the patch, `db:generate` diffs against the patched schema. The only catch is a kit **SQL supplement** that assumes an unpatched column name/type — `kit:upgrade` should warn whenever a supplement touches a table in a patched package.
- **Q11 (§8.11 sealed callers vs. example routes):** The contract-as-fixed-point rule with per-contract conformance tests is solid; ensure those conformance tests are opt-out per route and live beside the example route tests.

---

## 5. Recommended Next Steps Before Phase A

1. **Run two short spikes first:**
   - Type inversion in `packages/shared` + `kit-contracts` (runtime Zod factories + TS augmentation + isolated `tsc --noEmit`).
   - `drizzle-kit generate` loading tables from `workspace:*` TS packages + a factory-created `AgentRunWorkflow` under `wrangler deploy --dry-run`.
2. **Add three missing decisions to §17:**
   - `APP_ROLE` strategy across byte-identical packages and replants.
   - Dependency pinning / pnpm `catalog:` for `packages/kit-*`.
   - Rocketpod alignment (`kit-platform-cloudflare` separation) and `launch.kit.json` 1.0 schema.
