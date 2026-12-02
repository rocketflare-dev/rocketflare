# Rocketflare 1.0, Phase A step 6: contracts, config, database typing and runtime names

The working design for step 6 of `hybrid-kit-1-0.md` (§18). Written 2026-12-01 from a read of
`kit/1.0-phase-a` at `7b047b33`. It covers seven items: the contracts composers and the agent
registry (decision 29), the bare knowledge entity types (decision 28), the config builder, the
database typing, runtime names, and the rest of what step 5 left for step 6.

**Paths** are relative to the repository root. Server paths under `apps/web/src/` are written
from `src/` where the context is plain.

**Counts** come from throwaway scripts run over the tree with the boundary lint's own classifier
(`scripts/lib/kit-boundaries.mjs`: `compileMap`, `classifyFile`, `scopeFiles`) and `oxc-parser`.
The scripts and the type prototypes are not committed. The prototypes are quoted below where a
result rests on them.

**The baseline** (`scripts/kit-boundaries-baseline.txt`) has 30 lines today. Twelve of them are
step 6's:

| Lines | Item |
|---|---|
| `packages/shared/src/{ai/agents,features,jobs,permissions,realtime}.ts -> packages/shared/src/units.ts` (5) | §1 contracts composers |
| `apps/web/src/api/workflows/agent-run-body.ts -> …/services/agents/registry.ts` | §2 agent registry |
| `apps/web/src/plugins/api/app-agents.ts -> …/services/agents/registry.ts` | §2 agent registry |
| `apps/web/src/api/services/knowledge/registry.ts -> …/knowledge/entity-types.ts` | §3 knowledge types |
| `apps/web/src/config.ts -> packages/shared/src/units.ts` | §4 config builder |
| `apps/cli/src/plugins/types.ts -> packages/shared/src/plugins/index.ts` (type-only) | §7 the rest |
| `apps/web/src/plugins/types.ts -> packages/shared/src/plugins/index.ts` (type-only) | §7 the rest |
| `apps/web/src/plugins/example-feature/tests/config/contracts.test.ts -> packages/shared/src/plugins/index.ts` | §7 the rest |

When step 6 is done the baseline holds **18** lines: step 7's fifteen (twelve `kit-ui` lines and
three sdk type imports of `ui/pages/*`, including `ui/lib/query-keys.ts -> plugins/index.ts`),
step 12's `plugins/api/identity.ts -> units/sso.ts`, and the two `mcp/{authorization,tools}.ts`
Cloudflare lines that stay by design.

---

## 1. The contracts composers (decision 29)

### What is there

`packages/shared/src/units.ts` builds `CONTRACT_UNITS` (the example agents' unit plus every
plugin and domain) and registers it once in `KitRegistry.units`. Five composers call a builder
with that list and export the results under the names they always had:

| Composer | Builder | Runtime names it exports |
|---|---|---|
| `jobs.ts` | `buildJobSchemas` | `JOB_VARIANTS`, `jobInputSchema`, `jobEnvelopeSchema`, `JOB_TYPES` |
| `features.ts` | `buildFeatures` + `buildFeatureContracts` | `FEATURE_FLAGS`, `FEATURE_KEYS`, `isFeatureName`, `featureNameSchema`, `evaluateFlag`, `evaluateFeatures`, the flag request and response schemas |
| `permissions.ts` | `buildFeatures` (for `FEATURES`) | `FEATURES`; the rest are types (`Subjects`, `AppAbility`, `PackedRule`) |
| `realtime.ts` | `buildRealtime` | `REALTIME_INVALIDATIONS`, `invalidationsFor` |
| `ai/agents.ts` | `buildAgentContracts` | `AGENT_KEYS`, `agentKeySchema` and 16 schemas that embed it, plus the example agents' schemas |

`ai/agent-timeline.ts` re-exports `agentRunTimelineSchema`. The barrels `index.ts` and
`ai/index.ts` re-export everything; nothing outside them imports the barrels.

The registered types already exist in `src/kit/*`: `JobType`, `JobEnvelope`, `JobOf`,
`AgentKey`, `AgentRun`, `FeatureName`, `Subjects`, `AppAbility` and the rest. They are
`…From<RegisteredUnits>`. So the TYPE half of the problem is already solved. What is left is the
runtime VALUES: closed lists and closed schemas that only exist once the app's units are known.

### Consumers, counted

Files outside `packages/shared/src` that import each composer:

| Composer | Files | Kit-package files | Tests | Shell, examples, eval suites |
|---|---|---|---|---|
| `ai/agents` | 91 | 36 | 29 | 26 |
| `ai/agent-timeline` | 7 | 4 | 2 | 1 |
| `jobs` | 31 | 22 | 7 | 2 |
| `permissions` | 38 | 26 | 10 | 2 |
| `features` | 25 | 10 | 10 | 5 |
| `realtime` | 20 | 11 | 9 | 0 |

Over the five (and the timeline) that is **181 distinct files**:

- **93 kit-package files:** kit-core 25, kit-ai 10, kit-agents 25, kit-sdk 9, kit-ui 11,
  kit-testkit 5, kit-cli 2, kit-tools 3, kit-evals 1, kit-platform-cloudflare 2.
- 29 shell files, 2 in `example-feature`, 3 eval suites, 54 tests.
- Inside `packages/shared/src`: `ai/agent-timeline.ts`, both barrels, and the `index.ts` of
  `example-hr`, `example-sales` and `plugins/example-feature`.

Only **15 of the 93 kit files use a composed runtime value**. The other 78 import types, or names
that are not composed (`isRunActive`, `AGENT_RUN_EVENT_TYPES`, payload schemas), and only need
their import re-pointed to `@rocketflare/shared/kit/<module>`.

| Package | File | Composed values it uses |
|---|---|---|
| kit-core | `api/queues/jobs.ts` | `jobEnvelopeSchema`, passed into `JobsDispatchHost` (line 266) |
| kit-core | `api/services/jobs.ts` | `jobInputSchema`, `jobEnvelopeSchema` (`buildJobEnvelope`) |
| kit-core | `api/services/features.ts` | `FEATURE_FLAGS`, `FEATURE_KEYS` |
| kit-core | `api/services/admin-console.ts` | `isFeatureName` |
| kit-core | `permissions/features.ts` | `evaluateFeatures` |
| kit-agents | `api/services/agents/inventory.ts` | `FEATURE_KEYS` |
| kit-agents | `api/services/agents/stats.ts` | `AGENT_KEYS` |
| kit-ai | `api/services/ai/tools/egress.ts` | `FEATURE_KEYS` |
| kit-tools | `scripts/lib/agent-replay.ts` | `AGENT_KEYS` |
| kit-tools | `scripts/lib/seed-features.ts` | `FEATURE_KEYS` |
| kit-cli | `apps/cli/src/commands/agents.ts` | `agentRunTimelineSchema`, `agentListResponseSchema`, `agentRunSchema`, `createAgentRunBatchResponseSchema`, `createAgentRunResponseSchema` |
| kit-cli | `apps/cli/src/commands/features.ts` | `effectiveFeaturesResponseSchema` |
| kit-ui | `ui/components/WebSocketProvider.tsx` | `invalidationsFor` |
| kit-ui | `ui/hooks/useAgents.ts` | six agent schemas and the timeline |
| kit-ui | `ui/hooks/useFeatureFlags.ts` | two flag schemas |

One more: `scripts/lib/seed.ts` (kit-tools) imports the example agents' input schemas through
`ai/agents`. That is seed DATA about the app's agents, and it moves to the shell seed entry
(`scripts/seed.ts`).

Published plugins import composers directly, at these paths (both plugin repositories checked):

- `@rocketflare/shared/jobs` for the type `JobOf`: guide, connectors, inbox, freeagent,
  analytics, sites, sso.
- `@rocketflare/shared/ai/agents`: `isRunActive`, `AgentRun`, `AgentRunWithEvents`
  (issue-reports); `bindableAgentListResponseSchema` at runtime (the sites UI and CLI).

So **the composers stay where they are, under the same names.** They become shell files.

### The design: one contracts object, built by the app, handed to packages

1. **`packages/shared/src/kit/contracts.ts` (new, kit-contracts).** One builder over all five:

   ```ts
   export function buildKitContracts<const U extends readonly ContractUnit[]>(units: U) {
     return {
       units,
       jobs: buildJobSchemas(units),
       agents: buildAgentContracts(units),
       features: { ...buildFeatures(units), ...buildFeatureContracts(units) },
       realtime: buildRealtime(units),
     }
   }
   export type KitContractsFrom<U extends readonly ContractUnit[]> =
     ReturnType<typeof buildKitContracts<U>>
   export type KitContracts = KitContractsFrom<RegisteredUnits>
   /** What a package function takes. ALWAYS includes `units`: see the failure cases. */
   export type KitContractsSlice<K extends Exclude<keyof KitContracts, 'units'>> =
     Pick<KitContracts, 'units' | K>
   ```

2. **`packages/shared/src/contracts.ts` (new, shell).** The app builds the object once:
   `export const contracts = buildKitContracts(CONTRACT_UNITS)`. It sits beside `units.ts`.

3. **The five composers destructure from it** and keep every export name. They, `ai/agent-
   timeline.ts` and the two barrels are reclassified to the shell in `scripts/lib/kit-packages.mjs`
   (the `SPLIT` entries for them go). Published plugins see the same paths and names.

4. **Packages receive a slice, never import the object.** Where each consumer gets it:

   | Where | Carrier | Notes |
   |---|---|---|
   | Request | `kit.contracts`, put on the context by `contractsMiddleware(kit.contracts)`, read with `contractsOf(c)` | The same shape as `unitsMiddleware` / `unitsOf(c)` |
   | Job, cron, email, Workflow step | `JobContext.contracts`, `TaskContext.contracts`, the run's invocation | Filled from `kit.contracts` where `units` is filled today |
   | Enqueue (about 20 sites, all pass `platform.jobs`) | The jobs capability carries the job schemas | See below |
   | Job consumer | `JobsDispatchHost` takes `contracts.jobs.jobEnvelopeSchema` from `kit` | Today it is imported |
   | CLI | `CommandContext.contracts`, set by `apps/cli/src/cli.ts` (shell) | `createContext` (kit-cli) gains the field |
   | UI | A `ContractsProvider` fed by `App.tsx` (shell); `useContracts()` in kit-ui | Folded into step 7's `createKitUi` |
   | Tools scripts | Their shell entries pass `kit.contracts` into `scripts/lib/*` | As S15 did for the platform |

   **The enqueue path.** `enqueueJob(jobs, input)` parses `jobInputSchema` and builds the
   envelope with `jobEnvelopeSchema`. All about 20 call sites already pass `platform.jobs`
   (`tenants.ts`, `invitations.ts`, `admin.ts`, `knowledge/{extract,enqueue}.ts`,
   `ai/{conversations,contextualize,reindex,chat-turn,ingest}.ts`, `events/emit.ts`,
   `plugins/api/{jobs,emit,http}.ts`). So the schemas ride on the capability:
   `jobsWithContracts(queue, contracts.jobs)` (kit-core) returns a `ValidatedJobs`, which
   validates on `send`. `Platform.jobs` is typed `ValidatedJobs`, so a raw queue does not type
   where a platform is expected. `kit.platform` applies it; so do the test kit's
   `testPlatform(env)` and `RecordingJobsQueue`. No call site changes.
   Rejected: a `contracts` parameter on `enqueueJob`. It touches every call site and every plugin
   helper for a value that is the same on every call.

5. **The other 78 kit files** re-point their imports to `@rocketflare/shared/kit/<module>`.
   This is mechanical; the type is the same type (proven below).

### The prototype (throwaway, in `packages/shared/type-tests/s6proto/`)

Three programs, each with its own tsconfig:

- **App program** (a fixture registry with two plugin units). `AgentKey` equals the exact union.
  `Equal<typeof contracts, KitContracts>`. A run parsed with `contracts.agents.agentRunSchema` has
  `agentKey: AgentKey`. A package function `statsKeys(c: Pick<KitContracts,'units'|'agents'>):
  readonly AgentKey[]` returns `c.agents.AGENT_KEYS` with no cast.
- **Alone program** (nothing registered). `AgentKey` is `never`; `JobType` equals
  `CoreJobType`; empty contracts equal `KitContracts`. The package files compile.
- **Real program** (`real.ts` over the real `src/units.ts`):

  ```ts
  export const contracts = buildKitContracts(CONTRACT_UNITS)
  export type Checks = [
    Assert<Equal<typeof contracts, KitContracts>>,
    Assert<Equal<AgentKey, ComposedAgentKey>>,          // kit/agents vs ai/agents
    Assert<Equal<JobEnvelope, ComposedEnvelope>>,       // kit/jobs vs jobs
    Assert<Equal<FeatureName, ComposedFeature>>,        // kit/features vs permissions
    Assert<Equal<(typeof contracts.agents.AGENT_KEYS)[number], ComposedAgentKey>>,
  ]
  ```

  It passes. So re-pointing a type import from a composer to `kit/*` changes no type.

**Failure cases, measured:**

| Case | Result |
|---|---|
| Contracts built from a SUBSET of the units, passed where `Pick<KitContracts,'agents'>` is wanted | **Accepted, silently.** Keys and variants are covariant: a shorter tuple fits a longer one. |
| The same, where `Pick<KitContracts,'units'\|'agents'>` or the whole `KitContracts` is wanted | Refused (`@ts-expect-error` needed). This is why `KitContractsSlice` always includes `units`. |
| A kit `switch` exhaustive over the kit's job types, once the app registers `orders.sync` | Fails at `const never: never = job`. The existing rule (tables keyed by the union, not switches) holds. |
| A handler table `{ [T in JobType]?: … }` given an unknown key | Refused. |
| A unit literal typed with `z.custom<AgentKey>()` | TS2456 ("circularly references itself"), with TS7022 and TS2502. The existing rule (a unit never mentions a registry type) holds. |

### Alternatives rejected

- **Generic functions (`<U>` on every package function).** It spreads through every signature,
  and module-scope types cannot be generic: the table columns typed `$type<AgentKey>()` need one
  closed type.
- **A factory per package (`createKitAgents(contracts)`).** It still needs the registry for the
  types, and grows into one large host object, the shape step 5 avoided.
- **A runtime singleton set at load (`setContracts()`).** A hidden global, against decision 3 and
  principle 6. A test that forgets to set it gets an empty list, not an error.
- **Deriving at call time from the server units.** The UI and the CLI do not have them, the
  example agents are not a server unit, and the result needs a cast back to the registered type.

### What a published plugin sees

Nothing. The composers keep their paths and names. Their `JobOf` and `AgentRun` imports resolve
to the same types. Step 11 re-points them to `kit/*`; `docs/plugin-api.md` gains a sentence
naming `@rocketflare/shared/kit/<module>` as the home of the registered types. The sites
plugin's runtime use of `bindableAgentListResponseSchema` keeps the composer path; see open
question 2.

### What a copy sees at replant

The composers and `contracts.ts` are shell files the replant writes. A copy that edited a
composer (none of the copies checked did) keeps its edit in the shell file. A copy's own code
that imports a composer keeps working.

### Tests

