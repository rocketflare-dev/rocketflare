# @rocketflare/kit-contracts

The wire shapes: zod schemas and the types inferred from them for every kit route, record, event
and job, the route contracts the kit's clients call, and the builders that turn an app's units into
closed sets (agent keys, job types, CASL subjects, feature flags, realtime roots). The server
validates with them, the UI and the CLI parse the same responses with the same schemas.

**Not here:** the app's own contracts and the composed sets (the app's `packages/shared`, below);
any behaviour (the services that answer a contract are in `kit-core`, `kit-ai`, `kit-agents`,
`kit-mcp`); a database table (its columns are the server package's; where a contract mirrors a
column enum, both say so).

## Where it sits

Imports: no kit package. Its only dependencies are `zod`, type-only `@casl/ability` and, in
`ai/agui.ts` alone, `@ag-ui/core`.

Imported by: `@rocketflare/kit-core`, `@rocketflare/kit-ai`, `@rocketflare/kit-agents`,
`@rocketflare/kit-mcp`, `@rocketflare/kit-platform-cloudflare`, `@rocketflare/kit-ui`,
`@rocketflare/kit-sdk`, `@rocketflare/kit-cli`, and the tooling and the test and eval kits,
`@rocketflare/kit-tools`, `@rocketflare/kit-testkit`, `@rocketflare/kit-evals`. The app imports it from `apps/web`, `apps/cli`,
`apps/evals` and `packages/shared`.

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app. kit-contracts is first: it imports none, and it bundles into the browser,
the Worker and the CLI alike.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the envelope every response uses (errors, pagination, paths), and one file per smaller area: activity, admin, branding, budgets, files, home, notifications, uploads, mcp and its OAuth server (oauth) |
| `internal/` | the kit-internal `gate` module: the contract of `pnpm gate --list --json`, which kit-tools' gate prints and its tests parse |
| `registry/` | the generic halves the app composes: the type registry, the builders of the closed job, agent, feature, realtime, role and subject sets |
| `registry/internal/` | the kit-internal `name` module: the kit's own name, which names its spans and span attributes and which no plugin id may contain |
| `routes/` | one route contract per app router, named like the router (`routes/members` ↔ `api/routes/members.ts`) |
| `ai/` | the records of kit-ai and kit-agents: chat, AG-UI, models, knowledge, agents' asks, artifacts, audit, governance, evals |
| `ai/internal/` | the kit-internal AI records: per-model request rules (`models`), the decision contract behind `ctx.decide` (`decisions`), traces (`traces`) |
| `org/` | the organisation's records: tenants, membership and invitations, tenant settings, groups, domain grants |
| `identity/` | who a person is and how they sign in: the session bootstrap, profile and preferences, API keys, access requests, linked providers, IdP events |
| `identity/internal/` | the kit-internal IdP identity-event contract (`idp`) |
| `plugins/` | the plugin manifest types and the plugin API contracts |

Outside `src/`: `type-tests/` and the two programs `tsconfig.kit.json` and
`tsconfig.kit-fixture.json`. The package's `typecheck` compiles `registry/` twice more: alone,
with nothing registered (core members only; `AgentKey` is `never`, `type-tests/kit-alone/`), and
against a one-unit fixture registry (`type-tests/kit-fixture/`). The type tests sit outside `src/`
so an app's registered program never sees them.

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. An app, a
  domain or a plugin imports it by name, `@rocketflare/kit-contracts/<subpath>`
  (`@rocketflare/kit-contracts/org/tenants`). The kit records every public name and its
  signature, and changes one only through a deprecation.
- **Kit-internal:** listed in `exports` under an `internal/` folder
  (`@rocketflare/kit-contracts/ai/internal/models`). Another kit package may import it; an app or
  a plugin never does.
- **Private:** not listed in `exports`, so it does not resolve by name at all. Only this package's
  own files import it, by a relative path (`paths.ts`, `gate.ts`, `identity/linked-providers.ts`).

An app or a plugin imports public subpaths only. An import containing `/internal/` is wrong
outside the kit, and an import of a private module does not resolve. Import the module, never a
barrel: there is no root export, so a bundle carries only the contracts its code reads.

**`packages/shared` (the app's `@rocketflare/shared`).** It holds the app's contracts: the unit
lists (`units.ts`, `app.ts`), the one contracts object (`contracts.ts`), the five composers
(`ai/agents.ts`, `jobs.ts`, `permissions.ts`, `features.ts`, `realtime.ts`), the example agents'
unit (`ai/example-agents.ts`), the barrels, and each domain's and plugin's contracts. Beside them
sits a stub for every public module of this package at its old path
(`packages/shared/src/tenants.ts` is `export * from '@rocketflare/kit-contracts/org/tenants'`), so
a published plugin built against an older kit still imports `@rocketflare/shared/<module>`. A stub
is one class identity with the package module. New code imports this package by name. The app's
side is described in `packages/shared/KIT.md`.

## How it works

**Naming.**

- `<thing>Schema` is a response or entity shape (`memberSchema`, `sessionResponseSchema`);
  `<thing>RequestSchema` a request body (`inviteMemberRequestSchema`); `<thing>QuerySchema` query
  parameters.
- `type <Thing> = z.infer<typeof <thing>Schema>` is exported next to it; never a hand-written
  duplicate.
- Timestamps are `z.coerce.date()` (JSON carries strings); a nullable column is `.nullable()`,
  not `.optional()`.
- jsonb columns are typed from here (`TenantSettingsJson`, `UserPreferences`, `NotificationData`,
  `ActivityMetadata`).

**The generic halves (`registry/`).** Five sets are the kit's members plus every unit's: agent
keys, job variants, CASL subjects, feature keys and the `access.changed` realtime roots. Each is
built in two halves: a generic half here, which imports nothing app-owned, and the app's composer,
which calls the builder with the app's units.

- `units.ts`: `ContractUnit` (the fields a builder reads), `DeclaredBy`, `KeysOfEach`,
  `JobVariant`. `registry.ts`: `KitRegistry`, `RegisteredUnits`, `RegisteredBindings`.
- `jobs.ts`: every core payload schema, `CORE_JOB_VARIANTS`, `buildJobSchemas(units)`,
  `JobSchemasFrom<U>` / `JobEnvelopeFrom<U>` / `JobInputFrom<U>`, `jobEnvelopeBaseSchema`.
  `CORE_JOB_VARIANTS` is the one list: both unions and both type lists are derived from it,
  including `document.index` (`{ tenantId, documentId }`, re-index a `documents` row).
- `agents.ts`: the run lifecycle, the event schemas, `AgentMeta`, the policy and stream constants;
  `buildAgentContracts(units)` → `AGENT_KEYS`, `isAgentKey`, `agentKeySchema` and every schema
  embedding it (the roster, the run row and its list, create, batch and with-events shapes,
  bindable agents, stats, `agentRunTimelineSchema`); `AgentKeyFrom<U>`, `AgentContractsFrom<U>`,
  `agentKeyBaseSchema`. `agentKeySchema` is a refined `z.string()`, not a `z.enum`: the kit owns no
  agent, so the list may be empty. Nothing derives JSON Schema from it. Also here:
  `ACTIVE_RUN_STATUSES` and `CLAIMABLE_RUN_STATUSES` (a parked run holds the exclusive slot but is
  not claimable: the resolve route flips it back to `running` first), `AGENT_RESUME_EVENT` and
  `WORKFLOW_EVENT_TYPE_PATTERN` (Workflows event names allow only letters, digits, `-` and `_`; a
  `.` is `workflow.invalid_event_type`, which no Node test would catch), `MAX_INTERRUPT_ROUNDS`,
  and the `RUN_STREAM_*` cadence constants.
- `agent-timeline.ts`: the timeline's entry kinds and entry schema.
- `features.ts`: `FeatureDefinition`, the states, `CORE_FEATURES`, `CORE_FEATURE_FLAGS`,
  `featureBucket` (**a wire format: changing it reshuffles every live rollout**), and
  `evaluateFlagIn` / `evaluateFeaturesIn`, the one implementation of the environment-then-rollout
  precedence, over a registry they are handed; the two request schemas; `buildFeatures(units)` →
  the registry and `featureNameSchema`; `buildFeatureContracts(units)` → that plus every flag
  contract embedding it and `evaluateFlag` / `evaluateFeatures` bound to the registry. A flag is
  configuration, not a permission: nothing here touches CASL.
- `permissions.ts`: `ACTIONS`, `CORE_SUBJECTS`, `FeatureSubject`, `SubjectsFrom<U>`,
  `AppAbilityFrom<U>`, `roleSchema`, the packed-rule schemas (types only where units are
  concerned: a packed rule is loose strings on the wire). `subjects.ts` and `roles.ts`: the
  subject and role contracts; a role on an output is `heldRoleSchema`, which passes a role the
  app no longer declares.
- `realtime.ts`: the event schemas and `buildRealtime(units)`.
- `contracts.ts`: `buildKitContracts(units)` → `{ units, jobs, agents, features, realtime }`, the
  builders' outputs as one object; `KitContractsFrom<U>`, the registered `KitContracts`, and
  `KitContractsSlice<K>` (the members a consumer reads, `units` always included).
- Each module also exports the **registered** types (`JobType`, `JobEnvelope`, `JobOf`,
  `AgentKey`, `AgentRun`, `FeatureName`, `Subjects`, `AppAbility`, `PackedRule`…): the same
  `…From<U>` over `RegisteredUnits`, for generic code. Inside an app they are exactly the composed
  ones.

**How an app registers.** The app's `packages/shared/src/units.ts` builds its contracts object once
and registers its unit tuple once, by augmenting the module that declares the interface:
`declare module '@rocketflare/kit-contracts/registry/registry' { interface KitRegistry { units: … } }`
(a re-export is TS2664). The registry's second key, `bindings`, is filled from the web app
(`apps/web/src/env.ts`), never from here, since this package names no platform type;
`RegisteredBindings` is that type in the app and `Readonly<Record<string, unknown>>` with nothing
registered (both type-test programs assert it). Two more keys come from the same file:
`emailMessage` (an email handler's message, `RegisteredEmailMessage`) and `objectBucket` (an
upload target's deprecated `bucket`, `RegisteredObjectBucket`). The server hands the contracts
object to kit code as `kit.contracts` (a request's `contractsOf(c)`, a job's, task's or agent's
`ctx.contracts`), and the UI reads it through `createKitUi({ contracts })` and `useContracts()`.

**A contract that embeds a composed schema is a builder output**, never a module importing a
composer. Decide per field: a contract on an API boundary (a request, a response, a row the UI
parses) embeds the closed schema the builder made, so an unknown agent or flag is refused where it
always was; code that only carries a key (a row it does not validate, a log line) takes the
`…BaseSchema`.

**Route contracts (`routes/`).** One module per app router, over `routes/contract.ts`
(`defineRoute`, `pathOf`, `responseSchemaOf`, `RouteResponse`, `RouteQuery`, `RouteBody`,
`RouteSlice`). A contract is an id, the method, the path template (`:id` holes), `params`,
`query`, `body`, `response`, `answer` (`json | ndjson | sse | redirect`), `stream` (an `sse`
route's only: the `terminal` event types it ends on, and what a close without one means,
`reconnect` from the `cursor` query field or `cancelled`, so the response is the schema of one
frame's event), `status`, `errors` (only those a caller branches on, each `{ status, code, when }`)
and `auth`. `defineRoute` is marked free of side effects, so a bundle keeps only the contracts its
code reads; a module whose schemas pull in `@ag-ui/core` stays apart from one eager code imports
(`routes/agents-stream.ts` beside `routes/agents.ts`), and so does what the first page calls
(`routes/session.ts` beside `routes/auth.ts`, `routes/pending-invitations.ts` beside
`routes/invitations.ts`). A contract binds existing schemas, never redefines one; one that embeds
the app's agents or flags is a function of `KitContractsSlice<…>`.

**The modules, by area.**

- Root: `errors.ts` (the envelope `{ error, statusCode, code?, details? }` and every code),
  `pagination.ts`, `activity.ts`, `admin.ts`, `notifications.ts`, `budgets.ts`, `home.ts`, `mcp.ts`,
  `oauth.ts`; `branding.ts` (`brandingSchema`, the branding half of `GET /api/health`,
  `LOGIN_PANEL_ARTS`, `taglineSchema` (one line, at most 160 characters), `brandAssetUrlSchema`
  (`https:` or root-relative only); kit-core's config validates the `[vars]` with the same
  schemas); `files.ts` (`FILE_SCOPES` / `fileScopeSchema`, `MAX_UPLOAD_BYTES`, the avatar, inline
  and embeddable MIME lists, kept separate on purpose because served inline and framable are
  different properties, `EMBEDDABLE_IMAGE_MIME_TYPES` (raster images a plugin route may frame
  through `ctx.embeddable`, never SVG), `filePath(id)`, `fileSchema`, `uploadResponseSchema`);
  `uploads.ts` (the direct upload: `CORE_UPLOAD_TARGETS`, `UPLOAD_TARGET_PATTERN` (`<name>` or
  `<plugin id>.<name>`), `UPLOAD_URL_TTL_SECONDS`, `createUploadRequestSchema`,
  `createUploadResponseSchema`; the confirm is `confirmUploadRoute` in `routes/uploads.ts`).
- `org/`: `tenants.ts` (roles, slugs, members, invitations: one module for the tenant, membership
  and invitation records), `tenant-settings.ts`, `groups.ts` (`groupSchema` with `typeName` and
  `memberCount`, `groupRefSchema` (what the auth context, a member row and a restricted resource
  all carry), `myGroupsSchema`, the request schemas, `resourceVisibilitySchema` (`tenant | groups`),
  `resourceAccessSchema` and `isPrivateSelection()`: a `groups` selection with nothing in it means
  owner and admins only, which the UI warns about and does not block), `domain-grants.ts`. A role
  on an input is the app's `contracts.roles.assignableRoleSchema` (the `…SchemaFor(assignable)`
  request builders in `org/tenants.ts` and `identity/access-requests.ts`; `tenantRoleSchema` is the
  kit's four).
- `identity/`: `auth.ts` (the session and sign-in), `api-keys.ts`, `access-requests.ts`,
  `user-settings.ts` (profile and preferences), `linked-providers.ts`; `internal/idp.ts`.
- `ai/`:
  - `config.ts`: `aiProviderSchema` (a new provider is appended last: the column is a text enum,
    mirrored in kit-ai's `models/tables/ai-configs.ts`; `typesafe` serves `decisions` only),
    `AI_SCOPES` (`chat | embeddings | decisions | rerank`; a rerank row is `openai_compatible`, a
    Cohere-style `/rerank`, or `workers_ai`), the readiness `source`
    (`tenant | platform | fallback | none`; `fallback` is decisions answered by the chat model),
    `thinkingSchema` and the `THINKING_*` bounds, `aiConfigSchema` (a sanitised row:
    `hasCredential`, never a key), `upsertAiConfigRequestSchema` (`apiKey` write-only),
    `DEFAULT_MODELS`, `PROVIDER_PRESETS` / `presetsFor` (vendors are data, not enum values), and
    **`EMBEDDING_DIM = 1024`** (the `chunks.embedding` column width: a change is a migration).
    `GET /api/ai/config/providers` answers `aiProvidersResponseSchema`; the catalogue is server
    data in kit-ai's `models/providers.ts`, so the schema passes anything newer through.
  - `internal/models.ts`: per-model request rules, `modelTraits(provider, model)` →
    `{ thinking, thinkingOff, thinksAnyway, forcedToolChoice, sampling }`; an unrecognised id gets
    the newest generation's rules. Read by the adapters, the upsert route and the settings form.
  - `chat.ts`: conversations, messages, token usage, tool-call records, request bodies,
    `MAX_MESSAGE_LENGTH`, `CHAT_MAX_TOOL_TURNS` and the history budget
    (`CHAT_HISTORY_MAX_MESSAGES` as a backstop; the real budget is the `CHAT_HISTORY_MAX_CHARS`
    var). The stored half; the wire protocol is `agui.ts`.
  - `agui.ts`: the AG-UI wire protocol (`@ag-ui/core` schemas; the one file allowed to import
    it): `kitAguiEventSchema` (exactly the events the server emits, never the full set),
    `KIT_CUSTOM_EVENTS` and `parseKitCustom` (the `kit.` CUSTOM namespace where every kit-specific
    meaning lives, including `kit.document` and `kit.entity`), `chatRunResultSchema`,
    `toAguiInterrupt(row)` (the row is the truth, the protocol shape a projection of it; a pause
    and its answer need no new event), `kitRunAgentInputSchema` and `readRunAgentTail`
    (`POST /api/agui/run`: the server holds the transcript, the client supplies the tail).
  - `interrupts.ts`: asks. `AGENT_INTERRUPT_KINDS` (`approval · choice · input · form`, closed),
    `agentInterruptSpecSchema` (the typed `spec` column), the payload schemas,
    `interruptPayloadSchema(spec)` and `formValuesSchemaFor(fields)` (the one validator the route
    and the UI both call), `INTERRUPT_REJECTION` / `rejectionFor` (a declined approval stops the
    run; any other decline is an answer the model is told), `aguiReasonFor`,
    `agentRunInterruptSchema` (`key` is mandatory: `UNIQUE (run_id, key)` stops a re-entered step
    asking twice), `resolveInterruptRequestSchema` (AG-UI's own `ResumeEntry` vocabulary; there is
    deliberately no second `approved` boolean), the inbox contracts and steering.
  - `internal/decisions.ts`: `ctx.decide`'s contract in TypeSafe's vocabulary (`noul`, `choice`
    and `score` questions; ids `[A-Za-z0-9_.-]{1,64}` so every provider accepts them as tool-schema
    properties; at most 100 questions), `DECISION_METHODS` (`typesafe | llm_self_report`), the
    decision row and event, and the confidence formulas both engines and the UI read.
  - `artifacts.ts`: what a run produces that a person opens (`document` and `file` carry ids, never
    content; `key` is the upsert key; size caps live here, not in the column).
  - `agent-models.ts`, `prompts.ts` (`promptKeySchema`, kebab-case; `interpolatePrompt()`,
    `{{var}}` with an unknown one left visible), `usage.ts`, `pricing.ts` (`MODEL_PRICES` in USD
    per million tokens, longest-prefix match, `priceFor`, `estimateCostMicrocents`: the one place
    to correct rates; an unknown model is `null`, never a guess), `evals.ts` (the dataset line, a
    promoted case naming the message or run, never the tenant; feedback; the export, with
    `containsTenantData: true`), `internal/traces.ts`, `audit.ts`, `governance.ts`.
  - `embeddings.ts`: documents and search (`documentSchema` never carries text or vectors, the
    search request and hits, the facets, the reading window `DOCUMENT_WINDOW_CHARS` and
    `windowStart()`, `documentCardSchema` and `documentPath()` (the one place the viewer route is
    written), and the pure `documentCardsFromToolResult()` / `documentCardsFromToolCalls()` the chat
    stream, the run projection and the UI all share).
  - `knowledge-facts.ts`: knowledge facts. `entityTypeSchema` (a type is `<unit id>.<name>`; a bare
    name is refused), the fact states, `SOURCE_TRUST`, `isPreferredOver` / `preferredFact` (which
    side of a disagreement an answer leads with: derived, never stored), the entity card, the
    review requests, the chat entity card and `entityPath(type, id)` (the one place the entity
    page's route is written). Its CASL subject is `KnowledgeFact`; its error codes (`fact_conflicting`,
    `fact_conflict_needs_admin`, `fact_not_reviewable`, `entity_settled`, `entity_target_not_found`,
    `entity_type_not_promotable`) are in `errors.ts`.
- `plugins/`: `types.ts` (`SharedPlugin`, `PLUGIN_ID_RE` / `isPluginId`, and the per-plugin
  derivations over `DeclaredBy`), `api.ts` (the plugin contract entry: `FeatureDefinition`,
  `SharedPlugin` and the pagination helpers, reaching no app-side file).

## Where a new thing goes

- **A route's request and response:** `routes/<router>.ts`, named like the app's router, binding
  schemas defined in the area module (`org/`, `identity/`, `ai/`, a root file). Contracts first:
  the schema here, then the route's `validate()`, then the UI and CLI parse with it.
- **A record:** the module of its area. A new area with one module: a root file; with more: a
  folder that mirrors the server package's.
- **A job type:** a payload schema and one variant in `CORE_JOB_VARIANTS` (`registry/jobs.ts`),
  then its handler on the owning package's unit (`jobHandlers` in its `unit.ts`). There is no
  switch to keep in step: the handler table's mapped type is the check. A breaking payload change
  is a new type (`email.send.v2`): the type string is the version seam.
- **An ask kind:** the literal in `AGENT_INTERRUPT_KINDS`, a variant in `agentInterruptSpecSchema`,
  a payload schema, and arms in `INTERRUPT_REJECTION`, `AGUI_REASON_FOR_KIND` and
  `interruptPayloadSchema` (all exhaustive, so the compiler is the checklist), then one UI branch.
- **An AI provider:** the value in `AI_PROVIDERS` and `DEFAULT_MODELS` (`ai/config.ts`), mirrored
  in kit-ai's column enum. A vendor on an existing wire format is a `PROVIDER_PRESETS` entry only.
- **A streamed event:** an AG-UI type in `kitAguiEventSchema` or a member of the `kit.` CUSTOM
  namespace in `ai/agui.ts`. The UI drops frames it cannot parse, so the server may lead.
- **A realtime event type:** the enum (`realtimeEventTypeSchema`) and its roots in
  `CORE_REALTIME_INVALIDATIONS`, both in `registry/realtime.ts` (a UI test checks every root is a
  `queryKeys` family).
- **A file scope:** `FILE_SCOPES` in `files.ts`, the one list: kit-core's `files` table takes its
  `scope` enum from it.
- **Making a resource restrictable:** `visibility` and `groups: z.array(groupRefSchema)` on its
  schema here; a `visibility` column, a junction table and a `visible<Resource>(scope)` predicate
  in a `VisibilityResource` on the owning unit, server-side. Never infer "restricted" from the
  presence of grant rows.
- **An app's own job, agent, flag or subject:** not here. Each is a unit slot (`SharedPlugin.jobs`,
  `agentKeys`, `features`, `subjects`) declared in the domain's or plugin's contracts and merged in
  by the app's composer; an app never edits a kit literal.

## Rules you must not break

- **Imports: `zod`, sibling files, type-only `@casl/ability`, and `@ag-ui/core` in `ai/agui.ts`
  alone.** This package bundles into the browser and the CLI, so nothing with a platform API may
  enter. `@ag-ui/core` is allowed because it is zod schemas with no platform API, and because AG-UI
  is a wire format the server and the UI must validate with the same runtime schema. A fifth
  dependency needs the same written justification. Test:
  `apps/web/tests/config/shared-imports.test.ts`.
- **`registry/` never reaches the app.** Its import closure, type-only edges included, stays
  clear of the unit lists, the plugin barrel, a plugin's or domain's tree, the example agents and
  the composers. Need something app-shaped? Take it as an argument or a type parameter. Tests:
  `shared-imports.test.ts` checks the closure; the `tsconfig.kit.json` program proves it compiles
  alone.
- **A unit's contract never imports a type derived from the unit list** (the registered unions
  here, or the composers'): the tuple would refer to itself (TS2456, or the list collapsing to
  `any`). Use the plain contracts (`FeatureDefinition`, `JobVariant`, the `…BaseSchema`s). Test:
  `shared-imports.test.ts`.
- **Generic code never switches exhaustively over a registered union; it takes a table keyed by
  it.** A `switch` exhaustive under one app's units is not under another's, and package source is
  re-checked under each app's registry. No guard can see this one yet.
- **`ai/interrupts.ts` imports neither `@ag-ui/core` nor `registry/agents.ts`**, which imports it:
  two zod modules in a cycle crash at module evaluation, not at compile time.
- **The route contracts are pinned.** Tests: `packages/kit-contracts/tests/config/route-contracts.test.ts`, the
  UI's `packages/kit-ui/tests/ui/route-pins-*.test.tsx` and the CLI's `packages/kit-cli/tests/cli/route-pins.test.ts`.
- **No product name** in a contract a client sees (codes, messages, token prefixes).

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the web app's vitest
projects (`api`, `ui`, `config`): the app is their host. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the app's shell by `@/…`. `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository,
`apps/web/tests/kit-only/kit-package-manifests.test.ts` holds that list and
`apps/web/tests/kit-only/test-imports.test.ts` the import rule. The API tests need the test
database (`pnpm test` starts it).

`tests/config/` (the route contracts, the contracts object, model traits, pricing, the
agents' interrupts). The app's own contract guard (`shared-imports`) stays in the app.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app, a
sealed package's tests are not collected: they ran when the kit released it. They join the
app's gate once the app patches or ejects the package (`.rocketflare.json` `ownership`,
`docs/CONCEPTS.md` §13). To run them over an
app anyway: `TEST_SEALED_PACKAGES=kit-contracts pnpm test config packages/kit-contracts/tests` (`all` names every
package); a host test of a unit the app removed can then fail.
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them: `pnpm test config packages/kit-contracts/tests`.
- One file: `pnpm test config packages/kit-contracts/tests/config/route-contracts.test.ts`.
- The package alone, with its two type-test programs: `pnpm --filter @rocketflare/kit-contracts
  typecheck`.