- Before: `tests/kit-only/contract-builders.test.ts` already pins what the composers export.
  Add a type test in `packages/shared/type-tests/` that the composers' exports equal
  `contracts.*` and the `kit/*` registered types (the prototype's `real.ts`).
- After: the alone and fixture programs compile `kit/contracts.ts` (`tsconfig.kit.json`,
  `tsconfig.kit-fixture.json`), with the failure cases above as `@ts-expect-error` lines.
- `shared-imports.test.ts`: `kit/contracts.ts` is in the kit closure; `contracts.ts` is app-side.
- `ValidatedJobs`: a test that an envelope outside the registered variants is refused on `send`,
  through `kit.platform`, `testPlatform(env)` and a plugin context.
- A CLI test that `CommandContext.contracts` is the app's; a UI test that the provider feeds
  `invalidationsFor` (`websocket-provider.test.tsx`, `run-stream.test.tsx`).

### Baseline lines removed

The five `… -> packages/shared/src/units.ts [shell: kit-contracts -> shell]` lines, when the
composers are reclassified. Reclassifying without re-pointing the 93 kit files would ADD 93 lines,
so the reclassification is the last slice of this item.

---

## 2. The agent registry (decision 29)

### What is there

`services/agents/registry.ts` (shell) holds `CORE_AGENTS`, merges the server units' agents and
exports `agentDirectory = createAgentDirectory(AGENTS, unitOfAgent)`. Two package files read it:

- `api/workflows/agent-run-body.ts:46` (kit-agents) imports `agentDirectory` as the default of
  `runAgentRun(params, step, { …, agents = agentDirectory, … })`.
  `createAgentRunWorkflow(host)` passes `units: host.units` and no `agents`.
- `plugins/api/app-agents.ts` (kit-sdk): `appAgents()` imports the registry dynamically. It is
  called from `plugins/api/emit.ts:153` and `plugins/api/agent-runs.ts:112,190` (both have
  `units` in scope) and from `plugins/api/index.ts:391,476` (shell).

`kit.ts` already passes the directory into the agents unit:
`createKitAgentsUnit(agentDirectory)` (`services/agents/kit-unit.ts`).

### The design

The agents unit is the carrier. The unit holds its directory; kit-agents reads it back:

```ts
// services/agents/kit-unit.ts (kit-agents)
export function agentDirectoryOf(units: readonly CoreUnit[]): AgentDirectory
```

It finds the `kit-agents` unit in the list and returns its directory, and throws a named error
when the list has no agents unit.

- `runAgentRun`'s default becomes `agents = agentDirectoryOf(units)`.
- `app-agents.ts` is deleted. `emit.ts` and `agent-runs.ts` call `agentDirectoryOf(ctx.units)`;
  `plugins/api/index.ts` (shell) imports `agentDirectory` directly.
- `AgentKey` typing is unchanged: the directory is typed over the registered `AgentKey` today.
- **`kit.ts` passes nothing new.** It already hands the directory to the unit.

This is the "same pattern as the composers" in the sense that matters: the app builds the value
once and hands it to the package through something already carried. The contracts object would
not fit, because the directory holds server code (prompts, `run()`), which cannot sit in
`packages/shared`.

Rejected: a `kit.agents` field (a new field under the four-part rule, for a value the units list
already carries); a module-level setter (a global).

### Risk

Tests that build a `units` list without the kit-agents unit and then start a run. The named
error makes them fail loudly. Before the slice, list them by running the api suite with
`agentDirectoryOf` throwing.

### What a published plugin sees

Nothing. `appAgents()` is not on the declared surface (`docs/plugin-surface.json` has no entry).

### What a copy sees at replant

Nothing beyond the package bytes. A copy that added agents to `CORE_AGENTS` keeps them: the
registry is shell.

### Tests

- Before: `tests/config/agent-directory.test.ts` pins the directory; add a test that a run
  started through the Workflow factory with no `agents` option resolves an agent a PLUGIN
  declares (the path that read the registry).
- After: `agentDirectoryOf` with and without the agents unit; the plugin `emit` and
  `agent-runs` paths in `tests/api/plugin-*.test.ts` still resolve a plugin agent.

### Baseline lines removed

Two: `agent-run-body.ts -> registry.ts` and `app-agents.ts -> registry.ts`.

---

## 3. Retire the bare knowledge entity types (decision 28)

### Where a bare type lives today

**Accepted:**

- `ENTITY_TYPE_RE = /^(?:[a-z][a-z0-9-]*\.)?[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/` and
  `entityTypeNameSchema` (message "an entity type is `name` or `<plugin id>.name`") in
  `packages/shared/src/ai/knowledge-facts.ts:21-33`. The prefix is optional. `entityTypeSchema.refs`
  uses the same schema.
- `services/knowledge/registry.ts`: `entityTypeIssues` requires owner `null` to have no dot, and
  a unit to use `<id>.`; `knowledgeEntityTypes(units)` composes `{ owner: null, types:
  APP_ENTITY_TYPES }` with the governed units. `overrideKnowledgeEntityTypesForTests`.
- `services/knowledge/entity-types.ts` (shell, a `manual` surface in `.rocketflare.json`):
  `APP_ENTITY_TYPES = []`.

**Stored** in five columns: `knowledge_entities.type`, `knowledge_entities.promoted_type`,
`knowledge_facts.entity_type`, `knowledge_value_judgements.entity_type`, and the middle segment of
`knowledge_facts.value_ref` (`<kind>:<type>:<id>`). The entity page's URL carries it too
(`entityPath(type, id)`).

**Documented** in `ui/pages/documents/DocumentFactsPanel.tsx:57` (an empty-state message naming
`APP_ENTITY_TYPES`), `docs/CONCEPTS.md` (the knowledge-facts section and §16),
`docs/ADAPTING.md:213`, `.claude/skills/rf-how-do-i/SKILL.md:229-230`, `src/plugins/types.ts:193`,
`api/services/knowledge/CLAUDE.md` and `packages/shared/CLAUDE.md`. The 0.37.0 and 0.38.0 porting
notes name it; released notes are history and stay.

**Tested** with bare types: `tests/config/knowledge-entity-types.test.ts` (an `ENTITY_TYPE_RE`
case and `APP_ENTITY_TYPES` imports), `tests/kit-only/kit-makeup.test.ts:9-13`, and the
knowledge api tests using `customer`, `account`, `person`, `client` and `team`
(`knowledge-extract`, `knowledge-promote`, `knowledge-facts-schema`,
`security/knowledge-extract-long-values`, `security/knowledge-visibility-producer`,
`ui/knowledge-browse` and other UI tests). The facts eval corpus
(`apps/evals/datasets/kit-only/brightside/*.jsonl`, `entityType: "customer"`) is passed straight
in as `deps.types` (`apps/evals/kit/facts.ts`) and bypasses composition.

Domains are governed units, so a domain's types are already `<domain>.x`. The examples declare
none; `example-feature` declares `example-feature.note`. No published plugin declares an entity
type; the one prefixed literal found is a test (`sites.ref`).

### The design

- `ENTITY_TYPE_RE` requires the prefix: `/^[a-z][a-z0-9-]*\.[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/`.
  The message becomes "an entity type is `<unit id>.name`".
- `knowledgeEntityTypes(units)` composes the governed units only. `entityTypeIssues` loses the
  `owner: null` branch.
- `services/knowledge/entity-types.ts` is deleted, and removed from the `manual` list in
  `.rocketflare.json`.
- The empty-state message says "a domain or plugin registers them (`knowledgeEntityTypes`)".
- Docs and skills say "an app registers its entity types in a domain".
- Tests rename `customer` to `example-feature.customer` where they register through a fixture
  unit, or register through the test fixture unit's id. The `kit-makeup` assertion goes.
- **The facts eval corpus:** prefix it (`example-sales.customer`) and re-baseline, over three
  runs per side (the eval is noisy). It never ran through composition, so leaving it would also
  work, but it would then teach a type the kit no longer accepts. Recommend: prefix it.

### Data

The kit ships no bare types and writes no knowledge rows: `APP_ENTITY_TYPES` is empty, the
seed writes none (checked: `scripts/lib/seed.ts` writes no `knowledge_*` row; the demo seed only
writes a chat transcript naming `search_knowledge`), and no migration inserts any. **The kit's
own data needs no migration.**

### What a published plugin sees

Nothing. Plugins already must prefix.

### What a copy sees at replant (the note)

> **Knowledge entity types must be prefixed.** A type registered in `APP_ENTITY_TYPES` (for
> example `customer`) now belongs to a domain: register it in that domain's
> `knowledgeEntityTypes` as `<domain id>.customer`. Then run one supplement per renamed type, in
> one transaction:
>
> ```sql
> UPDATE knowledge_entities SET type = '<d>.customer' WHERE type = 'customer';
> UPDATE knowledge_entities SET promoted_type = '<d>.customer' WHERE promoted_type = 'customer';
> UPDATE knowledge_facts SET entity_type = '<d>.customer' WHERE entity_type = 'customer';
> UPDATE knowledge_value_judgements SET entity_type = '<d>.customer' WHERE entity_type = 'customer';
> UPDATE knowledge_facts SET value_ref = regexp_replace(value_ref, '^([^:]+):customer:', '\1:<d>.customer:')
>   WHERE split_part(value_ref, ':', 2) = 'customer';
> ```
>
> Saved links to `/knowledge/entities/customer/<id>` stop resolving. An entity type's `refs`
> naming a bare type must be prefixed too. `/rf-replant` generates these lines from the copy's
> `APP_ENTITY_TYPES`.

Checked in S1 (§11): the `value_ref` format is `<kind>:<type>:<id>` (`valueRefOf`, `parseValueRef`,
the id last and free to hold a colon), and the `regexp_replace` above is right. The `WHERE` was
`value_ref LIKE '%:customer:%'`, which also passes the test (the anchored regex changes only the
right rows) but selects rows it then leaves alone, and reads `_` in a type name as a wildcard; it
is now `split_part`. The generator is `renameEntityTypesSql` (`scripts/lib/replant-entity-types.mjs`,
kit-only), tested on real rows by `tests/kit-only/replant-entity-types.test.ts`.

### Tests

- Before: pin the registry's composition with a unit-prefixed type and the refusal of a type
  prefixed with ANOTHER unit's id (both exist in `knowledge-entity-types.test.ts`; keep them).
- After: a bare type is refused by `entityTypeNameSchema` and by `entityTypeIssues`; the entity
  card route refuses a bare `:type` (400); the replant supplement is tested on a fixture database
  with a bare type in all five places (a kit-only test, since the replant is kit tooling).

### Baseline lines removed

One: `knowledge/registry.ts -> knowledge/entity-types.ts`.

---

## 4. The config builder

### What is there

`apps/web/src/config.ts` (574 lines, `SPLIT` kit-core/shell): `coreConfigSchema` (86 keys), the
units' `config` shapes merged in (`Object.assign({}, ...sharedUnits.map(p => p.config ?? {}))`,
the crossing), four refinements (`AUTH_OIDC_ONLY`; `neon` needs `DATABASE_URL`; two
`OIDC_MANAGED_TENANCY` checks), a cast back to the core type, `AppConfig = z.infer<typeof
coreConfigSchema>`, `loadConfig` memoised on a `WeakMap`, `ConfigError`, and helpers
(`isIdpManaged`, `isOidcOnly`, `hasOidc`, `oauthRedirectUri`, `r2SigningCredentials`,
`configuredOAuthProviders`, `hasEmail`).

**237 files import it**: kit-core 45, kit-ai 20, kit-agents 16, kit-mcp 7, platform-cloudflare 4,
kit-sdk 3, kit-testkit 6, kit-evals 2, kit-tools 1, shell 3, tests 130. By name: `loadConfig` 138,
`AppConfig` 105, `isIdpManaged` 8, `isOidcOnly` 5, the rest one or two each. Kit callers of
`loadConfig`: `middleware/config.ts`, `middleware/request-logger.ts`, `ai/tools/egress.ts:112`,
`apps/evals/kit/env.ts`, `scripts/lib/agent-replay.ts`, the test kit helpers and
`tests/mocks/bindings.ts`.

**The vars, by the lowest package that reads them** (word search over package source):

| Package | Vars |
|---|---|
| kit-core | about 60, including branding, auth, tenancy, email, uploads and the R2 keys |
| kit-ai (13) | `AGENT_MAX_OUTPUT_TOKENS`, `AGENT_MAX_TURNS`, `AGENT_TENANT_DAILY_COST_USD`, `CHAT_TENANT_DAILY_COST_USD`, `CHAT_USER_DAILY_COST_USD`, `KNOWLEDGE_TENANT_DAILY_COST_USD`, `RERANK_CANDIDATES`, `RERANK_MIN_SCORE`, `CHAT_KNOWLEDGE_TOOLS`, `CHAT_HISTORY_MAX_CHARS`, `ANTHROPIC_API_KEY`, `EMBEDDINGS_API_KEY`, `TYPESAFE_API_KEY` |
| kit-agents (7) | `AGENT_TRANSCRIPT_RETENTION_DAYS`, `AGENT_AUDIT_RETENTION_DAYS`, `AGENT_AUDIT_FULL_ARGS`, `AGENT_MAX_ACTIVE_RUNS_PER_TENANT`, `AGENT_RUN_MAX_TOKENS`, `AGENT_RUN_MAX_COST_USD`, `AGENT_INTERRUPT_TIMEOUT` |
| kit-mcp (6) | `MCP_GRANT_IDLE_DAYS`, `MCP_GRANT_MAX_DAYS`, `MCP_CALL_RETENTION_DAYS`, `MCP_CALLS_PER_GRANT_PER_MINUTE`, `MCP_CALLS_PER_USER_PER_MINUTE`, `MCP_CALLS_PER_TENANT_PER_MINUTE` |

### The design

**Each package owns a config slice; the app composes them in its own `config.ts`.**

- **`apps/web/src/kit-config/` (new, kit-core):**
  - `build.ts`: `configSlice(shape, refine?)`, `buildConfig({ slices, units })` → `{ schema,
    loadConfig }` (memoised on the env object, as today), `ConfigError`.
  - `core.ts`: `coreConfig(defaults)` (the 60-odd core keys, the four refinements, the helpers),
    and `CoreConfig`. `defaults` carries the app's names (§5): `APP_SLUG`, `APP_NAME`,
    `EMAIL_FROM`.
  - `registry.ts`: `ConfigRegistry` (an interface the app augments, like `DatabaseRegistry`),
    `AppConfig` = the registered type, falling back to `CoreConfig`.
- **`services/ai/config.ts`, `services/agents/config.ts`, `services/mcp/config.ts` (new):**
  `aiConfig`, `agentsConfig`, `mcpConfig` slices and the types `AiConfig = CoreConfig & …`,
  `AgentsConfig = AiConfig & …`, `McpConfig = CoreConfig & …` (each package's slice plus the
  slices of the packages it depends on, exactly like the database views).
- **`apps/web/src/config.ts` (becomes shell)** is a short, visible composition:

  ```ts
  export const { schema: configSchema, loadConfig } = buildConfig({
    slices: [
      coreConfig({ APP_SLUG: 'rocketflare', APP_NAME: 'Rocketflare',
                   EMAIL_FROM: 'Rocketflare <noreply@example.com>' }),
      aiConfig, agentsConfig, mcpConfig,
      appConfig, // this app's own vars, typed
    ] as const,
    units: sharedUnits, // plugin and domain `config` shapes: validated, not typed
  })
  declare module '@/kit-config/registry' {
    interface ConfigRegistry { config: ReturnType<typeof loadConfig> }
  }
  export type { AppConfig } from '@/kit-config/registry'
  export { isIdpManaged, isOidcOnly, … } from '@/kit-config/core' // tests keep `@/config`
  ```

- **Package code imports from kit-core**, never `@/config`: the 107 kit files re-point
  `AppConfig` and the helpers to `@/kit-config/*`. The 7 kit callers of `loadConfig` take the
  loader: `configMiddleware(kit.config)` (`kit.config` already exists), `requestLogger` reads
  `c.get('config')`, `egress.ts` and the replay script take a config argument from their shell
  entries, the test kit gets `kit.config` through the lazy test app (S15's loader).
- **The 130 test files keep `import { loadConfig } from '@/config'`.** Tests are not a package.
- **Package functions take their slice type**, like the database views: a kit-ai function takes
  `AiConfig`, not `AppConfig`. This is done in the same slices as the database retyping (§6),
  file by file. Carriers (`c.get('config')`, job and task contexts, `PluginContext.config`) stay
  `AppConfig`.
- **Plugin and domain `vars`** join at run time through `units`, untyped, as today: a plugin
  parses its own keys with its own shape (`PluginConfig`). A domain's vars may instead be added
  to `appConfig` if the app wants them typed.

### The prototype (throwaway, `s6proto/config.ts`)

Four slices (core, ai, agents, an app slice with `ACME_REGION: z.enum(['eu','us'])`) and one
untyped plugin shape. Results:

- `AppConfig['ACME_REGION']` is `'eu' | 'us'`; the kit keys keep their types.
- The whole config passes into a function taking `AiConfig` with no cast; a core-only config is
  refused there (`@ts-expect-error`).
- A plugin's key is not on `AppConfig` (`@ts-expect-error`), as today.
- **The type must be built per slice, then intersected.** Merging the SHAPES first and inferring
  once widens to an index signature, which is the trap today's `config.ts` casts around:

  ```ts
  type ConfigOf<L extends readonly AnySlice[]> = UnionToIntersection<
    { [I in keyof L]: z.infer<z.ZodObject<L[I]['shape']>> }[number]
  >
  ```

  A slice list is typed with `refine?: (cfg: never, ctx) => void`, so each slice's own typed
  refinement fits.

### Alternatives rejected

- **One schema in kit-core with every key** (today's shape, moved): kit-core would name the AI,
  agents and MCP vars, and an app could not add a typed var without editing a package.
- **Units' shapes typed into `AppConfig`.** Every plugin would need to be in the type, which is
  the composer problem again, for keys only the plugin reads.
- **Config read from a global set at load.** A hidden global.

### What a published plugin sees

Nothing. `PluginConfig` (`@/plugins/api`) is unchanged; plugins never import `@/config` (checked:
none of the published plugins does).

### What a copy sees at replant

`config.ts` becomes a shell file the replant writes. A copy's own changes to the old
`coreConfigSchema` are carried like this:

1. The replant diffs the copy's `coreConfigSchema` keys against the kit release it came from.
2. A key the kit does not have moves, with its schema and comment, into the copy's `appConfig`.
3. A kit key whose default the copy changed: `APP_SLUG`, `APP_NAME` and `EMAIL_FROM` go into
   `coreConfig(defaults)`; any other is listed for a human (it is a `localEdits` entry).
4. A refinement the copy added moves into `appConfig`'s `refine`.

The tomls and `.dev.vars` are untouched: the var names do not change.

### Tests

- Before: pin `loadConfig` over the test env with a snapshot of its keys and defaults
  (`tests/config/config.test.ts` and friends cover parts; add one golden over every key) and the
  four refinements' messages.
- After: the same golden; a type test that `AppConfig` equals the intersection of the slices
  plus `appConfig`; one that a kit-ai function refuses a `CoreConfig`; one that a unit's
  `config` key is validated (a bad value throws `ConfigError`) and absent from the type.

### Baseline lines removed

One: `config.ts -> packages/shared/src/units.ts`. The `config.ts` `SPLIT` entry goes.

---

## 5. Runtime names

§8.8: a package's bytes must not differ between apps. Today the rename writes the app's names
into kit files through nine token classes (`scripts/lib/rename-lib.mjs`: scope, env, domain,
cfgdir, dbuser, snake, kebab, display, bare).

### The fixed strings in kit packages, and what each becomes

| String | Where | Becomes |
|---|---|---|
| `rocketflare.*` span attributes, `SCOPE_NAME = 'rocketflare'` | `observability/genai-attributes.ts`, `otlp-fetch.ts:79`, `recorder.ts`, `agents/decisions.ts:219`, `ai/retrieval.ts:239`, `services/traces.ts:134`, `apps/cli/src/commands/traces.ts:90` | **Fixed kit name.** A wire format read by `rocketflare traces` and by trace backends. |
| `Symbol.for('rocketflare.publicUnit')`, the test kit's `Symbol.for('rocketflare.tests…')` | `domain-switch.ts:71`, testkit | **Fixed.** Process-internal. |
| `APP_ROLE = 'rocketflare_app'` | `db/schema/rls.ts:15` | **Fixed** (decision 13, already decided; the replant renames the role). |
| `STATE_KEY_INFO = 'rocketflare:signed-state:v1'` | `plugins/api/secrets.ts:65` | **Fixed.** An HKDF label. |
| `isPluginId` refuses ids containing `rocketflare` | `src/plugins/types.ts:39` | **Fixed.** The kit's name is reserved in every app. |
| Eval target names `rocketflare-*` | `apps/evals/kit/*` | **Fixed.** They name the kit's targets. |
| `rocketflare_test`, `'Rocketflare Test'` | `tests/mocks/bindings.ts` | **Fixed.** The test database is per checkout already. |
| `JOBS_QUEUE_NAME_PREFIX = 'rocketflare-jobs'` | `services/jobs.ts:25`, `platform/cloudflare/queue.ts` | **The app passes it:** `${cfg.APP_SLUG}-jobs`. It must match the queue the toml names. |
| `API_KEY_PREFIX = 'rocketflare_'`, `API_KEY_PREFIX_LENGTH = 20` | `utils/core/hash.ts:32-34`, called from `auth/api-keys.ts:102` | **The app passes it:** `${snake(APP_SLUG)}_`; the stored `keyPrefix` length becomes `prefix.length + 8`. |
| `APP_NAME` default `'Rocketflare'`, `EMAIL_FROM` default | `config.ts:90,107` | **The app passes them**, as `coreConfig(defaults)` (§4). |
| CLI `ENV_PREFIX = 'ROCKETFLARE'`, `CONFIG_DIR_NAME = '.rocketflare'`, `BIN_NAME` fallback, the `ROCKETFLARE_URL` hints, the message at `commands/agents.ts:343` | `apps/cli/src/{config,package-info,api}.ts` | **The app passes them** from `cli.ts` (shell): `createCli({ names: { bin, envPrefix, configDir } })`. The hints are built from `envPrefix`. |
| UI `APP_NAME = 'Rocketflare'` (fallback before `/api/health` answers) | `ui/hooks/useAppInfo.ts:10` | **Step 7:** the brand passed to `createKitUi`. |
| Theme names `rocketflare-light`, `rocketflare-dark` | `ui/components/ThemeToggle.tsx`, `index.css`, `theme-init.js` | **Step 7, with the CSS split.** Recommend fixed names. |
| Dev accounts `admin@rocketflare.local` | `ui/lib/dev-accounts.ts:28`, the seed | **Step 7** for the UI list; the seed (kit-tools) takes the domain from its shell entry. See open question 4. |
| `.rocketflare.json`, `rocketflare-plugin.json` | kit-tools scripts | **Fixed.** Already preserved names. |
| `ROCKETFLARE_BOOTSTRAP_SKIP`, `ROCKETFLARE_GUARD`, `ROCKETFLARE_UPDATE_CHECK`, `ROCKETFLARE_ALLOW_ROOT` | kit-tools scripts | **Fixed.** Kit tooling switches. |

Already brand-free, no change: cookie names (`__Host-session`, `__Host-oauth_state`, the local
`dev-session-<port>`), the `theme` storage key, the hub headers, every binding name and Durable
Object or Workflow class name. Toml resource names (worker, queues, bucket, workflow) are in the
tomls, which are app files.

### `APP_SLUG`

One new core var, `APP_SLUG`, with **no kit default**: the app's `config.ts` supplies it through
`coreConfig(defaults)`. A missing default would make the queue prefix wrong and every job
unhandled, so `coreConfig` requires it at the type level. The rename writes it in `config.ts`
(shell), where it already writes `APP_NAME`.

### Alternatives rejected

- **Read `.rocketflare.json` at run time.** The Worker would bundle a repository file, and the
  CLI would need to find it on disk.
- **A `kit.names` field.** A second carrier for three strings, when config is carried everywhere
  already.
- **Keep the rename writing package files.** It is what §8.8 removes: a package's bytes would
  differ between apps, so no patch or ledger hash could match.

### What a published plugin sees

Nothing. No plugin reads these names.

### What a copy sees at replant

- `APP_SLUG` goes into `coreConfig(defaults)`, from `.rocketflare.json`.
- API keys already issued keep working: verification hashes the whole key. New keys carry the
  same prefix as before (the copy's slug).
- **Span attributes go from `<slug>.*` to `rocketflare.*`.** Spans recorded before the replant
  no longer match an agent filter in `rocketflare traces`. They age out with span retention
  (`scheduled.ts:174`); no data change. A trace backend's saved queries on `<slug>.name` need
  editing.
- The HKDF label goes from `<slug>:signed-state:v1` to the fixed one, so a signed state issued
  just before the deploy fails verification: an OAuth or SAML round trip in flight at deploy time
  (10 to 30 minutes of validity) has to be started again.
- The eval baselines keyed on `<slug>-*` targets are re-recorded.
- The CLI keeps the copy's env prefix and config directory: `cli.ts` passes them.

### Tests

- A new guard (`tests/config/runtime-names.test.ts`): no kit-package source file contains
  `rocketflare` or `Rocketflare` except on an allowlist of the fixed names above. This is what
  proves §8.8 for these packages. It follows the guard widening, so it covers `packages/kit-*`
  after the move.
- `node scripts/rename.mjs --dry-run` against a scratch clone reports no replacement inside a
  kit-package file except the allowlisted ones (kept as a kit-only test over `rename-lib`).
- Before: pin `isJobsQueue` over `rocketflare-jobs`, `rocketflare-jobs-staging` and a DLQ name,
  and the generated key's prefix and stored `keyPrefix`. After: the same, driven by `APP_SLUG`.

### Baseline lines removed

None: these are names, not imports. The new guard is the measure.

---

## 6. Database typing

### What is there

S13 made the client take the schema. `KitDatabase<S>` (drizzle's database type minus `_`, with
`query` narrowed and `transaction` declared again over the narrow type) exists with a view per
package: the core view is `KitDatabase` (default `S = CoreSchema`), then `AiDatabase`,
`AgentsDatabase`, `McpDatabase` (`db/schema/pkg/*-database.ts`). `Database` is
`SchemaDatabase<RegisteredSchema>`, the app's whole schema. `tests/config/kit-database.test.ts`
proves the app database fits each view, a higher view fits a lower one, a lower one does not fit
a higher one, and `with: { memberships }` on the core view is typed `never`.

**Spreadable relations are done.** `pkg/core-relations.ts`, `pkg/ai-relations.ts` and
`pkg/agents-relations.ts` export relation parts; the shell's `relations.ts` spreads them into the
one `relations()` call per table (`users`, `tenants`, `aiUsage`). MCP declares no relation on a
shared table. Nothing is left for step 6 here except the guard below.

### The size

| Package | Files importing `Database` | Functions whose parameters name `Database` (files) | `db.query.*` uses |
|---|---|---|---|
| kit-core | 44 | 203 (39) | 34 |
| kit-ai | 38 | 145 (32) | 29 |
| kit-agents | 31 | 132 (26) | 11 |
| kit-mcp | 11 | 36 (9) | 0 |
| kit-sdk | 2 | 6 (1) | 5 |
| kit-tools | 3 | 12 (2) | 12 |
| kit-testkit | 9 | 22 (8) | 0 |
| kit-evals | 2 | 4 (2) | 0 |
| **Total** | 140 | **560** (119) | 91 |

No kit source uses `with:`. Only the three `pkg/*-database.ts` files name a view today. There are
24 `tx as unknown as Database` casts in kit source: `tenant-helpers.ts` (2), `invitations.ts`
(5), `admin.ts` (3), `members.ts` (4), `access.ts` (1), `idp-tenancy.ts` (4), `agents/replay.ts`
(2), `mcp/authorization.ts` (3); plus `ai/tools/egress.ts:90` (`new Proxy({} as Database, …)`).

### The design

**Bottom-up, one package per slice.** A function typed with a narrow view cannot pass its
database into a function still typed `Database` (lower into higher fails, which is the point).
So kit-core goes first, then ai, then agents and mcp, then sdk, tools, testkit and evals.

1. **Inward parameters take the narrowest view the function reads.** A kit-core function takes
   `KitDatabase`; a kit-ai one `AiDatabase`; and so on. In the same pass, each function takes its
   config slice type (§4). One file at a time; the change is a type and an import.
2. **Carriers stay `Database`**: `c.get('db')`, `JobContext.db`, `TaskContext.db`,
   `PluginContext.db`, the handle `openDatabase` returns. The app's database fits every view.
3. **Anything handed outward stays `Database`.** A unit hook (`onMembershipEnded`, a visibility
   resource's `setGroups`, an event handler) is code an app or plugin writes against its own
   tables. When the kit holds a narrow transaction and calls such a hook, it widens with ONE named
   function, `asAppDatabase(tx)` (kit-core), instead of a cast at each site. Expected left: the
   hook sites in `admin.ts`, `members.ts`, `idp-tenancy.ts` and `access.ts`. The other casts go,
   because the view's `transaction` hands back the view.
4. **The `with:` rule.** A package may not use `with:` over a relation only the shell declares:
   it compiles and the result is `never`. A guard test (`tests/config/kit-with.test.ts`) fails
   any `with:` in a kit-package `db.query` call unless the relation is in that package's
   relation parts or a lower package's. Today it passes with an empty allowlist.

### The carrier caveat (for Phase B)

In the app program, `Database` is the full schema, so every carrier fits every view. When a
package is compiled ALONE (Phase B's per-package typecheck), `RegisteredSchema` falls back to
`CoreSchema`, so a kit-ai file that reads `c.get('db')` gets a core-only database and cannot pass
it to an `AiDatabase` function. Two ways out, to settle in Phase B:

- **Recommended:** the alone program of each package above core registers that package's view
  in a test-only `declare module` (as the fixture registry does for units). The kit-ai alone
  program then sees `Database = AiDatabase`.
- A typed accessor per package (`aiDb(c)`). It reads as a cast.

Seventeen files read `c.get('db')`: thirteen shell routes, three kit-core files
(`middleware/auth.ts`, `utils/routes/route-helpers.ts`, `services/uploads/service.ts`) and two
kit-sdk files (`plugins/api/identity.ts`, `public.ts`). None is above kit-core in what it reads,
so the caveat does not bite yet.

**Measured after S9d** (every package retyped): it bites in 42 package files above kit-core, and
the recommended registration, one per package (kit-mcp and everything above it registering
`McpConfig & AgentsConfig`, because the configs do not stack), makes every kit package compile.
The lists and the table are in `hybrid-kit-1-0.md` §18 B1.

### Alternatives rejected

- **Retype everything to `KitDatabase<RegisteredSchema>`.** Changes nothing: still the app's
  schema.
- **Top-down (agents first).** Every call into a core function would need a cast until core is
  done.
- **Making carriers narrow.** Every app and plugin `db.query.<own table>` would break.

### What a published plugin sees

Nothing. `Database` on `@/plugins/api` is unchanged; plugin API functions only widen their
parameters, which every caller still satisfies. Each slice runs the published plugins to prove
it, because a function a plugin hands a callback to is the one place a narrowing could reach them.

### What a copy sees at replant

Nothing beyond the package bytes. A copy's own code keeps `Database`.

### Tests

- Before: `kit-database.test.ts` as it is.
- After, per slice: the measure below; the casts gone or replaced by `asAppDatabase`; the
  `with:` guard. The driver conformance suite (`tests/driver/`) is unaffected and runs as always.

### The measure

"Functions in kit packages whose parameters name the full `Database`": **560** today. It may only
shrink. Expected after each slice: core 203 → 0 (560 → 357), ai (357 → 212), agents (212 → 80),
mcp (80 → 44), the rest (44 → 0). A carrier field typed `Database` is not a function parameter
and does not count. The script is added to `scripts/lib/` beside the boundary lint and reported by
`pnpm kit:boundaries` (not a baseline file: a number with a ceiling).

### Baseline lines removed

None. These are types inside packages.

---

## 7. The rest of "Left by step 5"

- **`config.ts`**: §4.
- **The three type imports of the shared plugins barrel** (`apps/cli/src/plugins/types.ts`,
  `apps/web/src/plugins/types.ts`, the example plugin's `tests/config/contracts.test.ts`). Each
  wants only the types and helpers that `plugins/index.ts` re-exports from `./types`
  (`SharedPlugin`, `AgentKeyOf`, `JobTypeOf`, `PromptKeyOf`, `UnitKind`, `DeclaredBy`,
  `pluginNamespace`). They import `@rocketflare/shared/plugins/types` (kit-contracts) instead.
  The example plugin's test may import `@rocketflare/shared/plugins/api` (its declared entry) if
  every name it uses is there; otherwise `plugins/types`. **Three lines removed.**
- **`ui/lib/query-keys.ts -> plugins/index.ts`** (`DeclaredBy`) is step 7's, with the query keys.

---

## 8. Slices

Every slice passes the full `pnpm gate`, `pnpm kit:boundaries` (with the expected baseline), and
installs the published plugins from their tags into a scratch clone, unmodified, and runs
`plugin check`, typecheck and their tests (quoting each `Plugin <id>@<version>` line). A
refactor pins today's behaviour on the base first.

**Flag `ui/**`:** S1 (one message in `ui/pages/documents/`) and S5 (three hooks and components,
the provider and eleven re-pointed imports) touch `apps/web/src/ui/**`, which the thin-pages
slice and step 7 also touch. S1's edit is one string; S5 should run after thin pages merges, or
be folded into step 7.

| Slice | Scope | Files it owns | Depends on | Conflicts with | Baseline after |
|---|---|---|---|---|---|
| **S1. Bare entity types retired** | §3: regex, registry, delete `entity-types.ts`, `.rocketflare.json` manual list, docs, skill, UI message, tests, eval corpus (prefixed, re-baselined), the replant supplement and its kit-only test | `packages/shared/src/ai/knowledge-facts.ts`, `services/knowledge/{registry,entity-types}.ts`, `DocumentFactsPanel.tsx`, knowledge tests, `apps/evals/datasets/kit-only/brightside/*`, docs | — | Thin pages (the panel, one string) | 30 → **29** |
| **S2. Agent directory from the units** | §2: `agentDirectoryOf`, `runAgentRun` default, `app-agents.ts` deleted, three callers | `services/agents/kit-unit.ts`, `api/workflows/agent-run-body.ts`, `plugins/api/{app-agents,emit,agent-runs,index}.ts`, tests | — | S3 (`plugins/api/emit.ts` imports) | 29 → **27** |
| **S3. The contracts object, server side** | §1: `kit/contracts.ts`, `contracts.ts`, composers destructure, `contractsMiddleware`/`contractsOf`, `JobContext`/`TaskContext.contracts`, `jobsWithContracts`/`ValidatedJobs` in `kit.platform` and the test kit, the 10 server and tools runtime consumers, `seed.ts`'s example data to the shell entry, the type tests; re-point the type imports of the 72 server-side kit files (core, ai, agents, sdk, testkit, tools, evals, platform-cloudflare) | `packages/shared/src/{kit/contracts,contracts,jobs,features,permissions,realtime,ai/agents}.ts`, `api/index.ts`, `kit.ts`, `api/types.ts`, `services/jobs.ts`, `queues/jobs.ts`, the listed consumers, `tests/helpers/*`, `scripts/lib/*` | S2 (merge order only) | S2; S6 (same files' imports) | **27** (no line moves: the composers are still kit-contracts) |
| **S4. CLI contracts** | `CommandContext.contracts` set in `cli.ts`; `commands/{agents,features}.ts`; the CLI plugin-barrel type import (§7) | `apps/cli/src/{context,cli}.ts`, `commands/{agents,features}.ts`, `plugins/types.ts`, CLI tests (8 files build contexts) | S3 | — | 27 → **26** |
| **S5. UI contracts** (flag `ui/**`) | `ContractsProvider`/`useContracts()` in kit-ui, fed by `App.tsx`; `WebSocketProvider.tsx`, `useAgents.ts`, `useFeatureFlags.ts`; re-point the 11 kit-ui files' type imports | `ui/` (14 files), `App.tsx`, UI tests | S3; after thin pages | Thin pages, step 7 | **26** |
| **S6. Composers to the shell** | Reclassify the five composers, `ai/agent-timeline.ts`, both barrels; drop their `SPLIT` entries; re-point `example-feature` (2 files) and `src/plugins/types.ts` (§7); `shared-imports.test.ts`; `packages/shared/CLAUDE.md`; a sentence in `docs/plugin-api.md` | `scripts/lib/kit-packages.mjs`, `scripts/kit-boundaries-baseline.txt`, the example plugin, docs | S3, S4, S5 | — | 26 → **19** |
| **S7. The config builder** | §4: `kit-config/{build,core,registry}.ts`, the ai/agents/mcp slices, `config.ts` as composition, re-point the 107 kit files, `configMiddleware(kit.config)`, the 7 `loadConfig` callers, the golden | `apps/web/src/config.ts`, `kit-config/*`, `services/{ai,agents,mcp}/config.ts`, about 110 kit files (imports only), `kit-packages.mjs` | S6 (or rebase over it: both rewrite import lines) | S3, S6, S8 | 19 → **18** |
| **S8. Runtime names** | §5: `APP_SLUG`, the queue prefix, the key prefix, the CLI names through `cli.ts`, the guard and its allowlist, the rename dry-run test, the replant notes | `services/jobs.ts`, `platform/cloudflare/queue.ts`, `utils/core/hash.ts`, `auth/api-keys.ts`, `kit-config/core.ts`, `apps/cli/src/{config,package-info,api,cli}.ts`, a new guard | S7 | S7 (`kit-config/core.ts`) | **18** |
| **S9a. Core retyped** | §6 for kit-core: `KitDatabase` and `CoreConfig` parameters, `asAppDatabase`, casts removed, the `with:` guard, the measure added | kit-core's 39 files | S7 | S9b–d (strictly after) | **18**; measure 560 → 357 |
| **S9b. AI retyped** | The same for kit-ai (`AiDatabase`, `AiConfig`) | kit-ai's 32 files | S9a | — | measure → 212 |
| **S9c. Agents and MCP retyped** | `AgentsDatabase`/`McpDatabase` and their configs | 35 files | S9b | — | measure → 44 |
| **S9d. The rest retyped** | sdk, tools, testkit, evals | 13 files | S9c | — | measure → 0 |

**Order.** S1 and S2 first, in parallel (they share no files). Then S3; S4 and S5 in parallel
after it (S5 waits for thin pages); S6; S7; S8 and S9a in parallel (S8 touches
`kit-config/core.ts`, which S9a does not need to edit); then S9b, S9c, S9d in turn.

---

## 9. Open questions

1. **Does the enqueue validation move into the jobs capability (`ValidatedJobs`), or stay in
   `enqueueJob` with a contracts argument?** Recommend the capability: no call site changes, and
   every implementation (Cloudflare, Rocketpod, the test kit) gets one conformance test. To prove
   in S3 before the rest of the slice.
2. **Does a plugin's UI that parses a composed schema at run time (the sites plugin's
   `bindableAgentListResponseSchema`) keep importing the composer, or read `useContracts()`?**
   Recommend: keep the composer path for 1.0 (it is the app's, stable, and the plugin is copied
   into the app it runs in); add `useContracts` to the plugin UI entry in step 11 and move the
   plugin then.
3. **The facts eval corpus: prefix it, or leave it bypassing composition?** Recommend prefix
   and re-baseline over three runs per side.
4. **Dev account e-mails (`admin@<slug>.local`): a fixed kit domain, or the app's?** Recommend
   the app's, passed to the seed by its shell entry and to the UI through step 7's brand. A fixed
   domain would make every copy's existing dev users stop matching the login buttons.
5. **Theme names: fixed (`rocketflare-light`/`-dark`) or the app's?** Recommend fixed, decided
   in step 7 with the CSS split. A copy's saved `<slug>-light` value then falls back to the OS
   preference once: `theme-init.js` and `ThemeToggle.tsx` already accept only the two known
   names.
6. **Should S9a–d also narrow the sdk's published function parameters?** Recommend yes: widening
   a parameter cannot break a caller, and the plugin run in each slice proves it.

---

## 10. Claims not verified

- ~~The `value_ref` format and the replant `regexp_replace`.~~ Run against a migrated database in
  S1 (§3, §11).
- The line numbers of the `tx as unknown as Database` casts are from a search at `7b047b33`; which
  of them feed a unit hook (and so stay as `asAppDatabase`) is an expectation, not a measurement.
- The function counts in §6 count every function or method signature whose parameter types
  mention `Database` (an AST walk); a function with two such parameters counts once, and a few may
  be carriers' callback types. The per-slice targets are therefore approximate.
- ~~"The demo seed writes no knowledge rows".~~ Run in S1: `seed --demo` on a fresh database
  leaves no row in the three knowledge tables (§11).
- `ValidatedJobs` is not prototyped; the contracts object and the config builder are.
- That `ROCKETFLARE_*` tooling switches and `rocketflare_test` can stay fixed in every copy:
  reasoned, not tried in a renamed scratch copy.
- The cookie module was read only at its names; no other brand-bearing string in it was checked.

---

## 11. As built

(One note per slice, added when it merges.)

### S1. Bare entity types retired (`kit/s6-1-entity-types`)

Built as §3 says, with these differences:

- **The route answers 400, by tightening `entityCardParamSchema.type` to `entityTypeNameSchema`.**
  Before, an unregistered bare type was a 404. Response schemas still read `type` as a plain
  string, so a copy's rows that the replant has not yet renamed still parse.
- **More places named the bare type than §3 listed:** `SETUP.md` (the knowledge-facts setup step),
  `scripts/lib/kit-packages.mjs` (three entries: two `!` exclusions in `kit-ai` and the shell
  entry), the `knowledge_entities` schema comments, `knowledge/types.ts`, and the `lookup_facts`
  tool's description of `type` (it offered `"customer"` as an example, which now matches nothing;
  it says `"sales.customer"`). The registration example in `entity-types.ts`'s header moved to
  `knowledge/types.ts`, as a domain's.
- **Registry messages say `unit <id>`** where they said `plugin <id>` or `the app`: domains are
  units too.
- **Tests use the fixture prefix `crm.`**, not `example-feature.`: the knowledge tests register
  through `overrideKnowledgeEntityTypesForTests` or insert rows directly, and a kit test should not
  borrow an example's id (a copy deletes the examples). `kit-makeup`'s assertion is gone.
- **The facts eval corpus** is prefixed `example-sales.` in `corpusEntityTypes`, the three answer
  keys (329 lines) and the unit tests; a new unit test checks every type the answer keys use is a
  registered corpus type. The baselines hold scores only, so nothing in them changed. A real
  re-baseline (three runs per side) is owed: the extraction prompt now shows prefixed type names.
- **The supplement:** five statements per type, one transaction, generated and tested (§3). The
  design's SQL held except the `value_ref` `WHERE` (§3). Also checked against the code: a
  judgement's `value_a`/`value_b` never hold an entity reference (a fact with a `value_ref` is
  never judged as text), `possible_matches` holds ids and labels only, and activity metadata holds
  no type, so five places is all. Chat transcripts, run events and spans keep the old name as
  history; their entity links open on a 400.
- **Seed:** `pnpm seed --demo` on a fresh `pgvector/pgvector:pg17` database: 0 rows in
  `knowledge_entities`, `knowledge_facts` and `knowledge_value_judgements`, and no tool call or
  run event names an entity type. The kit ships no bare-type data.
- Baseline 29 → 28 (the integration branch had already lost one line to thin pages).

### S2. Agent directory from the units (`kit/s6-2-agent-directory`)

Built as §2 says: `createKitAgentsUnit(agents)` stores the directory on the unit, and
`agentDirectoryOf(units)` (in `services/agents/kit-unit.ts`) finds the `kit:agents` unit and
returns it, or throws `AgentDirectoryMissingError`. `runAgentRun`'s default uses it,
`app-agents.ts` is deleted, `kit.ts` passes nothing new, and every `@/plugins/api` export keeps
its name and signature (`node scripts/plugin-api-doc.mjs`: up to date). Where it differed:

- **One of the three callers had no unit list.** `agent-runs.ts:190` is `listBindableAgents(event)`,
  a zero-context member, not a context method. It moved into the shell barrel
  (`plugins/api/index.ts`) with the same name and signature, beside `listAgents()`.
- **The shell barrel reads the registry at call time, not "directly".** A static import of
  `registry.ts` from `plugins/api/index.ts` puts the server barrel on `@/plugins/api`'s load path
  (`plugin-api-load-order.test.ts`). `appAgentDirectory()` there does the dynamic import
  `app-agents.ts` did. It serves `listAgents()`, `listBindableAgents()` and a hand-built agent
  context's loop admission. `agentDirectoryOf(appUnits())` was rejected: it throws before the app
  is assembled, where the registry read does not.
- **`agent-runs.ts` and `emit.ts` import `kit-unit.ts` at call time**, as they already import
  `runs.ts` and `triggers.ts`: `kit-unit.ts` imports both statically.
- **The unit's field is `agentDirectory`, not `agents`.** A plugin's or domain's unit has an
  `agents` record of definitions. `agentDirectoryOf` matches the id and the field, so a stand-in
  with the agents unit's id and no directory also throws. The unit is typed `KitAgentsUnit`
  (`CoreUnit` plus the field); `CoreUnit` is unchanged.
- **The default's position matters.** In `runAgentRun`'s destructuring, `agents` moved after
  `units`: a default may only read the bindings to its left (a TDZ error otherwise).
- **A fourth caller:** `@testkit/integration` `runAgent` (`tests/helpers/agent-runs.ts`) defaulted
  through `app-agents.ts`. It now reads `agentDirectoryOf(testHost.units)`.
- **The follow-up trigger is not on this path.** Its subscribers close over the directory the
  unit was built with (`agentTriggerSubscribers(agents)`), as before.
- **The risk did not occur.** With the change, the api suite hit `AgentDirectoryMissingError`
  nowhere. Every `@testkit/unit` builder, `deliverEvents` and `runCron` already pass
  `testHost.units` (= `kit.units`). The one kit test that builds contexts over `units: []`
  (`plugin-context-platform.test.ts`) starts no run. Behaviour that changed: a context built by hand
  over a unit list of its own that then starts a run now throws; before, it found the app's agents
  through the registry.
- **`AgentKey`:** the change does not touch it (`AgentDirectory.get` took `string` before and
  after). `tests/config/agent-key-typing.test.ts` pins it: it fails to compile when `AgentKey` is
  `string` (tried).
- **Pins, written and passing on the base first:** `tests/api/agent-directory-paths.test.ts` (the
  route, a job's and an event context's `startAgentRun`, `startBoundAgent`, the follow-up trigger,
  the Workflow class handed no agents, `listAgents`, `listBindableAgents`, the test kit's
  `runAgent`, for a fixture plugin agent) and one case in `tests/example-sales/api/` (the domain's
  agents from the catalogue and a job). The domain test cannot reach the Workflow class: the
  boundary check allows a domain's tests only the declared entries. The real run covered that
  path.
- **Mutations** (three files: the pins, the example-sales test, `agent-directory.test.ts`). Each
  was caught: `agentDirectoryOf` answers an empty directory (13 tests fail); reads `units[0]` (14);
  drops plugin and domain agents (13); answers an empty directory for a list without the unit (1:
  the named-error case); matches the id only (1); the unit carries another directory (13);
  `runAgentRun`'s default is empty (1: the Workflow pin); a context's `startAgentRun` reads an
  empty directory (4); `startBoundAgent` does (1); the barrel's registry read is empty (3); the
  test kit's `runAgent` default is empty (7).
- **Real run:** `wrangler dev` with `DEV_WORKERS_AI=off` on its own database, `pnpm seed --demo`.
  The qualify agent runs through the resolver, so it needs a configured chat model even though it
  calls none. A tenant `openai_compatible` row pointing at a closed local port was enough (it
  needs `OAUTH_ENCRYPTION_KEY`). `POST /api/agents/runs` started the run (`domain: example-sales`);
  it settled `succeeded` through the Workflow, and its follow-up started from
  `kit.agent-run.settled` and settled `succeeded`. The log names no `AgentDirectoryMissingError`.
  Not run under wrangler: a plugin's `ctx.startAgentRun` (no example calls it). `build:api`
  bundles its dynamic import.
- **Plugins**, from their tags into a scratch clone of the branch: analytics 3.17.0,
  web-knowledge 3.17.0, inbox, connectors and guide 3.16.0, and the two commercial plugins.
  `plugin check`, typecheck and every plugin's api, ui and config tests pass. The full web suite
  fails only the six known kit-only tests. Only the commercial sites plugin's tests start or list
  agents.
- Baseline 29 → 27 on the branch (26 with S1 merged in).

### S3. The contracts object, server side (`kit/s6-3-contracts-server`)

Built as §1 says: `buildKitContracts(units)` in `kit/contracts.ts` (with `KitContractsFrom<U>`,
the registered `KitContracts`, and `KitContractsSlice<K>`, which always carries `units`), the
composers destructure from one `contracts` object and keep every export name and path, the
server hands it on as `kit.contracts`, and every enqueue validates through the producer.
Where it differed:

- **The enqueue design held (§9 q1).** `jobsWithContracts(queue, contracts.jobs)` returns a
  `ValidatedJobs`; `Platform.jobs` is typed `ValidatedJobs | null`; `kit.platform`, the test
  kit's `testPlatform(env)` and `RecordingJobsQueue` apply it, so no enqueue call site changed.
  The pin (`tests/config/enqueue-behaviour.test.ts`, written and passing on the base first) passed
  unchanged apart from its imports. Details that the design did not settle:
  - One parse per send. `buildJobEnvelope` now only stamps, and `enqueueJob`/`enqueueJobs` leave
    validation to the producer. `send` forwards the parsed value (a stray key is stripped, as
    before) and returns it. A batch is parsed whole before any of it is sent, then sent in chunks
    of 100, each message keeping its delay; the chunking moved from `enqueueJobs` into the
    producer.
  - `Platform` is generic, `Platform<Jobs extends JobsQueue = ValidatedJobs>`. `cloudflarePlatform`
    returns `Platform<JobsQueue>` (the raw binding) and `platformWithContracts` turns it into a
    `Platform`, so a runtime cannot hand kit code an unvalidated producer by accident (a type
    test pins that). Rocketpod's platform must make the same change.
  - `testPlatform` moved from `tests/mocks/bindings.ts` (platform-cloudflare) to
    `tests/helpers/platform.ts` (testkit): it is `kit.platform` over the test env, which a mock may
    not import. 86 test and eval imports were re-pointed.
  - `RecordingJobsQueue`'s constructor takes the job contracts (a value or a thunk); the testkit
    subclass defaults to the app's. This grows `@testkit/unit`'s surface.
  - The example agents enqueue through `ctx.platform.jobs`, not `env.JOBS_QUEUE`.
- **The contracts object is built in `units.ts`, not `contracts.ts`.** `contracts.ts` importing
  `units.ts` while the composers (imported by `units.ts`'s consumers) import `contracts.ts` was a
  cycle; `contracts.ts` re-exports it. It is not in the `index.ts` barrel. `contracts.ts` is
  classified with the shell (`kit-packages.mjs`), and `units.mjs`'s `KIT_ROOT_NAMES` gained
  `contracts`.
- **The features path was far wider than "10 consumers".** The 10 runtime consumers the design
  counted were right (`survey`: 25 server-side files imported a composer for a value; 15 of
  those imported only uncomposed constants such as `isRunActive`, re-pointed to `kit/agents`), but
  `FEATURE_FLAGS` is read at the bottom of a deep chain: `resolveFeatures` ← `memberAbility`,
  `runRequester`, `tenantFeatures`, `newTenantFeatures` ← `createTenantForUser` ← every sign-in
  path, the IdP tenancy, access-request approval, MCP caller resolution, knowledge extraction and
  contextualising, ingest and the agent runtime. `contracts` was threaded beside `units` (next
  positional argument, or a field next to it) through about 110 `src` files. The alternative,
  reading `kit.contracts` inside `features.ts`, would have been a kit-core import of the app.
- **Carriers.** `contractsMiddleware(kit.contracts)` mounts after `unitsMiddleware`; `contractsOf(c)`
  throws `ContractsNotMountedError` on a router without it, as `unitsOf` does (a missing registry
  would silently switch every flag off). `CoreHost`, `JobContext`, `TaskContext`,
  `JobsConsumerDeps` (the consumer's envelope schema comes from `deps.contracts.jobs`),
  `AgentContext`, `AgentToolContext`, `AgentRunDeps`, `WorkflowInvocation` and `PluginContext`
  carry `contracts`. The tools scripts (seed, agent replay, tool egress) take it from their shell
  entry; `SeedApp` also takes `exampleAgents`, the demo's schemas, so `scripts/lib/seed.ts` names
  no app contract.
- **Published hand-built contexts keep compiling.** On the published `AgentToolContext` (what a
  plugin's `tools(ctx)` builder is typed with) `contracts` is optional and deprecated, as
  `platform` and `units` are; `toolCtx`, `agentCtx`, `withHost` and `withHostUnits` in
  `@/plugins/api` default it to the app's. The kit's own types require it. `PluginContext.contracts`
  is a new required member (`docs/plugin-surface.json` grew by it; nothing removed); no published
  plugin builds a `PluginContext` literal (checked by the install run below, not by search).
- **`listFeatureFlagRows` no longer filters to known keys.** A row whose key no unit declares is
  inert in the evaluator, as the design already said of orphaned rows.
- **Type imports.** 69 server-side kit files had their composer type imports re-pointed to
  `@rocketflare/shared/kit/<module>` (66 by a throwaway AST script, 3 re-exports by hand), in
  core, ai, agents, sdk, testkit, evals and platform-cloudflare, plus the files touched while
  threading. After it, no server-side kit file imports a composer (`kit:boundaries` survey; the
  remaining importers are 17 kit-ui files and 2 CLI commands, S4 and S5). `src/plugins/types.ts`
  was among them, a re-point §8 gave to S6.
- **Type equalities** (`tests/config/contracts-object.test.ts`, `packages/shared/type-tests/`):
  `JobType`/`JobEnvelope`/`JobInput`, `FeatureName`, `Subjects` and `AgentKey` from the composers
  equal the `kit/*` registered types and the `…From<typeof CONTRACT_UNITS>` types, each exact
  union (never `string`); the contracts object's members are the composers' runtime values
  (`toBe`). The compiler also refuses a core-only contracts object where the app's slice is
  expected (`contracts-carrier.test.ts` has to cast it).
- **Pins and tests.** `tests/kit-only/contracts-composition.test.ts` (the closed sets, their order
  and the schemas' members, against a fixture written on the base); `platform-jobs.test.ts`
  (each producer refuses an outsider envelope, singly and in a batch, nothing sent; parsed value
  sent; chunks `[100, 50]`; one parse); `contracts-carrier.test.ts` (the middleware and its throw,
  the test kit's contracts, three consumers answering from the contracts handed);
  `jobs-consumer.test.ts` (a unit's job parsed with the contracts handed reaches its handler);
  `plugin-hand-built-contexts.test.ts` (a hand-built tool context and `memberCan` read the app's
  flags). `units-readers-before.json` gained one `ALL /*` row: the new middleware.
- **Mutations**, each reverted. All 13 were caught; four needed a new test after the first run
  (M5, M7, M8, M13):

  | Mutation | Caught by |
  |---|---|
  | M1 `send` forwards the body unparsed | 14 config tests (enqueue pin, platform-jobs) |
  | M2 `sendBatch` skips the parse | 6 config tests |
  | M3 contracts built from a subset of the units | contracts-carrier (3), contracts-composition (2) |
  | M4 `kit.platform` hands out the raw transport | platform-jobs (4) |
  | M5 the consumer parses with a core-only envelope schema | jobs-consumer (1) |
  | M6 `RecordingJobsQueue` sends without the contracts | platform-jobs (1) |
  | M7 `toolCtx`'s fallback gives core-only contracts | plugin-hand-built-contexts (1) |
  | M8 `withHost`'s fallback gives core-only contracts | plugin-hand-built-contexts (1) |
  | M9 `resolveFeatures` reads an empty registry | contracts-carrier (1), feature-flags (5) |
  | M10 the tool-egress stub lists no features | contracts-carrier (1), tool-egress (1) |
  | M11 `requireFeatureKey` ignores the contracts | contracts-carrier (1), feature-flags, admin-console-rules |
  | M12 `contractsMiddleware` not mounted | auth-session and feature-flags (26) |
  | M13 the test host hands core-only contracts | contracts-carrier (1) |

- **Real run** (merged with the model-free-run fix): `wrangler dev` with `DEV_WORKERS_AI=off` on
  its own `pgvector/pgvector:pg17`, `pnpm seed --demo` (the example flags set through
  `kit.contracts`). `/api/features` answered `mcp`, `example-hr`, `example-sales`; an invitation
  enqueued `email.send` and the consumer ran it (`jobs: done`); the `16 * * * *` and `0 4 * * *`
  ticks completed every task; the example qualify agent, with NO AI config at all, settled
  `succeeded`; a `/ws` socket received the run's and the lead's `entity.changed` nudges. No
  `ERROR` or `ZodError` in the log. `pnpm web build:ui` and the CLI build pass.
- Baselines unchanged: `kit:boundaries` 26 edges, 0 binding reads, 1 context; `kit:thin-pages`
  1 of 79 (no line moves in S3, as §8 says).
- **Plugins**, from their tags into a scratch clone of the branch (merged with the model-free-run
  fix): analytics 3.17.0, web-knowledge 3.17.0, inbox, connectors and guide 3.16.0, and the two
  commercial plugins. `plugin check` (8 plugins), typecheck, and every plugin's api, ui and config
  tests pass, the commercial sites plugin's agent tests included. The full web suite failed the
  six known kit-only tests and one more of this slice's own: `tests/driver/identity.test.ts`
  builds a bare Hono context with `units` and no `contracts` (the driver project, which I had not
  run before). Fixed in the test; the driver suite and every plugin's tests were re-run on that
  final commit and pass.
- **Left for later slices:** the CLI (2 commands) and kit-ui (17 files) still import composers
  (S4, S5). No CLI or UI file was touched.

### S4. CLI contracts (`kit/s6-4-cli-contracts`)

Built as §1 and §8 say: `CommandContext.contracts` (the app's `KitContracts`) is set by `cli.ts`,
which imports `contracts` from `@rocketflare/shared/contracts` and passes it to `createContext`;
`commands/agents.ts` and `commands/features.ts` read `ctx.contracts` through a parameter typed
`KitContractsSlice<'agents'>` / `KitContractsSlice<'features'>`; `plugins/types.ts` imports
`SharedPlugin` from `@rocketflare/shared/plugins/types`. Where it differed:

- **"8 CLI test files build contexts" is one builder.** Seven test files (`agents`,
  `agents-audit`, `commands`, `evals`, `knowledge`, `traces`, `output`) get a context from ONE
  helper, `testContext` in `tests/helpers.ts`; no test calls `createContext` or writes a context
  literal. Only the helper changed: it fills `contracts` with the app's, or the `contracts` option.
- **`createContext` requires `contracts`.** kit-cli cannot default it (that would import the app),
  so `ContextOptions.contracts` is required and the parameter lost its `= {}`. `createContext` is
  not on the plugin entry; `ContextOptions` and `CommandContext` are, as names only
  (`docs/plugin-surface.json` records no members of either): `node scripts/plugin-api-doc.mjs`
  says up to date, 848 members, nothing added or removed. What a plugin command receives grew by
  one member. A plugin test that writes a `CommandContext` literal without a cast would not
  compile; the commercial sites plugin's two do, with `as unknown as` (unaffected, and the plugin
  run below passes).
- **The commands read through a function, not a narrowed context type.** `agentContracts(ctx.contracts)`
  / `featureContracts(...)` take the slice; the run functions keep `(ctx: CommandContext, …)`,
  because `requireClient` takes the whole context and the published command shape stays as it
  was. `agents runs list`'s paginated schema is built per call (it was a module constant over the
  composer).
- **The non-composed agent names** (`AGENT_RUN_BATCH_MAX`, `parseRunSubject`, `RunSubject`,
  `AgentRunBatchItem`, `CreateAgentRunBatchResponse`) come from `@rocketflare/shared/kit/agents`.
  `ai/governance` (the inventory) is not a composer and stays.
- **The placement assertion.** S3 added no file-scan test for "no server-side kit file imports a
  composer" (its claim came from a survey). `tests/kit-only/kit-boundaries.test.ts` now has both:
  no kit-cli file imports a composer, their re-exports, the contracts object, a unit list, the
  domain list, the plugin barrel or the example agents; and no kit file outside kit-ui and
  kit-contracts imports a composer, a re-export or the contracts object. The second catches a
  regression `pnpm kit:boundaries` cannot: a composer is still kit-contracts, so importing one is
  no crossing (M5 below: the lint said ok, the test failed).
- **Pins, written and passing on the base first** (`f24664fb`): `tests/contracts-paths.test.ts`
  (features list and agents run/list/inspect/inventory over a fixture plugin's and a fixture
  domain's agents and flags, registered through the plugin barrel and the domain list; an unknown
  agent refused by the server, exit 1; an undeclared agent or flag in a response, invalid
  response, exit 1) and `tests/entry.test.ts` (the entry run as a process under tsx against a
  local `node:http` server: `features list` and `agents list` accept every flag and agent the
  app's units add, read from the contracts at run time so no example is named; an undeclared flag
  is exit 1). The `features` command had no test before. Added with the change:
  `tests/contracts-context.test.ts` (a context carrying contracts with one unit more than the app,
  built without a mock, makes five commands accept that unit's key; the app's contracts make them
  refuse it; `createContext` carries what it is handed).
- **Mutations**, each reverted (whole CLI suite, and the kit-only boundary test where named):

  | Mutation | Caught by |
  |---|---|
  | M1 `cli.ts` passes core-only contracts | entry (1) |
  | M2 `createContext` drops the contracts | contracts-context (1), entry (2) |
  | M3 `features` ignores the context: core-only contracts | contracts-paths (2), contracts-context (1), entry (1) |
  | M4 `features` parses with no schema | contracts-paths (1), contracts-context (1), entry (1) |
  | M5 `features` imports the composer again | contracts-context (1); kit-only boundary (2); `kit:boundaries` ok |
  | M6 `agents` ignores the context: core-only contracts | 17 (agents, contracts-paths, contracts-context, entry) |
  | M7 `agents` imports the app's object instead of the context's | contracts-context (4); kit-only boundary (3); `kit:boundaries` fails |
  | M8 `agents runs list` parses with core-only contracts | contracts-context (1), agents (2) |
  | M9 `agents inspect` parses with core-only contracts | contracts-paths (1), contracts-context (1), agents (3) |
  | M10 `plugins/types.ts` imports the barrel again | kit-only boundary (2); `kit:boundaries` fails; no CLI test (a type import) |

- **Real run:** `pnpm --filter @rocketflare/cli build`, then `node apps/cli/dist/cli.js` against
  `node scripts/wrangler-dev.mjs --port 38741` (`DEV_WORKERS_AI=off`, its own
  `pgvector/pgvector:pg17` on 55741, `db:migrate`, `pnpm seed --demo`, the seed's key in
  `ROCKETFLARE_API_KEY`): `whoami` (key shown as a prefix), `features list` (the core flags, the
  example plugin's and both example domains'), `agents inventory` (core, the example plugin and
  both domains), `agents list`, `agents run example-sales.qualify-lead --input` (queued, then
  `succeeded` with no AI provider), `agents inspect <runId>` (`domain example-sales`, four
  events), `agents runs list --domain example-sales`; all exit 0. `agents run nobody.agent` is
  exit 1 with the server's message, which reads "Invalid json" for an unknown key (unchanged by
  this slice; a confusing message, noted). No `ERROR` or `ZodError` in the wrangler log.
- Baseline 26 → **25** (`kit:boundaries --update`, the one line removed); `kit:thin-pages` ok.
- **Plugins**, unmodified, from their tags into a scratch clone of the branch (merged with
  `kit/1.0-phase-a` at `b30658a3`), installed as `kit.yml`'s plugins job does (`plugin add …
  --subdir plugins/<id> --apply --allow-dirty`, then `db:generate --name plugin-<id>-<version>`).
  The plans' lines: `analytics@3.17.0`, `web-knowledge@3.17.0`, `inbox@3.16.0`,
  `connectors@3.16.0`, `guide@3.16.0` (public, from the repository URL), `sites@0.13.1`,
  `sso@0.11.0` (commercial, from the local checkout at their tags). `plugin check`: 8 plugins
  check out. Typecheck (every package, the CLI included), the CLI suite (124) and the CLI build
  pass with all of them installed. Every plugin's own config, api and ui tests pass (connectors
  has no config tests, inbox no ui tests). Not run there: the whole web suite with them
  installed.

### S7. The config builder (`kit/s6-7-config-builder`)

Built as §4 says: `kit-config/{build,core,registry,vars}.ts`, the `aiConfig` (13 keys),
`agentsConfig` (7) and `mcpConfig` (6) slices in `services/{ai,agents,mcp}/config.ts`, kit-core's
60 keys and its four refinements in `coreConfig({ APP_NAME, EMAIL_FROM })`, and `src/config.ts`
(now shell) as the composition `buildConfig({ slices: [core, ai, agents, mcp, appConfig], units:
sharedUnits })`, re-exporting every name it exported before, so the tests and scripts keep
`@/config`. Measured before: 239 files imported `config.ts` (kit packages 103: kit-core 45, kit-ai
20, kit-agents 16, kit-mcp 7, kit-testkit 6, platform-cloudflare 3, kit-sdk 3, kit-evals 2,
kit-tools 1; shell 3; tests 132). After (and after merging `kit/1.0-phase-a`): 145, none of them a
kit package file (shell 4: `env.ts`, `kit.ts`, `plugins/api/index.ts`, `units/sso.ts`; tests 141).
Where it differed:

- **`ConfigRegistry` is filled in `src/env.ts`, not `config.ts`.** Every program loads `env.ts`
  (the Worker, the scripts, the test kit, the evals), so a kit file typed against `AppConfig`
  sees the app's type whatever it imports first; declared in `config.ts` it held only where
  `config.ts` was in the program.
- **`requestLogger` takes the loader** (`requestLogger(kit.config)`), as `configMiddleware` does:
  it runs before the config middleware (a config failure must be logged with a request id), so
  `c.get('config')` is not there yet. `ConfigLoader = (env: unknown) => AppConfig` is new in
  `platform/host.ts`.
- **Two loader threads the design did not list.** `stubToolContext(units, contracts, loadConfig)`
  (the tool gate's stub context built its config from the app's) and so `buildInventory` takes
  `ctx` or `loadConfig` (a union type: one of the two). `ToolEgressApp.config` and
  `ReplayApp.config` are new; their entries pass `kit.config`. `kit.config` is `loadConfig` itself
  (pinned in `config-builder.test.ts`).
- **The test kit reads the loader through the lazy test app** (`testApp().kit.config(env)`), and
  `testStorage` moved from `tests/mocks/bindings.ts` to `tests/helpers/platform.ts` with it: a file
  calling it while it loads now fails ("read before it loaded"), so two api tests build storage in
  `beforeAll`. The eval kit's `evalConfig` does the same.
- **Kit files re-pointed: 104** (the design said 107; three had gone by the time S7 started, one
  was added by the `testStorage` move). `AppConfig` from `kit-config/registry`, the helpers from
  `kit-config/core`, `ConfigError` from `kit-config/build`. No file under `apps/web/src/ui/**` was
  touched.
- **Helpers are typed `CoreConfig`** (they read only core keys), so a narrower config fits them
  already; they return what they did.
- **Two slices declaring one key is an error** (`ConfigSliceCollisionError`, at load). A unit's
  key replacing a slice key is kept, as the single schema allowed it (pinned).
- **Order.** An env invalid in several slices' keys lists its issues slice by slice, and the
  parsed object's keys come core first, then ai, agents, mcp, the units'. Same issues, same
  messages, same values; the golden compares cross-slice issue order sorted and says why.
- **`APP_SLUG` is not added**: it is S8's (§5), which adds it to `coreConfig`'s defaults.
- **An empty slice** (`appConfig = configSlice({})`) infers as `object`, not zod's
  `{ [k: string]: never }`, which would have put an index signature on `AppConfig`.

**The golden** (`tests/kit-only/config-golden.test.ts`, its fixture recorded on the base with
`RECORD_CONFIG_GOLDEN=1` before any change and unchanged after): the 90 keys of the schema (86
core plus the fixture units'), each key valid, blank, invalid (exact path and message) and alone;
the tomls' `[vars]` (both, with and without `DATABASE_URL`), `.env.test`, an empty env, a
non-object, APP_ENV variants, the four refinements, the derived helpers, unknown vars (stripped),
a fixture plugin's and a fixture domain's `config` (required, defaulted, refined), several invalid
keys at once, and the memo. It also fails if a key named in CLAUDE.md's "Config model" is not
covered. **Type pins**: `tests/kit-only/config-type.test.ts` holds `AppConfig` equal, member for
member (86, no index signature), to the type the compiler printed on the base;
`tests/kit-only/config-slices.test.ts` holds each slice's exact key union, by type and at run
time, and the slices disjoint; `tests/config/config-builder.test.ts` holds the builder over
fixture slices, `AppConfig` = the registered type = `ComposedConfig` = the slices intersected, and
that `AiConfig`, `AgentsConfig` and `McpConfig` refuse a lower config. A kit-only test in
`kit-boundaries.test.ts` fails a kit package file importing the shell `config.ts`.

**Mutations**, each reverted (typecheck; the golden, slices and boundary kit-only tests; the
builder and env-schema config tests):

| Mutation | tsc | Caught by |
|---|---|---|
| M1 the ai slice dropped from the composition | 65 errors | golden, builder |
| M2 a slice default changed (`AGENT_MAX_TURNS` 30 → 31) | clean | golden, builder |
| M3 the app default changed (`APP_NAME`) | clean | golden, env-schema |
| M4 the builder skips refinements | clean | golden, builder, env-schema |
| M5 one core refinement skipped (`neon` needs `DATABASE_URL`) | clean | golden |
| M6 the units' config not merged | clean | golden, builder |
| M7 the units merged before the slices | clean | golden, builder |
| M8 the slices in reverse order | clean | builder (refinement order); the golden passes, by design (no cross-slice refinement; cross-slice order compared sorted) |
| M9 no memo | 1 error | golden, builder, env-schema |
| M10 the `ConfigError` message format | clean | golden |
| M11 a blank var no longer trimmed | clean | golden, env-schema |
| M12 the type built from merged shapes | 151 errors | the compiler only |
| M13 a kit file imports the shell `config.ts` again | clean | kit-only boundary (2) |
| M14 an AI key moved to the core slice | 2 errors | kit-only slices |
| M15 `kit.config` wrapping `loadConfig` | 1 error | builder (the pin added for it) |

- **Baseline 25 → 24 at the slice** (the `config.ts -> units.ts` line; the `config.ts` `SPLIT`
  entry removed; `kit-config/**` is kit-core, `services/ai/config.ts` is kit-ai's `spend`
  context). `kit/1.0-phase-a` has since gone to 18 (its other slices' removals); merged, this
  branch has 17, and the diff against it is exactly that one line. `kit:thin-pages` ok.
- **Left for S9:** every package function still takes the whole `AppConfig`. Each is retyped to
  its package's slice type (`CoreConfig`, `AiConfig`, `AgentsConfig`, `McpConfig`) with the
  database retyping, file by file; the carriers (`c.get('config')`, job and task contexts,
  `PluginContext.config`, `ConfigLoader`) stay `AppConfig`.
- **Real run:** its own `pgvector/pgvector:pg17` on 55871, `db:migrate`, `pnpm seed --demo`,
  `node scripts/wrangler-dev.mjs --port 38871` (`DEV_WORKERS_AI=off`): `/api/health` gives the
  name, tagline and login art from config; dev sign-in; `/api/features` lists the core flags, the
  example plugin's and both domains'; `example-sales.qualify-lead` ran to `succeeded` (score 80);
  two cron ticks ran every task ok (`16 * * * *`: `sweepLostRuns`, `sendReminders`; `0 4 * * *`:
  the seven prunes). With `LOG_LEVEL=loud` in `.dev.vars` the branch and the base (a clone of
  `kit/1.0-phase-a` with the same `.dev.vars`) answer 500 with the same logged message, byte for
  byte. Both `wrangler deploy --dry-run` configs bundle (5525.50 KiB).
- The plugin surface is unchanged (`plugin-api-doc.mjs`: up to date, 848 members); plugins never
  import `config.ts`.
- **Plugins**, unmodified, from their tags into a scratch clone of the branch after merging
  `kit/1.0-phase-a`, installed as `kit.yml`'s plugins job does (`plugin add … --subdir
  plugins/<id> --apply --allow-dirty`, then `db:generate --name plugin-<id>-<version>`): the
  lines `analytics@3.17.0`, `web-knowledge@3.17.0`, `inbox@3.16.0`, `connectors@3.16.0`,
  `guide@3.16.0` (public), `sites@0.13.1`, `sso@0.11.0` (commercial, the local checkout at its
  tags). `plugin check`: 8 plugins check out (with a note that web-knowledge's tools are read
  statically because its builder reads the database, which the stub context refuses; that code
  path is unchanged by this slice). Typecheck passes; every plugin's own config, api and ui tests
  pass (connectors has no config tests, inbox no ui tests; sites skips 8 of its own config tests); the
  driver suite passes (20). Not run there: the whole web suite with them installed.

### S9a. Core retyped (`kit/s6-9a-core-retyped`)

**The measure first** (`scripts/lib/kit-wide-params.mjs`, kit-only, reported by `pnpm
kit:boundaries` with ceilings per package that may only fall; `tests/kit-only/kit-wide-params.test.ts`).
It counts functions WITH A BODY whose parameter annotations name `Database` or `AppConfig` (bound by
import), once per function; a type-level signature (an interface method, a function type, an
overload) is not counted: it is a contract other code implements, and a hook handed the app's
database stays `Database` by design. Measured on the base, before any retyping: **`Database` 535**
(kit-core 190, kit-ai 144, kit-agents 129, kit-mcp 36, kit-tools 10, kit-testkit 22, kit-evals 4;
kit-sdk 0, its two `db: Database` are carrier fields) and **`AppConfig` 194** (kit-core 84, kit-ai
48, kit-agents 26, kit-mcp 25, kit-platform-cloudflare 6, kit-tools 1, kit-testkit 1, kit-evals 3).
§6 said 560 (kit-core 203) because its walk counted signatures too. After: **`Database` 345,
`AppConfig` 110; kit-core 0 and 0**, every other package unchanged. Per commit the kit-core
ceilings went 190/84 → 129/51 → 89/41 → 29/6 → 0/0.

Built as §6 says, with these differences:

- **The whole of kit-core's 54 files with a wide parameter, no file left.** Parameters take
  `KitDatabase` and `CoreConfig` (`Pick<CoreConfig, …>` where the type already picked:
  `CookieScopeConfig`, `IdpTenancyConfig`). Kit-core's own INPUT objects narrowed too, though the
  measure does not count them: `MagicLinkDeps`, `OAuthCallbackDeps`, `ActivityReadScope`,
  `AdminConsoleScope` (and its config scope), `ApiKeyAdminScope`, `GroupAdminScope`,
  `InvitationAdminScope`, `InvitationWriteDeps`, `MemberListScope`, `InboxScope`,
  `TenantAdminScope`, `DomainGrantAdminScope`, `ProfileScope`, `PreferencesScope`, the OAuth
  `ProviderDefinition` and `ProfileContext`. Kept wide because the kit hands them OUT:
  `HomeContext` (kit-ai's and kit-agents' home sections read it; narrowing it broke them, which
  is how it was found), `PublicCaller` (an app domain's public function reads `caller.db`), the
  route contexts, `TaskContext`, `JobContext`, and every hook and plugin type.
- **A config widening too: `asAppConfig`** (`kit-config/registry.ts`), beside `asAppDatabase`
  (`db/client.ts`). §6 named only the database one; the config is handed outward the same way (a
  unit's `deploymentFeatures`, a plugin's `loginMethods` and `ssoPolicy` context, a public
  site's `hosts`, `csp`, `cache.generation` and `generationMaxAgeSeconds`), and keeping those
  functions on `AppConfig` would have spread `AppConfig` back up through tenant creation and the
  sign-in paths. `registry.ts` is no longer types-only.
- **`withTenantScope` is generic** (`<D extends KitDatabase, T>(db: D, …, fn: (db: D) => …)`):
  retyped plainly, its callback would have handed every caller a `KitDatabase`, and the MCP router
  and `mcp/authorization.ts` pass the scoped handle to kit-mcp functions still typed `Database`.
  The transaction inside needs one assertion, `tx as D` (a transaction is a handle over the same
  schema), which is not a widening to the app's type and is commented there.
- **The casts.** kit-core had 19 `tx as unknown as Database` (§6 listed 19 there plus 5 in
  ai/agents/mcp and the egress proxy, untouched). 18 went: `tenant-helpers.ts` 156 (the `txDb`
  alias) and 179; `invitations.ts` 274, 410, 622, 637 and 666 (an alias); `admin.ts` 589, 629, 634;
  `members.ts` 151, 159, 271, 277; `idp-tenancy.ts` 470, 543, 544, 608. One became
  `asAppDatabase(tx)`: `access.ts` 188, a visibility resource's `setGroups`. `admin.ts`,
  `members.ts` and `idp-tenancy.ts` call `runMembershipEndedHooks`, which now takes the view and
  widens inside (`unit-hooks.ts`), so their hook sites need no widening of their own.
- **The hand-outward sites, found by the compiler** (each an `asAppDatabase` or `asAppConfig`
  call): `utils/db/tenant-helpers.ts` (`onTenantCreated`, `onTenantDeleted`,
  `onTenantStatusChanged`), `services/unit-hooks.ts` (`onTenantSuspended`, `onMembershipEnded`),
  `services/domain-settings.ts` (`onUnitToggled`), `services/access.ts` (`countGrants`,
  `grantRows`, `setGroups`), `services/domain-grant-admin.ts` (the governance audit writer, three
  calls: kit-agents' `recordAudit`, the one call UP into a higher package), `auth/sso-policy.ts`
  (`ssoPolicy`, its handle and config), `auth/plugin-login-methods.ts` (`loginMethods`),
  `permissions/features.ts` (`deploymentFeatures`), `middleware/public-sites.ts` (four
  declaration calls). A kit-only test (`tests/kit-only/kit-widening.test.ts`) fails any other
  assertion to `Database` or `AppConfig` in kit-core.
- **The `with:` rule as measured, not as §6 wrote it.** §6 allowed a relation "in that package's
  relation parts". A part (`pkg/*-relations.ts`) is spread into the SHELL's `relations()` call,
  so on a package's view it does not exist: `kit-database.test.ts` already showed core's own
  `memberships` typed `never` there. The rule is therefore: a `with:` may name, at every depth,
  only a relation declared by a `relations()` call in a table file of its own package or a lower
  one. `scripts/lib/kit-with.mjs` (shipped, like `source-roots.mjs`) reads it without a type
  checker; `tests/config/kit-with.test.ts` proves it on fixtures (a shell-only relation fails, own
  and lower pass, higher fails, nested `with:` followed through the target, an unreadable
  `with:` fails); `tests/kit-only/kit-with-checkout.test.ts` runs it over this checkout's package
  files, which needs the package order (kit-only). No package file uses `with:` today.
- **Two `const txDb = tx` aliases** (they held a cast) were removed with the casts; the only code
  change that is not an identity call.

**Bundles.** `wrangler deploy --dry-run --outdir` with both configs, `vite build` and the CLI's
esbuild, on `kit/1.0-phase-a` (9718eb4a) and on this branch after merging it: the UI (every file)
and `dist/cli.js` are byte-identical; `worker.js` is 743 bytes larger in both configs, and with
whitespace stripped, the two definitions, their calls, the `init_client()` / registry-init calls
they add and esbuild's renumbered `init_registryN` names normalised away, and the two `txDb`
aliases folded, the base and the branch are identical (`README.md` and source maps differ by path
and line numbers only). Also measured on the branch before the merge: the same 743 bytes.

**Type proofs** (`tests/config/kit-database.test.ts`): a kit-core function (`getSingleTenant`,
`isUnitOff`) takes the app's `Database`, an `AiDatabase` and a transaction of either; a transaction
opened on `KitDatabase` is `KitDatabase` and goes into `recordActivity` and `getSingleTenant` with
no cast; a view or its transaction into a function typed `Database` is a `@ts-expect-error`, and
`asAppDatabase` makes it compile; `withTenantScope` hands back `Database` for the app's handle and
`KitDatabase` for the view; `asAppDatabase` returns its argument.

**Mutations**, each reverted (tsc; the kit-only widening, `with:` and measure tests;
`kit:boundaries`):

| Mutation | tsc | Caught by |
|---|---|---|
| `getSingleTenant` back to `Database` | 5 errors (2 in the type proofs) | tsc |
| `recordActivity` back to `Database` | 37 errors (1 in the type proofs) | tsc |
| `withTenantScope` not generic | 6 errors (2 in the type proofs) | tsc |
| `setGroups(tx as unknown as Database, …)` back in `access.ts` | clean | kit-only widening scan |
| `with: { memberships: true }` on `db.query.users` in `admin.ts` | clean (typed `never`) | kit-only `with:` checkout test |
| a new `function wideAgain(db: Database)` in `access.ts` | clean | measure test, `kit:boundaries` (above its ceiling) |

**Plugins**, unmodified, from their tags into a scratch clone of the branch after merging
`kit/1.0-phase-a` (bf9fb5e5), installed as `kit.yml`'s plugins job does (`plugin add … --subdir
plugins/<id> --apply --allow-dirty`, then `db:generate --name plugin-<id>-<version>`): the plan
lines `Plugin analytics@3.17.0`, `Plugin web-knowledge@3.17.0`, `Plugin inbox@3.16.0`, `Plugin
connectors@3.16.0`, `Plugin guide@3.16.0` (public), `Plugin sites@0.13.1`, `Plugin sso@0.11.0`
(commercial, the local checkout at its tags). Every migration applied to the scratch check (54).
`plugin check`: 8 plugins check out (the same web-knowledge note as S7). **Typecheck passes**, which
is the proof that matters: no plugin's callback receives a narrowed type. Every plugin's own
config (710 passed, 8 skipped: sites' own), ui (355) and api (875) tests pass; the driver suite
passes under `postgres` there (20; both drivers ran in this branch's own gate). The scratch's test
database was dropped. Not run there: the whole web suite with them installed.

- The plugin surface is unchanged (`plugin-api-doc.mjs`: up to date, 850 members); neither
  widening is on it.
- `kit:boundaries` ok (13 crossings after merging `kit/1.0-phase-a`, whose U2 took it from 17;
  this slice moves none), `kit:thin-pages` 0 of 78, `release-check --unreleased` ok.
- **Left for S9b–S9d:** every kit-ai, kit-agents, kit-mcp, kit-tools, kit-testkit, kit-evals and
  kit-platform-cloudflare function in the measure; `HomeContext` stays wide until kit-ai and
  kit-agents take their views; the 5 casts in `agents/replay.ts` and `mcp/authorization.ts` and
  the egress proxy. Not verified: a `wrangler dev` run of the branch (a type-only change; the
  bundle comparison stands in for it).

### S9b. AI retyped (`kit/s6-9b-ai-retyped`)

**The measure**, kit-ai: **`Database` 144 → 0, `AppConfig` 48 → 0**; every other package
unchanged (after the slice: `Database` 201, `AppConfig` 62). Per commit the kit-ai ceilings went
144/48 → 132/46 (spend) → 111/27 (inference) → 5/4 (knowledge) → 0/0 (conversation), and the
kit-ai lines left `CEILINGS`.

Built as S9a, with these differences:

- **One view per kit-ai context, not one `AiDatabase`.** kit-ai is held in four contexts (spend <
  inference < knowledge < conversation) and a file may not import a later one; `ai-database.ts`
  sits in the top context (it reads the whole slice, `pkg/ai.ts`), so naming `AiDatabase` from
  `usage.ts`, `resolve.ts` or `retrieval.ts` would have added a `context` line to a baseline that
  may only shrink. Three views were added, stacked, each in its own context
  (`scripts/lib/kit-packages.mjs`): `AiSpendDatabase` (core + `ai-usage`), `AiInferenceDatabase`
  (+ `agent-models`, `ai-configs`, `autonomy-limits`, `prompt-overrides`),
  `AiKnowledgeDatabase` (+ `chunks`, `document-groups`, `documents`, the three knowledge tables);
  `AiDatabase` is unchanged and is the conversation context's (and kit-agents' base). Each is the
  view below it plus `typeof import` of its context's table files, so a table added to a context
  but not to its view shows as a missing `db.query` member in that context.
- **The narrowest view, by rule.** A function takes its context's view; seven read less and take
  less: `findTenantFile`, `dropStoredFile` and `lexicalHasTerms` take `KitDatabase` (`files`, or no
  table), the three usage writers (`writeUsage`, `recordContextUsage`, `recordExtractionUsage`)
  `AiSpendDatabase`, and the unit's `documentJobDropped` `AiKnowledgeDatabase`. Found by a scan for
  functions whose body names no kit-ai table, then read. `domainLabel` reads a registered DOMAIN
  table by its table object; no view describes that, and it keeps the knowledge view.
- **The one context crossing.** `configs.ts` (inference) saves and then re-embeds through
  `reindex.ts` (knowledge), the crossing the contexts baseline already holds. Its write deps
  (`AiConfigWriteDeps.db`) carry `AiKnowledgeDatabase`, which `reindex.ts` re-exports so the type
  arrives through that same edge; the read deps keep the inference view.
- **Config:** `AiConfig` (`services/ai/config.ts`, the spend context, below them all) everywhere;
  `configs.ts` imports it as `KitAiConfig` because the shared contract type `AiConfig` (an
  `ai_configs` row as the API answers it) is already named there.
- **Input objects narrowed too:** `AiConfigScope` and its deps, `AgentModelScope`,
  `PromptAdminScope`, `ConversationScope`, the facts admin scope, `IngestDeps`, the extraction and
  resolve contexts, the document deps.
- **The casts.** kit-ai had none in its services; the one assertion is the egress check's stub
  database (`tools/egress.ts`, `new Proxy({} as Database, …)`), and it stays. It is not a narrow
  handle widened: it stands in for a handle in `AgentToolContext`, whose `db` is the app's type
  because every unit's tool builder receives it; no schema describes "every member throws", so
  any honest typing needs one assertion, and `Object.create(null)` (typed `any`) would only hide
  it. The widening scan allows it by name.
- **The hand-outward sites, found by the compiler** (each an `asAppDatabase`, one also
  `asAppConfig`): `knowledge/entities.ts` `planMention` (an entity type's resolver),
  `findEntitiesByName` (the resolver), `entitiesMentionedIn` (the mention finder);
  `knowledge/review.ts` `domainRowExists` (the resolver) and `promoteCandidates` (the row search);
  `ai/chat-stats.ts` `buildConversationStats` (the tool context `toolsFor` hands every unit's tool
  builder: `db` and `cfg`). Each callee is app or plugin code (`EntityResolveScope` in
  `knowledge/types.ts`, `AgentToolContext`), so the types stay wide. kit-ai makes no call UP into
  kit-agents or kit-mcp: it imports neither, and the compiler found no registered function or
  unit hook of theirs reached with a view.
- **`HomeContext` stays wide, for good, not until S9c.** Narrowed to `KitDatabase`/`CoreConfig` it
  breaks kit-ai's sections (`home-sections.ts` hands its `db` to the inference and knowledge
  readers, `home-spend.ts` its `cfg` to `AiConfig` readers) and kit-agents' (`agents/kit-unit.ts`
  87, still `Database` today but needing `AgentsDatabase` after S9c). kit-core cannot name a
  higher view, and the context is built by kit-core and handed to whichever unit declares a
  section: a carrier, like `JobContext`.
- **Left wide in kit-ai, by design:** `AgentToolContext` (`tools/context.ts`),
  `EntityResolveScope` and the registration types (`knowledge/types.ts`), `chat-turn.ts`'s
  `buildTools: (db: Database) => …` (a caller's callback handed the stream's handle).
- **Found, not changed:** `runSpend` (`usage.ts`, spend) reads `agent_runs` by raw SQL for a run's
  descendants. A kit-agents table read by name from kit-ai's lowest context; no type sees it.
  Moved to kit-agents in S9c, with `agentSpendToday`.

**Bundles**, base `kit/1.0-phase-a` against the branch merged to the same commit, measured at
7024b8f9 and again on the final merge (fe672709 against 75dc3257), with the same result: the UI
(every file) and `dist/cli.js` byte-identical; `worker.js` 346 bytes larger in both configs, and
identical once the seven identity calls (`asAppDatabase` ×6, `asAppConfig` ×1), the three
`init_client()` and one `init_registry2()` calls they add, one comment and whitespace are
normalised away. No renumbering and no other difference (S9a's alias removals have no kind here).

**Type proofs** (`tests/config/kit-database.test.ts`): kit-ai functions (`reviewersOfFacts`,
`recordUsage`, `getPromptOverride`) take the app's `Database`, an `AgentsDatabase`, an
`AiDatabase` and a transaction on each; the context views stack (`AiDatabase` ⊂
`AiKnowledgeDatabase` ⊂ … ⊂ `KitDatabase`) and a transaction keeps its view; kit-core's view into
a kit-ai function, and a lower context's view into a higher context's function, are
`@ts-expect-error`; a kit-ai view or a transaction on one into a function still typed `Database`
is `@ts-expect-error`, and `asAppDatabase` makes it compile. The widening scan
(`tests/kit-only/kit-widening.test.ts`) covers kit-core and kit-ai, proven on a fixture (a cast
in a kit-ai file fails; only `noDatabase` in `egress.ts` passes).

**Mutations**, each reverted:

| Mutation | tsc | Caught by |
|---|---|---|
| `recordUsage` back to `Database` | 8 errors (4 in the type proofs) | tsc |
| `reviewersOfFacts` back to `Database` | 4 errors (3 in the type proofs) | tsc |
| `findEntitiesByName` hands the resolver `db as unknown as Database` | clean | kit-only widening scan |
| a new `function wideAgain(db: Database)` in `knowledge/notify.ts` | clean | `kit:boundaries` (above its ceiling) |
| `resolve.ts` (inference) names `AiKnowledgeDatabase` | clean | `kit:boundaries` (a new context crossing) |

**Plugins**, unmodified, from their tags into a scratch clone of the branch after merging
`kit/1.0-phase-a` (5152f1e7, then fast-forwarded to the final merge 75dc3257, which adds one UI
test line and the plan), installed as `kit.yml`'s plugins job does (`plugin add … --subdir
plugins/<id> --apply --allow-dirty`, then `db:generate --name plugin-<id>-<version>`): the plan
lines `Plugin analytics@3.17.0`, `Plugin web-knowledge@3.17.0`, `Plugin inbox@3.16.0`, `Plugin
connectors@3.16.0`, `Plugin guide@3.16.0` (public), `Plugin sites@0.13.1`, `Plugin sso@0.11.0`
(commercial, the local checkout at its tags). Every migration applied to the scratch check (54).
`plugin check`: 8 plugins check out (the same web-knowledge note as S7 and S9a). **Typecheck
passes on the final code** (on 5152f1e7 it failed only in `tests/ui/dev-accounts.test.ts`, the
U3/U7 conflict `kit/1.0-phase-a` fixed in fe672709; no plugin file). web-knowledge, the
knowledge-source and tool consumer, compiles against the unchanged `AgentToolContext` and
`EntityResolveScope`. Every plugin's own config (710 passed, 8 skipped), ui (355) and api (875)
tests pass; the driver suite passes under `postgres` there (20). The scratch's test database
was dropped.

**Local run** (`pgvector/pgvector:pg17` on :25790, `db:migrate`, `seed --demo`,
`node scripts/wrangler-dev.mjs --port 25791` with `DEV_WORKERS_AI=off`): dev sign-in as the seeded
owner; `GET /api/ai/documents` 200 (5 documents); an upload to the kit-core `uploads` target
(presign 201, the Worker's own PUT 200, confirm 201) read back through `GET /api/files/:id` (200,
the bytes); `GET /api/budget-overrides` (the budgets overview) 200; `GET /api/ai/prompts` 200;
`GET /api/ai/usage/summary` 200; `GET /api/ai/documents/health` 200; the conversation stats panel
(`GET /api/chat/conversations/:id/stats`, the `toolsFor` widening) 200, listing every unit's
tools; a new conversation and a chat turn 503 `ai_not_configured`, as documented; an
`example-sales.qualify-lead` run 202, then `succeeded` (score 80, the HR tool read the owner on
leave). The log's only ERROR lines are the error handler's records of those two 503s. The
container was removed.

- The plugin surface is unchanged (`plugin-api-doc.mjs`: up to date, 850 members).
- `kit:boundaries` ok (10 crossings after merging `kit/1.0-phase-a`, whose U3 took it from 13;
  this slice moves none; 0 binding reads; 1 context crossing, unchanged), `kit:thin-pages` 0 of 78,
  `release-check --unreleased` ok. Porting note: a new fragment, `ai-retyped.md` (the context views
  are a different story from core's one view, so it reads better apart from `core-retyped.md`).
- **Left for S9c–S9d:** kit-agents (129/26), kit-mcp (36/25), kit-tools, kit-testkit, kit-evals,
  kit-platform-cloudflare; the casts in `agents/replay.ts` and `mcp/authorization.ts`.
  `AgentsDatabase` builds on `AiDatabase` unchanged. Not verified: the whole web suite with the
  plugins installed (their own suites and the driver suite ran); a chat turn against a real
  provider.

### S9c. Agents and MCP retyped (`kit/s6-9c-agents-mcp-retyped`)

**The measure**: kit-agents **`Database` 129 → 0, `AppConfig` 26 → 0**; kit-mcp **`Database` 36
→ 0, `AppConfig` 25 → 0**; every other package unchanged (after the slice: `Database` 36 —
kit-testkit 22, kit-tools 10, kit-evals 4; `AppConfig` 11 — kit-platform-cloudflare 6, kit-evals
3, kit-tools 1, kit-testkit 1). Per commit, callee first: kit-agents 129/26 → 111/19 (budgets,
autonomy limits, audit) → 15/3 (runs, runtime, journal, decisions, settle) → 1/0 (triggers, evals,
feedback, traces) → 0/0 (the Workflow body); kit-mcp 36/25 → 0/0 (authorization, tools, admin).
Their lines left `CEILINGS`.

Built as S9a and S9b, with these differences:

- **The `runSpend` move came first, pinned before it moved** (below). kit-ai's ledger no longer
  reads `agent_runs`; kit-agents builds the run set and hands it down as a subquery.
- **Commit areas.** `decisions.ts` and `settled.ts` went with runs and the runtime, not with
  inventory and triggers: `runs.ts` and `runtime.ts` call them and they call `runs.ts` back, a
  cycle no callee-first order splits. Inventory needed no retyping (it names neither type).
- **`withStepDatabase` became generic** (`<S, T>(open: () => DatabaseHandle<S>, fn: (db:
  SchemaDatabase<S>) => …)`): it hands its callback what `open()` returns, so the Workflow body
  passes the app's handle to kit-agents' functions with no assertion. `AgentRunDeps.config` is
  `AgentsConfig`.
- **The configs do not stack as the views do.** `AgentsConfig = AiConfig & AgentsSliceConfig`, but
  `McpConfig = CoreConfig & McpSliceConfig`; the MCP files that read an agents key do not exist, so
  nothing needed `McpConfig & AgentsConfig`. The database views do stack (`McpDatabase` ⊃
  `AgentsDatabase`), and kit-mcp's view passes into kit-agents' functions.
- **The narrowest view, by rule.** Eighteen functions read less and take less: `KitDatabase` for
  the asks' recipients (`hitl.ts` `assigneeIds`, `tenantAdmins`, `runAdmins`, `recipientsFor`,
  `notifyApprovers`, `canAnswerAsk`), a run's audience (`subject.ts` `runAudience`,
  `nudgeSubject`), `interrupts.ts` `clearAskNotifications`, the tenant and unit checks (`runs.ts`
  `assertTenantActive`, `assertUnitOn`), `feedback.ts` `rootSpanOf` and MCP authorization's
  `resourceTarget` and `candidateTenants`; kit-ai's `AiInferenceDatabase` for the autonomy-limit
  reads (`listAutonomyLimits`, `tenantAutonomyFor`, `strictestTenantAutonomy`); `AiSpendDatabase`
  for `assertTenantDailyBudget`.
- **Input objects narrowed too:** `RunActionDeps`, `AskScope`, `RunMeterDeps`, the spawn, decide
  and timeline deps, the MCP authorization and admin scopes and `mcpToolsFor`'s input.
- **The casts, all five gone, none outward.** `agents/replay.ts` cast a transaction to
  `Database` twice (`replayInside(tx …)` and `refuseWrites(tx …)`); `mcp/authorization.ts` aliased
  `txh as unknown as …` three times. Each was a transaction on the package's own view handed to
  the package's own function, which the view now accepts, so each became the bare `tx`.
- **The hand-outward sites, found by the compiler** (each `asAppDatabase` + `asAppConfig`):
  `agents/runtime.ts` `executeRun` — the agent's `run(ctx)` context (`withFanout`, received by
  every unit's agent as `AgentContext`) and the tool context `toolsFor('agents', …)` hands every
  unit's tool builder (`AgentToolContext`); `agents/replay.ts` — the same two, for the replayed
  agent and its tools; `mcp/tools.ts` `mcpToolsFor` — the tool context `toolsFor('mcp', …)` hands
  every unit's tool builder; `mcp/admin.ts` `listMcpToolsAs` — the tool-build context
  `listMcpTools` passes to the same builders. Eight identity calls in the Worker; replay's four are
  in the replay script only.
- **The scan and the measure missed an inline import type.** `x as import('@/db/client').Database`
  and a parameter typed `import('…').AppConfig` bind no import line, so neither the widening scan
  nor the wide-parameter measure saw them (a mutation found it). Both now read `TSImportType`, with
  a fixture each; the measure also counts a file that imports neither name.
- **Left wide, by design:** `AgentContext` (`definition.ts`), `AgentToolContext`, `HomeContext`,
  the job, task, route and workflow contexts, every hook and plugin type.
- **A doc cap.** The `run-spend.ts` row pushed `services/agents/CLAUDE.md` over the 40,000-char
  per-file cap once renamed (`agent-docs-renamed.test.ts`, kit-only); the `budget.ts` and
  `runtime.ts` rows were shortened to fit.

**The `runSpend` move.** Before it, kit-ai's `usage.ts` (its lowest context) read `agent_runs` by
raw SQL twice: `runSpend(…, { descendants: true })` (the run tree, for the meter and the timeline)
and `agentSpendToday` (an agent's daily cap; the brief named only the first). Pinned first by
`tests/api/security/agent-run-tree-spend.test.ts` (fixture agents; a tree root → child →
grandchild, a sibling, a foreign-tenant run whose parent is the root, an agent's runs in two
tenants): the meter starts from the tree, a descendant's spend trips the root's caps, the
timeline's `own` and `tree`, the agent daily cap counts that agent in that tenant only. Then
`services/agents/run-spend.ts` builds the run sets (`runTreeIds`, `agentRunIds`) and kit-ai's
ledger takes them (`runSpend(db, tenantId, runs: string | SQL)`, `runsSpendToday`). The SQL sent is
identical (rendered and compared before and after). Mutations, each reverted:

| Mutation | Before the move | After the move |
|---|---|---|
| drop the tenant predicate from the tree's recursion | 3 tests fail | 3 tests fail |
| the tree is the run and its children only (no recursion) | — | 3 tests fail |
| the tree is the run alone (before: the meter's call; after: `runTreeSpend`, meter and timeline) | 2 fail (meter, caps) | 3 fail |
| the timeline's `tree` reads the run alone | 1 fails | 1 fails |
| drop the tenant predicate from the agent's runs | 1 fails | 1 fails |
| drop the agent predicate from the agent's runs | 1 fails | 1 fails |

**Bundles**, base `kit/1.0-phase-a` (94273f9d) against the branch merged to it (c94fdbac; the
final c6c9a9e1 adds only docs): the UI (every file) and `dist/cli.js` byte-identical; `worker.js`
940 bytes larger, the same diff in both configs. Normalising the eight identity calls, their
`init_client()` / `init_registry2()` lines and the three `txh` aliases leaves only the move:
`runSpend`'s and `runsSpendToday`'s parameters, the new `run-spend.ts` module and its two callers.

**Type proofs** (`tests/config/kit-database.test.ts`): `getRun`, `lastEventSeq` and
`getMcpSettings` take the app's `Database`, an `McpDatabase` (into kit-agents) and a transaction on
each; kit-ai's view into kit-agents, a transaction on kit-ai's view into `lastEventSeq`, and
kit-agents' view into kit-mcp are `@ts-expect-error`; kit-agents' and kit-mcp's views and a
transaction on them into a function typed `Database` are `@ts-expect-error`, and `asAppDatabase`
compiles. The widening scan covers all four retyped packages.

**Mutations**, each reverted:

| Mutation | tsc | Caught by |
|---|---|---|
| `getRun` back to `Database` | 22 errors (3 in the type proofs) | tsc |
| `getMcpSettings` back to `Database` | 5 errors (1 in the type proofs) | tsc |
| `runtime.ts` hands the agent `db as unknown as import(…).Database` | clean | kit-only widening scan (after the fix above) |
| `mcp/authorization.ts` re-aliases `txh as unknown as Database` | clean | kit-only widening scan |
| `mcp/tools.ts` drops its `asAppDatabase` | 1 error | tsc |
| a new `wideAgain(db: import(…).Database)` in `agents/hitl.ts` | clean | `kit:boundaries` (after the fix above) |

**Plugins**, unmodified, from their tags into a scratch clone of the final branch (c6c9a9e1, after
merging `kit/1.0-phase-a`), installed as `kit.yml`'s plugins job does (`plugin add … --subdir
plugins/<id> --apply --allow-dirty`, then `db:generate --name plugin-<id>-<version>`): the plan
lines `Plugin analytics@3.17.0`, `Plugin web-knowledge@3.17.0`, `Plugin inbox@3.16.0`, `Plugin
connectors@3.16.0`, `Plugin guide@3.16.0` (public), `Plugin sites@0.13.1`, `Plugin sso@0.11.0`
(commercial, the local checkout at its tags). 54 migrations. `plugin check`: 8 plugins check out.
**Typecheck passes**; sites, which defines agents and starts runs, compiles against the unchanged
`AgentContext` and the background contexts. The UI builds (243 chunks). The plugins' own tests:
ui 363 passed, api 921 passed (54 files), config 730 passed and 1 failed: sites' "the admin entry
chunk carries no Puck, Tiptap or blocks", the regression `kit/1.0-phase-a` already records for U8
(not rerun on the base here; this slice changes no UI byte, per the bundles above). The driver suite passes (20). The scratch's
test database was dropped.

**Local run** (`pgvector/pgvector:pg17` on :5691, `db:migrate`, `seed --demo`, `node
scripts/wrangler-dev.mjs --port 3791` with `DEV_WORKERS_AI=off`, `FEATURES_ENABLED=mcp`,
`AGENT_TENANT_DAILY_COST_USD=5`, `CHAT_TENANT_DAILY_COST_USD=5`): dev sign-in as the seeded owner;
an `example-sales.qualify-lead` run with the lead as its subject 202 → `succeeded` through the
Workflow; its `kit.agent-run.settled` event delivered through the queue started the follow-up run
(trigger `kit.agent-run.settled`, same subject), which parked on its approval, was answered
(`POST …/interrupts/:id` 200) and `succeeded`; `GET /api/agents/runs` 200 (24); the timeline
(`GET /runs/:id/timeline`) 200 with `spend.own` / `spend.tree`; after one `ai_usage` row was
written against the qualify run, `own` and `tree` both read 1 call, 1,500 tokens, $0.025 and the
budgets overview (`GET /api/budget-overrides`) showed the agent's and the tenant's
`spentTodayUsd` 0.025 against the $5 caps; `GET /api/agents/inventory` 200; `PUT
/api/agents/autonomy-limits/agent/example-sales.lead-follow-up` `{ maxAutonomy: 'suggest' }` 200;
both OAuth discovery documents 200; `POST /mcp` with no token 401 `invalid_token` with
`WWW-Authenticate: Bearer resource_metadata=…/.well-known/oauth-protected-resource/mcp,
scope="mcp:read"`; the `16 * * * *` cron: `sweepLostRuns:ok`, `sendReminders:ok`. No ERROR line in
the log (one 400 of my own, an answer with the wrong status word). The container was removed.

- The plugin surface is unchanged (`plugin-api-doc.mjs`: up to date, 850 members).
- `kit:boundaries` ok (3 crossings after merging `kit/1.0-phase-a`, whose S6 took it from 10; this
  slice moves none; 0 binding reads; 1 context crossing, unchanged), `kit:thin-pages` 0 of 78,
  `release-check --unreleased` ok. Porting note: `agents-mcp-retyped.md`.
- **Left for S9d:** kit-tools (10/1), kit-testkit (22/1), kit-evals (4/3), kit-platform-cloudflare
  (0/6). Not verified: a run against a real model (the example agents call none); an MCP call with
  a real OAuth token (the 401 and discovery only).

### S9d. The rest retyped (`kit/s6-9d-rest-retyped`)

**The measure**: **`Database` 36 → 3, `AppConfig` 11 → 2, every one a named carrier**; zero
un-justified in every kit package. Per package: kit-testkit 22/1 → 1/1, kit-tools 10/1 → 2/1,
kit-evals 4/3 → 0/0, kit-platform-cloudflare 0/6 → 0/0; kit-sdk was and is 0/0. Per commit:
test kit (22 → 1), seed (10 → 2), eval kit (4/3 → 0/0), platform (6 → 0), the SDK's secrets
(not counted, below), then the measure's new rule.

Built as S9a to S9c, with these differences:

- **The ceilings became a rule with a named list.** Eight packages at zero left nothing for a
  per-package ceiling to ratchet, and the five functions left are not unretyped: each hands the
  app's whole type on to code typed against it. `scripts/lib/kit-wide-params.mjs` now holds
  `CARRIERS` (type, file, function, reason) in place of `CEILINGS`, and `compareCarriers` fails a
  wide function not in the list (`unjustified`) and an entry no function matches (`stale`).
  `pnpm kit:boundaries` prints the counts and the number of named carriers; `--report` lists each
  with its reason. `tests/kit-only/kit-wide-params.test.ts` proves both failures on a fixture and
  holds the checkout to the list (every reason longer than 40 characters, no duplicate).
- **The five carriers** (each confirmed by narrowing it: the compiler refuses, or for the two
  config ones the callee is the app's or a plugin's declared `AppConfig`):

  | Type | Function | Why it stays wide |
  |---|---|---|
  | `Database` | `seed-features.ts` `runPluginSeedHooks` | hands the handle to every unit's `hooks.seed` / `hooks.seedDemo` (`SeedUnit`, written against the unit's own tables) |
  | `Database` | `seed.ts` `seedDemo` | writes core, ai and agents rows, then hands the same handle to `runPluginSeedHooks` for `seedDemo` (not its last statement, so the call cannot move to the caller without reordering) |
  | `Database` | `tests/helpers/events.ts` `deliverEvents` (`@testkit/integration`) | hands the test's handle to the real jobs consumer as `createDb`, so every subscriber receives it as `JobContext.db`; narrowed, `processJobsBatch` refuses it |
  | `AppConfig` | `scripts/lib/agent-replay.ts` `borrowModels` | hands the app's config to the app's own platform builder (`ReplayApp.platform`, the entry's `kit.platform`) |
  | `AppConfig` | `tests/helpers/plugins.ts` `publicSiteClaims` | hands the config to each plugin's `publicSites.hosts(config)` and `csp(host, config, path)`, declared on the plugin type against `AppConfig` |

- **The narrowest view, by rule**, per function. Test kit: the auth factories (8, five published),
  `cleanDatabase` (published) and the sweep lock (2) `KitDatabase`; `connectMcp`, `enableMcp`,
  `callMcpTool` (published) and `seedOAuthClient` `McpDatabase`; `runAgent` (published)
  `AgentsDatabase`; the knowledge-facts seeds (4) `AiKnowledgeDatabase`. Seed: the user,
  membership, group and flag helpers (8) `KitDatabase`. Eval kit: the provider rows (3)
  `AiInferenceDatabase` and `CoreConfig` (they read only the encryption key, through
  `requireEncryptionKey(CoreConfig)`), `tenantSpend` `AiSpendDatabase`. Platform:
  `cloudflarePlatform`, `cloudflareStorage`, `cloudflareBucket`, `r2Signer` `CoreConfig` (the
  bucket name and `r2SigningCredentials(CoreConfig)`; a `Pick` would need `kit-config/core.ts`,
  S8's file, to narrow `r2SigningCredentials` too); `cloudflareDatabaseEnv` and
  `cloudflareDatabase` `DatabaseEnv`, what the driver seam reads (the spread is unchanged, and
  `cloudflare-database-url.test.ts` lost its cast). Not the `ConfigLoader`: no function here
  loads a config.
- **`pooledHandle` is generic** (`<D extends object>(open: () => D): D`): a proxy over whatever
  its opener returns, so its one assertion is `as D`, not `as Database`, and `setupTestDatabase`
  still returns the app's `Database` (proven).
- **The SDK (open question 6, settled yes).** The measure found no kit-sdk function, because the
  SDK names the app's config through an alias the measure does not follow (`PluginConfig =
  AppConfig`). Read by hand, the SDK's own functions taking `PluginConfig` were the secrets:
  `sealSecret`, `openSecret`, `signState`, `verifyState` (and two private helpers) now take
  `Pick<CoreConfig, 'OAUTH_ENCRYPTION_KEY'>` (a local `SecretsConfig`, not exported, so the surface
  is unchanged). Every other `PluginConfig`, `Database` or context in kit-sdk is a carrier field
  (`ToolCtx`, `AgentCtx`, `PluginContext`, `WorkflowCtx`) or a shell file (`plugins/api/index.ts`:
  `appPlatform`, `platformFor`, `workflowCtx`).
- **No published return type changed.** The type proofs pin `createTestUser`'s row type and
  `setupTestDatabase`'s `Database`; the others return rows typed by their tables, which a view does
  not change.
- **The widening scan covers every kit package** (`SCANNED` is `KIT_PACKAGES`), with a fixture
  per new package kind (test kit, tools, eval kit, platform, SDK). It found no assertion to
  `Database` or `AppConfig` in them once `pooledHandle` was generic.
- **Merged over S8 and U8 before the final gate**: one conflict, `scripts/kit-boundaries.mjs` (U8's
  `internal` check beside the carrier check), resolved in source; the measure on the merged tree
  found nothing new from S8's signatures (`mintApiKey(db, cfg, …)` and the rest take kit-core's
  view and slice already).

**Bundles**, base `kit/1.0-phase-a` (debe20b7) against the branch merged to it (6b0af586):
`wrangler deploy --dry-run --outdir` with both configs, `vite build` and the CLI's esbuild. The UI
(every file), `dist/cli.js` and **`worker.js` in both configs are byte-identical**: no identity
call was added, so there was nothing to normalise. The source maps keep the same mappings and
sources and differ only by the embedded text of the four edited Worker files
(`plugins/api/secrets.ts`, `platform/cloudflare/{storage,platform,database}.ts`); `README.md` by
its timestamp.

**Type proofs** (`tests/config/kit-database.test.ts`, imported for their types only, so the test
loads no app): the auth factories take the app's `Database`, `AiDatabase` and a transaction;
`cleanDatabase` an `McpDatabase`; `connectMcp`/`enableMcp` the app's database and a transaction on
`McpDatabase`; `runAgent` an `McpDatabase`; kit-core's view into `enableMcp`, the inference view
into `seedEntity` and kit-ai's into `runAgent` are `@ts-expect-error`; `cloudflarePlatform` takes
`AppConfig` and `CoreConfig` and refuses a bare `DatabaseEnv`; `cloudflareDatabaseEnv` takes
`AppConfig` and a bare `DatabaseEnv`; `sealSecret` the app's config and `signState` the bare key.

**Mutations**, each reverted (tsc over `apps/web`; `kit:boundaries`; the kit-only widening and
measure tests):

| Mutation | tsc | Caught by |
|---|---|---|
| `createTestUser` back to `Database` | 2 errors (in `auth.ts`) | tsc, `kit:boundaries` (not a named carrier), measure test |
| `enableMcp` down to `KitDatabase` | 2 errors (1 in the proofs) | tsc |
| `cloudflarePlatform` back to `AppConfig` | 1 error (the proofs) | tsc, `kit:boundaries`, measure test |
| `SecretsConfig` back to `AppConfig` | 1 error (the proofs) | tsc |
| `pooledHandle` asserts `as unknown as Database as D` | clean | kit-only widening scan |
| a new `wideAgain(db: Database)` in `tests/helpers/sweeps.ts` | clean | `kit:boundaries`, measure test |
| `borrowModels` renamed | clean | `kit:boundaries` (not a named carrier) and the stale entry, measure test |
| `deliverEvents` narrowed to `KitDatabase` | 1 error (`processJobsBatch`'s `createDb`) | tsc, `kit:boundaries` (stale carrier) |
| `seedEntity` WIDER, `AiDatabase` | clean | not caught: a view higher than needed is not wide; the narrowest-view rule is reviewed, as in S9a to S9c |

**Plugins** — the acceptance, since this slice changes the test kit they import: unmodified, from
their tags into a scratch clone of the branch at 6b0af586 (the code-final commit, after merging
`kit/1.0-phase-a` at debe20b7; later commits are docs only), installed as `kit.yml`'s plugins job
does (`plugin add … --subdir plugins/<id> --apply --allow-dirty`, then `db:generate --name
plugin-<id>-<version>`): the plan lines `Plugin analytics@3.17.0`, `Plugin web-knowledge@3.17.0`,
`Plugin inbox@3.16.0`, `Plugin connectors@3.16.0`, `Plugin guide@3.16.0` (public), `Plugin
sites@0.13.1`, `Plugin sso@0.11.0` (commercial, from the local checkout at `sites-v0.13.1` and
`sso-v0.11.0`). 54 migrations. The UI built first (`pnpm web build:ui`), then `plugin check` (8
plugins; the same web-knowledge note as before), **typecheck passes**, `kit:boundaries` ok with
them installed (1746 files, 3 lines, 0 internal imports). Every plugin's own tests pass:

| Plugin | api | ui | config |
|---|---|---|---|
| analytics | 71 | 26 | 38 |
| web-knowledge | 20 | 3 | 46 |
| inbox | 37 | — | 26 |
| connectors | 30 | 9 | — |
| guide | 14 | 10 | 40 |
| sites | 603 | 296 | 427 |
| sso | 100 | 11 | 141 |

(— : the plugin ships no tests of that kind.) Sites' "the admin entry chunk carries no Puck,
Tiptap or blocks" ran against the built UI and **passed**: U8's fix holds. The driver suite passes
(20). The retyped published fixtures the plugins call, by count of call sites across the seven
(`createTestTenant` 89, `createTestUser` 47, `createTestSession` 42, `linkUserToTenant` 42,
`createTestTenantWithUser` 14, `callMcpTool` 9, `createTestApiKey` 7, `createTestGlobalAdmin`
2; `deliverEvents`, unchanged, 7), compiled against every use; none calls `runAgent`,
`cleanDatabase`, `connectMcp` or `enableMcp`. The scratch's test
database was dropped.

**Local run** (`pgvector/pgvector:pg17` on :25891, `.dev.vars` from the example with that URL):
`pnpm db:migrate`; `pnpm seed --demo` (3 tenants, 5 documents and 29 chunks, 21 agent runs and
262 events, 16 `ai_usage` rows; the example units' rows); the same again: every count unchanged
(users 11, tenants 3, memberships 10, documents 5, chunks 29, runs 21, events 262, activity 49,
usage 16, keys 1, flag overrides 2) and the key "already exists"; `pnpm web agent:replay` with no
agent printed the listing (six agents), and `agent:replay summarize-text --tenant acme --limit 5`
replayed five demo runs (`incomplete`: the demo records no `once` result, as on the base); the
egress report (`tsx scripts/tool-egress.ts`) listed seven tools from four units, none unreadable;
`pnpm --filter @rocketflare/evals test` 50 passed (8 files). The container and `.dev.vars` were
removed.

- The plugin surface is unchanged (`plugin-api-doc.mjs`: up to date, 851 members).
- `kit:boundaries` ok (3 crossings, 0 binding reads, 1 context crossing, 0 internal imports),
  `kit:thin-pages` 0 of 78, `release-check --unreleased` ok. Porting note: `rest-retyped.md`;
  `.claude/rules/database.md` gains one sentence. `.claude/rules/testing.md` untouched.
- **The carrier caveat, measured** (§6; written up for the codemod in `hybrid-kit-1-0.md` §18
  B1): with the app's two registrations removed (`Database` falls back to kit-core's schema,
  `AppConfig` to `CoreConfig`), 42 package files above kit-core fail to compile; with the
  registration the design recommends per package, every kit package compiles.
- Not verified: a `wrangler dev` run (no byte of the Worker changed); a copy upgrading over the
  porting note; the per-package alone typecheck itself (simulated in the whole program, §18 B1).

**Step 6 status.** Done: S1 to S9d (S5 as step 7 U7). Every item of §1 to §7 is built: the
contracts object and the composers on the app's side, the agent directory from the units, the bare
entity types retired, the config builder, runtime names, and the database and config typing of
every kit package (zero un-justified wide parameters, five named carriers). The boundary baseline
is 3 lines (two Cloudflare type names in kit-mcp kept by design, the SSO policy line for step 12).
Left to later steps: the per-package alone typecheck and its test-only registrations (Phase B,
§18 B1).

### S8. Runtime names (`kit/s6-8-runtime-names`)

Built as §5 says for the server: `APP_SLUG` is a core var with no kit default, `src/config.ts`
passes `coreConfig({ APP_SLUG: BRAND.slug, APP_NAME: BRAND.name, EMAIL_FROM: … })`, the jobs queue
the consumer takes is `jobsQueuePrefix(cfg)` = `<APP_SLUG>-jobs` (`isJobsQueue(name, cfg)`), and a
new key's prefix is `apiKeyPrefix(cfg)` = `<snake APP_SLUG>_`, its stored handle that prefix and 8
more. Both helpers take `Pick<CoreConfig, 'APP_SLUG'>`. `mintApiKey`, `createApiKeyAs` and
`confirmCliLogin` take `cfg`; the seed takes `appSlug`. Commits: `ef01a365` (pins first), `4e39c515`,
`db88a0ed`, `1adb7cd7`, `bec1afb6`, `d5ef80ab`.

**Inventory.** Every mention of the kit's name in kit-package source (`scripts/lib/kit-packages.mjs`),
what it names, what a renamed copy had before S8, and what it is now:

| Name | What it names | A renamed copy before | Stored data? | Now |
|---|---|---|---|---|
| `@rocketflare/` | the workspace scope | `@<slug>/` | no | unchanged (Phase B) |
| `JOBS_QUEUE_NAME_PREFIX = 'rocketflare-jobs'` | the queue the consumer takes | `<slug>-jobs` | no (the toml names the queue) | derived: `<APP_SLUG>-jobs` |
| `API_KEY_PREFIX = 'rocketflare_'`, `API_KEY_PREFIX_LENGTH = 20` | new keys' prefix, the stored handle | `<snake>_`, set to its length + 8 by rename row (a) | `api_keys.key_prefix` (display only; keys verify by hash) | derived: `<snake APP_SLUG>_`, handle prefix + 8 |
| `APP_NAME`, `EMAIL_FROM` defaults | the server's name | the display name | no | from `BRAND.name` |
| CLI `ENV_PREFIX`, `CONFIG_DIR_NAME`, `BIN_NAME`, `REDACTED_KEY_CHARS`, `utils/brand.ts`, the hints | the CLI's env, config dir, command, redaction | `<UPPER>`, `.<slug>`, `<slug>`, prefix + 4 | `~/.<slug>/config.json`, exported `<UPPER>_*` | the `NAMES` literal in `cli.ts` (shell), passed down; `cli-names.ts` |
| `SCOPE_NAME = 'rocketflare'`, `isPluginId` | the OTLP scope, the reserved plugin-id word | `<slug>` | spans' scope | fixed: `KIT_NAME` (`@rocketflare/shared/kit/name`) |
| `rocketflare.*` span attributes, `Symbol.for('rocketflare.*')` | trace wire format, process keys | `<slug>.*` | `ai_spans.attributes` | fixed (`KIT.fixedPatterns`) |
| `rocketflare:signed-state:v1` | the HKDF label of signed OAuth/SAML state | `<slug>:signed-state:v1` | state in flight only (minutes) | fixed |
| `rocketflare-{agent,chat,facts,judge,retrieval,skill}`, "a copy of the Rocketflare kit" | eval targets, the skill eval's prompt | `<slug>-*` | none (baselines key on suite and case) | fixed |
| `ROCKETFLARE_{BOOTSTRAP_SKIP,ALLOW_ROOT,GUARD,UPDATE_CHECK,PROC_VERSION,WINDOWS_ROOT}` | kit tooling switches | `<UPPER>_*` | a CI job's or a profile's variable | fixed |
| `rocketflare-light`, `rocketflare-dark` | theme names | fixed already (step 7 U6) | `localStorage` | fixed |
| `rocketflare_test`, `'Rocketflare Test'` (`tests/mocks/bindings.ts`) | test fallbacks | `<snake>_test` | no | neutral: `app_test`, `Test App` |
| `APP_ROLE = 'rocketflare_app'` (`rls.ts`, `db-roles.ts`) | the RLS role | `<snake>_app` | the role, its policies, an enforce-mode `APP_DATABASE_URL` | **STOPPED**, translated (below) |
| `rocketflare-demo:` (`scripts/lib/seed.ts`) | the demo seed's id salt | `<slug>-demo:` | every demo row's id | **STOPPED**: a new spelling seeds the demo twice |
| `rocketflare-test-checkout:` (`scripts/lib/test-db.mjs`) | the stamp on each checkout's test database | `<slug>-test-checkout:` | the test databases a copy made | **STOPPED**: a new spelling orphans them |
| comments and kit tooling (`scripts/**`: rename, upgrade, plugin, bootstrap, guard, release…) | the kit the tooling manages | translated | no | allowlisted per file, each with its reason |

Where it differed from the design:

- **The CLI takes a `CliNames` literal, not `createCli({ names })`.** `apps/cli/src/cli.ts` holds
  `NAMES` (`bin`, `envPrefix`, `configDir`, and `apiKeyPrefix`, which the design did not list:
  redaction needs it) and passes it to `createContext({ names })`; every `CommandContext` carries
  `names`, and `createConfigStore`, `resolveConfigDir`, `redactKey`, `redactConfig` take it. The
  rename translates the literal (it is shell) and row (a) checks it against the slug instead of
  rewriting two handle constants. `ENV_PREFIX`, `CONFIG_DIR_NAME`, `BIN_NAME`, `ENV`,
  `REDACTED_KEY_CHARS` and `utils/brand.ts` are gone.
- **`createApiClient` takes `bin` and an optional `urlEnv`, and the context's clients read
  `ctx.binName`.** A first version passed `names`; the plugin matrix found a published plugin's
  CLI tests building a `CommandContext` by hand, with no `names` (it predates them): 2 of its
  config tests and its api files that drive its commands failed (`Cannot read properties of
  undefined (reading 'bin')`, 40 times in the api log). `binName` was already on every context. A hand-built context without `names` now
  gets a client whose network hint names only `--server` (pinned in `apps/cli/tests/names.test.ts`).
  "What a published plugin sees: nothing" held only after this.
- **The rename writes `slug` into `src/brand.ts`, not `APP_SLUG` into `config.ts`:** `config.ts`
  reads `BRAND.slug`, as it reads `BRAND.name`.
- **The guard is kit-only, not `tests/config`.** It reads `scripts/lib/kit-packages.mjs` and
  `rename-lib`, both kit-only machinery: `tests/kit-only/runtime-names-guard.test.ts`. Its allowlist
  is `FIXED` (a reason per `KIT.fixed` entry and per `KIT.fixedPatterns` source, held equal to them
  both ways), `STOPPED` (file + text + reason) and `FILES` (per file, with a reason; a stale entry
  fails). `offenders()` is a pure function, proven on fixtures.
- **`KIT.fixed` grew; `KIT.fixedPatterns` is new** (`rocketflare.<x>` not followed by `dev`,
  `local`, `json`, `git`, `example`). `applyReplacements` masks them before translating, so
  rename, `kit:upgrade` and `plugin add` keep them. Consequence for a pre-1.0 copy: a `kit:upgrade`
  hunk now carries these names untranslated where the copy has its own spelling. Accepted: 1.0 is
  a replant, and the porting note says to keep the copy's spelling until then.
- **Eval baselines are not re-recorded at replant** (§5 said they would be): they key on suite and
  case, never on target name.
- **The RLS role is STOPPED, not fixed** (decision 13 fixed it). `db:migrate` runs
  `db-roles.ts --phase=role` before `migrate.ts`, and with a fixed `APP_ROLE` that phase creates
  `rocketflare_app` when it is missing, so the replant's `ALTER ROLE <slug>_app RENAME TO
  rocketflare_app` supplement fails with "role already exists". Also unsettled: an enforce-mode
  `APP_DATABASE_URL` names the role, a rename clears an MD5 password, `launch.kit.json` `rlsRole` is
  `{slug_snake}_app`, and two apps on one server would share the role. Main plan §21 question 14.
  The seed salt and the test-database stamp are stopped for the same kind of reason (data under
  the copy's spelling); neither has a migration path written.

**Pins and goldens, first** (`ef01a365`, on the base, then unchanged):
`tests/config/runtime-names.test.ts` (copy-safe: the toml queue names match the slug,
`isJobsQueue` over `<slug>-jobs`, `-staging` and the DLQ, a generated key's prefix and stored
handle, `APP_SLUG` validation, and the same under another app's slug, `acme-ops` →
`acme-ops-jobs`, `acme_ops_`); `apps/cli/tests/names.test.ts` (the entry run as a process: help,
config dir, env variables, User-Agent, redaction, hints, the `package.json` bin; then in-process
under `acme` names). The config golden gains `APP_SLUG` (27 cases) and is otherwise identical
(re-recorded with `RECORD_CONFIG_GOLDEN=1`, compared entry by entry); `config-type` and
`config-slices` gain the member. `tests/kit-only/runtime-names-rename.test.ts` renames the kit's
kit-package files in memory to `my-app` and lists what moved (the scope, the STOPPED names) and
what stayed (every fixed name).

**Mutations**, each reverted:

| Mutation | Caught by |
|---|---|
| the queue prefix ignores `APP_SLUG` | config `runtime-names` (another app's slug), api `jobs-producer`, kit-only guard and rename test |
| the key prefix back to a literal `'rocketflare_'` | config `runtime-names`, kit-only guard and rename test (the api suite passed: 23) |
| the signed-state label dropped from `KIT.fixed` | 4 kit-only tests (guard, rename) |
| `KIT.fixedPatterns` emptied | 6 kit-only tests |
| the STOPPED `rls.ts` entry removed | 3 guard tests |
| an allowlisted file's entry removed | 2 guard tests |
| the CLI ignores its env prefix | CLI `names.test` |
| the CLI redacts at a fixed 16 characters | CLI `names.test` |

**Renamed copy, before and after** (a scratch clone renamed to `my-app`; base clone vs this
branch). Unchanged: the tomls' queues `my-app-jobs[-staging]`; the server's derived queue
`my-app-jobs` (a probe: consumes `my-app-jobs` and `-staging`, not `rocketflare-jobs`) and key
prefix `my_app_` (handle 15); the CLI's `my-app` / `MY_APP_*` / `~/.my-app`, redaction `my_app_` +
4; `my_app_app`, `my-app-test-checkout:`, `my-app-demo:` (stopped). Changed to the kit's:
`KIT_NAME`/`SCOPE_NAME`, the `rocketflare.*` attributes and Symbols, the signed-state label, the
eval targets, the tooling switches; the test fallbacks are neutral. The rename's row (a) prints
the runtime names. The renamed copy's api (2117 passed, 2 skipped), config (1717, 3 skipped), ui
(888) and CLI (130) suites pass, after one fix: `tests/config/plugins.test.ts` named
`'rocketflare-extras'` as a literal, which the rename turned into an allowed id; it reads
`KIT_NAME` now.

**Plugins**, unmodified, from their tags into a scratch clone of this branch after merging
`kit/1.0-phase-a` (`d5ef80ab`; the plan commit after it changes no code), installed as `kit.yml`'s
plugins job does (`plugin add … --subdir plugins/<id> --apply --allow-dirty`, then
`db:generate --name plugin-<id>-<version>`): the plan lines `Plugin analytics@3.17.0`, `Plugin
web-knowledge@3.17.0`, `Plugin inbox@3.16.0`, `Plugin connectors@3.16.0`, `Plugin guide@3.16.0`
(public), `Plugin sites@0.13.1`, `Plugin sso@0.11.0` (commercial, the local checkout at its tags).
Six migrations generated (guide has no tables). `plugin check`: 8 plugins check out. Typecheck
passes. Every plugin's own config (710 passed, 8 skipped), ui (355) and api (875) tests pass;
the CLI's (131) and its build; the driver suite under `postgres` (20). On the first run, at
`1d657982`, the sites plugin's CLI tests failed (the `createApiClient` difference above);
`d5ef80ab` fixed it and the whole matrix was run again from a fresh clone. The scratch databases
were on this slice's own Postgres container, and dropped with it.
One plugin in the renamed copy (`my-app`, at `1d657982`): `Plugin analytics@3.17.0`, its theme
names kept as `rocketflare-light`/`-dark` (fixed), `plugin check` ok, typecheck ok, its config
(38), ui (26) and api (71) tests pass.

**Local run** (its own `pgvector/pgvector:pg17` on :55481, `db:migrate`, `pnpm seed --demo`,
`node scripts/wrangler-dev.mjs --port 38881` with `DEV_WORKERS_AI=off`): `/api/health` names the
app from config; dev sign-in as the seeded owner; `POST /api/keys` minted `rocketflare_D3Sa8jca…`
(55 characters, stored handle 20 = prefix + 8, as before S8) and `GET /api/me` with it answered
200; the seed's key (handle `rocketflare_gJbpIKMt`) read `/api/members` and `/api/keys`; a bogus
key is 401. An invitation was enqueued and the consumer took it: `QUEUE rocketflare-jobs 1/1`,
`email.send` done, the magic link logged. `example-sales.qualify-lead` through the built CLI
(`node apps/cli/dist/cli.js agents run … --input`, `ROCKETFLARE_API_KEY`/`ROCKETFLARE_URL`)
`succeeded`; `agents inspect` showed its timeline, `traces list` the trace, `traces show --json` its
spans with `rocketflare.name`, `rocketflare.run_id`, `rocketflare.tenant_id`. `whoami` showed the key
as `rocketflare_gJbp…`; with no key the CLI said "Run `rocketflare login` first." (exit 2). Both
`wrangler deploy --dry-run` configs bundle (5527.63 KiB, gzip 1079.42 KiB; `JOBS_QUEUE`
`rocketflare-jobs` / `rocketflare-jobs-staging`).

- `pnpm kit:boundaries`: 10 / 0 / 1, the two ceilings unchanged; `pnpm kit:thin-pages`: 0 of 78.
- `node scripts/plugin-api-doc.mjs --check`: up to date (850 members). It records member names, not
  shapes, so `CommandContext` gaining a required `names` does not show there; the matrix is what
  found the break.
- **Left:** the doc comments in four files other slices owned when S8 started
  (`ui/components/ai/FeedbackThumbs.tsx`, `ui/hooks/useFeedback.ts`, `services/ai/chat-turn.ts`,
  `services/ai/tracing.ts`) are allowlisted by file; reword them and drop the entries. The three
  STOPPED names wait for question 14.
- **Not verified:** `kit:upgrade` of a real pre-1.0 copy across this change; a deployed queue
  (only local `wrangler dev`); an OAuth or SAML round trip across the label change.

### S5. UI contracts: done as step 7 U7 (`kit/s7-u7-ui-contracts`)

Folded into step 7 as §8 said; the as-built note is `hybrid-kit-1-0-step-7.md` §11, U7. The
carrier is the UI assembly (`createKitUi({ contracts })`, `useContracts()`), not a separate
`ContractsProvider`. The census was 20 kit-ui files, not 17 or 14: a fourth runtime reader,
`RunsTable.tsx` (`AGENT_KEYS`), and the type import of `DeclaredBy` in `query-keys.ts` from the
plugins barrel, which §1's table did not count. After it no kit file imports a composer
(`tests/kit-only/kit-boundaries.test.ts` now holds kit-ui to it too), so S6 can reclassify the
composers without adding a line.

### S6. Composers to the shell (`kit/s6-6-composers-shell`)

Built as §1 and §8 say: the five composers, `ai/agent-timeline.ts` and the two barrels are the
shell's in `scripts/lib/kit-packages.mjs` (one list, `APP_CONTRACT_FILES`, excluded from
kit-contracts and added to the shell), and their eight `SPLIT` entries are gone. Where it
differed:

- **The reclassification is a relabel, and it is true.** Read file by file, each composer holds
  re-exports of `kit/<module>`, one destructure of `contracts.<set>` and type aliases over
  `typeof CONTRACT_UNITS` (`JobInput`, `JobEnvelope`, `FeatureName`, `Subjects`, `AppAbility`,
  `PluginSubject`, `PackedRule`, `AgentKey` and the `z.infer` of the schemas it destructured). No
  builder, schema or function body is left in one, so there was no logic to move to
  `kit/<module>`. `ai/agent-timeline.ts` re-exports; the barrels re-export.
- **The survey first** (`analyse()` over the checkout, every edge into the composers, the
  re-exports, `contracts.ts`, the unit lists and the barrels): no kit package file imported any of
  them, at run time or for a type. The only non-shell importers were the composers themselves
  and the barrels (kit-contracts, about to move), `src/plugins/types.ts` (kit-sdk, the plugins
  barrel) and **three** example-plugin files, not two: `jobs/ping.ts`, `tests/config/contracts.test.ts`
  and its shared module, `packages/shared/src/plugins/example-feature/index.ts`
  (`import type { FeatureDefinition } from '../../features'`), which §1's count missed and which
  would have become a new `plugin:example-feature -> shell` line.
- **Why `plugins/types.ts`'s line outlived S3.** S3 re-pointed its composer imports (`JobType`,
  `EffectiveRole`) to `kit/*`, but its plugin types came from `@rocketflare/shared/plugins`, and the
  package's `./plugins` export is `src/plugins/index.ts`: the app's barrel, which re-exports the
  types from `./types` beside `SHARED_PLUGINS`. The specifier reads like the types module and is
  the app's list. It imports `@rocketflare/shared/plugins/types` now (both the import and the
  `UnitKind` re-export). The kit-only placement test already lists `plugins/index` among the
  app-side targets for kit-cli and kit-ui; the lint catches it everywhere else.
- **The reference plugin imports only what a published plugin may.** Types from
  `@rocketflare/shared/plugins/api` (its declared contract entry: `JobOf`, `JobType`, `Subjects`,
  `pluginNamespace`, and in the shared module `FeatureDefinition`, `SharedPlugin`, the pagination
  helpers through `../api`), `CoreJobType` from `kit/jobs`. Its config test asserts the plugin
  reaches the app's MERGED job types and flags, which are values of the app's contracts object,
  not of any kit file; §7 did not say where they come from. They come from a new `@testkit/unit`
  export, `testContracts()`, the test host's `kit.contracts` (the object every context carries as
  `ctx.contracts`), read inside the test. The ledger grew by that one member (850 → 851, nothing
  removed). The plugin's `plugin.json` `uses` is re-derived (`usesOf`); it was also stale by
  U7's `testKitUi`.
- **`docs/plugin-api.md`** gains the paragraph §1 asked for, from the generator's source
  (`scripts/plugin-api-doc.mjs`): the registered types live in `kit/<module>`, the composers keep
  their paths and names but are the app's, a merged value comes from `ctx.contracts` (in a test,
  `testContracts()`).
- **Plugin host directories** (`apps/web/src/host/<id>/**`, seeded through `hostFiles`): the shell.
  `docs/plugin-api.md` says the developer owns them from the day they are seeded, an upgrade never
  touches them and a remove leaves them, and a plugin may import its OWN id's directory and no
  other. So they are the app's, not the plugin's tree, and the edge from `plugin:<id>` into its own
  directory is declared, as the three `PLUGIN_SHELL_ENTRIES` are (`isOwnHostFile`); another
  plugin's edge into it, or a kit package's, is a shell crossing. With guide installed, its
  `src/host/guide/content.generated.ts` classifies and `pnpm kit:boundaries` is ok.
- **Tests.** `tests/kit-only/kit-boundaries.test.ts`: every `packages/shared/src` file is
  kit-contracts, shell or a plugin's tree; the app side is exactly the unit lists, `contracts.ts`,
  `ai/example-agents.ts`, the plugins barrel and `APP_CONTRACT_FILES` (domain trees discovered);
  no kit-contracts file has an edge to a `packages/shared` file outside kit-contracts, type-only
  included; and "no kit file imports a composer" now covers kit-contracts too.
  `kit-boundaries-lib.test.ts`: a fixture with two plugins and two host directories (own edge
  allowed, another plugin's and a package's flagged) and the real map classifying guide's file.
  `shared-imports.test.ts` and `packages/shared/CLAUDE.md` say the composers are app-side files
  that only publish the app's object, and that a plugin's contract module needs no composer.
  The S3 pins (`contracts-composition`, `contract-builders`, `contracts-object`, the type tests)
  passed unchanged on the base and on the branch.
- **Mutations**, each reverted:

  | Mutation | Caught by |
  |---|---|
  | `pagination.ts` (kit-contracts) imports `type { JobType } from './jobs'` | `kit:boundaries` (+1 line, `kit-contracts -> shell`); kit-only: no-kit-imports-a-composer, no-kit-contracts-edge, baseline (3). On the base the lint said ok |
  | The kit-contracts exclusion of `APP_CONTRACT_FILES` dropped | kit-only: claimed twice, the by-package classification (3) |
  | The own-host-directory edge not declared | kit-boundaries-lib host fixture |
  | The `host/**` shell glob dropped | kit-boundaries-lib (the real map leaves guide's file unclassified) |
  | `ping.ts` takes `JobOf` from `@rocketflare/shared/jobs` again | `kit:boundaries` (+1 line, `plugin:example-feature -> shell`) |
  | `testContracts()` answers core-only contracts | the example plugin's contracts test (2) |

- **Baseline 10 → 3** (`kit:boundaries --update`, removals only):
  - the five `packages/shared/src/{ai/agents,features,jobs,permissions,realtime}.ts ->
    packages/shared/src/units.ts [shell: kit-contracts -> shell]`: the importer is the shell now,
    and the shell may import anything; true because the files only publish the app's object.
  - `apps/web/src/plugins/types.ts -> packages/shared/src/plugins/index.ts [shell, type-only:
    kit-sdk -> shell]`: the import is re-pointed to `plugins/types.ts` (kit-contracts).
  - `apps/web/src/plugins/example-feature/tests/config/contracts.test.ts ->
    packages/shared/src/plugins/index.ts [shell: plugin:example-feature -> shell]`: re-pointed to
    `plugins/api`.
  Left: the two `kit-mcp` Cloudflare type lines and the SSO policy line (step 12).
  `kit:thin-pages` 0 of 78. Wide-parameter measure unchanged (no Database or AppConfig parameter in
  any moved file): `Database` 345, `AppConfig` 110, per package as before; no ceiling moved.
- **`packages/shared/src` by package after S6.** kit-contracts (51): `access-requests`, `activity`,
  `admin`, `api-keys`, `auth`, `branding`, `budgets`, `domain-grants`, `errors`, `files`, `gate`,
  `groups`, `home`, `idp`, `mcp`, `notifications`, `oauth`, `pagination`, `paths`,
  `tenant-settings`, `tenants`, `uploads`, `user-settings`; `ai/{agent-models, agui, artifacts,
  audit, chat, config, decisions, embeddings, evals, governance, interrupts, knowledge-facts,
  models, pricing, prompts, traces, usage}`; `kit/{agent-timeline, agents, contracts, features,
  jobs, permissions, realtime, registry, units}`; `plugins/{api, types}`. Shell (13, plus each
  domain's tree): `app`, `units`, `contracts`, `index`, `jobs`, `features`, `permissions`,
  `realtime`, `ai/{agents, agent-timeline, index, example-agents}`, `plugins/index`; domains
  `example-hr/index`, `example-sales/index`. Plugin: `plugins/example-feature/index`.
- **Bundles**, the base against the branch (`wrangler deploy --dry-run --outdir` with both
  configs, `pnpm web build:ui`, the CLI build), measured twice with the same result: `fe672709`
  against the slice's commit, and `kit/1.0-phase-a` at d0fee5fb against the merge. Not byte-identical, for one cause: the example
  plugin's shared module now imports its runtime helpers from `../api` (`plugins/api.ts`) instead
  of `../../pagination`. The Worker (both configs): the same 1069 modules, every module's text
  identical once esbuild's numbered names are normalised, except that one module, whose init calls
  `init_api()` where it called `init_pagination()`; the order of 592 modules shifts with it (all
  pure contract modules, already in the bundle). The UI: 98 files, every chunk identical with
  hashes normalised except `index-*.js`, one byte shorter (the same reordering, minified names).
  The CLI: the same 69 modules, identical text, 39 in a different order. Rebuilt with only that
  module's base imports restored, the UI (all 98 files), both `worker.js` and `cli.js` are
  byte-identical to the base; the source maps differ by the embedded sources of the edited files
  and `README.md` by its timestamp.
- **Plugins**, unmodified, from their tags into a scratch clone of the branch after merging
  `kit/1.0-phase-a` (d0fee5fb, S9b), installed as `kit.yml`'s plugins job does (`plugin add …
  --subdir plugins/<id> --apply --allow-dirty`, then `db:generate --name plugin-<id>-<version>`,
  then the tree staged): the plan lines `Plugin analytics@3.17.0`, `Plugin web-knowledge@3.17.0`,
  `Plugin inbox@3.16.0`, `Plugin connectors@3.16.0`, `Plugin guide@3.16.0` (public), `Plugin
  sites@0.13.1`, `Plugin sso@0.11.0` (commercial, the local checkout at its tags); every migration
  applied to the scratch check (54). `plugin check`: 8 plugins check out (the same web-knowledge
  note as S7). `pnpm kit:boundaries` ok with all of them installed (1741 files, 3 lines): guide's
  host file classifies. Typecheck, the CLI suite (124), `pnpm web build:ui` (243 chunks), every
  plugin's ui and api tests pass. Config: 717 of 718; the one failure,
  `sites-bundles.test.ts` "the admin entry chunk carries no Puck, Tiptap or blocks" (the entry
  chunk contains `sites.unknown`), **is the base's**: it fails the same way on a scratch of
  `kit/1.0-phase-a` at d0fee5fb with only the sites plugin installed, and on this branch with S6's
  one runtime-affecting edit reverted. Earlier slices' runs skipped that block (it runs only when
  `dist/ui` exists). For step 7 U8, whose grouping rule owns the main chunk. Not run there: the
  whole web suite with the plugins installed.
- Not verified: a `wrangler dev` run (no runtime change beyond one module's init order, which the
  bundle comparison shows); a copy upgrading over the porting note.
