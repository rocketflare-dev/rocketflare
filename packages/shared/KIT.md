# Shared Contracts (`packages/shared` — `@rocketflare/shared`, private)

Zod schemas + inferred types used by BOTH the API and the UI. Contracts first: a new or
changed API surface starts here, then the route `validate()`s with it, then the UI parses the
response with the same schema. `pnpm web test:config` covers the pure parts.

## Naming

- `<thing>Schema` — a response / entity shape (`memberSchema`, `sessionResponseSchema`)
- `<thing>RequestSchema` — a request body (`inviteMemberRequestSchema`); `<thing>QuerySchema` — query params
- `type <Thing> = z.infer<typeof <thing>Schema>` exported next to it; never a hand-written duplicate
- Timestamps are `z.coerce.date()` (JSON carries strings); nullable columns are `.nullable()`, not `.optional()`
- jsonb columns are typed from here (`TenantSettingsJson`, `UserPreferences`, `NotificationData`, `ActivityMetadata`)

## The kit's contracts and the app's composition (`src/kit/`, `units.ts`)

Five sets are the kit's members plus every unit's: agent keys, job variants, CASL subjects, feature
keys and the `access.changed` realtime roots. They are built in two halves.

- **`src/kit/` — generic, imports nothing app-owned.** `units.ts` (`ContractUnit`, the fields a
  builder reads; `DeclaredBy`, `KeysOfEach`, `JobVariant`), `registry.ts` (`KitRegistry`,
  `RegisteredUnits`, `RegisteredBindings`), and one module per set: `jobs.ts` (every core payload schema,
  `CORE_JOB_VARIANTS`, `buildJobSchemas(units)`, `JobSchemasFrom<U>` / `JobEnvelopeFrom<U>` /
  `JobInputFrom<U>`, `jobEnvelopeBaseSchema`), `agents.ts` (the run lifecycle, the event schemas,
  `AgentMeta`, the policy and stream constants as plain exports; `buildAgentContracts(units)` →
  `AGENT_KEYS`, `isAgentKey`, `agentKeySchema` AND every schema embedding it — the roster, the run
  row and its list/create/batch/with-events shapes, bindable agents, stats, `agentRunTimelineSchema`;
  `AgentKeyFrom<U>`, `AgentContractsFrom<U>`, `agentKeyBaseSchema`), `agent-timeline.ts` (the
  timeline's entry kinds and entry schema), `features.ts` (`FeatureDefinition`, states,
  `CORE_FEATURES`, `CORE_FEATURE_FLAGS`, `featureBucket`, `evaluateFlagIn` / `evaluateFeaturesIn`
  over a registry they are HANDED, the two request schemas; `buildFeatures(units)` → the registry
  and `featureNameSchema`; `buildFeatureContracts(units)` → that plus every flag contract embedding
  it and `evaluateFlag` / `evaluateFeatures` bound to the registry; `FeatureNameFrom<U>`,
  `FeatureContractsFrom<U>`, `featureNameBaseSchema`, `featureFlagEvaluationBaseSchema`),
  `permissions.ts` (`ACTIONS`, `CORE_SUBJECTS`, `FeatureSubject`, `SubjectsFrom<U>`,
  `AppAbilityFrom<U>`, `roleSchema`, the packed-rule schemas — types only where units are
  concerned, a packed rule is loose strings on the wire), `realtime.ts` (the event schemas,
  `buildRealtime(units)`). Each module also exports the REGISTERED types (`JobType`, `JobEnvelope`,
  `JobOf`, `JobEnvelopeSchema`, `AgentKey`, `AgentRun`, `AgentInfo`, `AgentRunTimeline`…,
  `FeatureName`, `FeatureFlag`, `FeatureFlagEvaluation`…, `Subjects`, `AppAbility`, `PackedRule`) —
  the same `…From<U>` over `RegisteredUnits` — for generic code. Not re-exported from `index.ts`
  (the names would collide with the composers'); import `@rocketflare/shared/kit/<module>`.
- **A contract that embeds a composed schema is a builder output**, never a module importing a
  composer. Decide per field: a contract on an API boundary (a request, a response, a row the UI
  parses) embeds the CLOSED schema the builder made, so an unknown agent or flag is refused where
  it always was; code that only carries a key (a row it does not validate, a log line, the
  evaluator's input) takes the `…BaseSchema`.
- **The app composes.** `units.ts` builds `CONTRACT_UNITS` = the example agents' unit
  (`ai/example-agents.ts`, where `CORE_AGENT_KEYS` lives) + `SHARED_UNITS`, and registers it ONCE:
  `declare module './kit/registry' { interface KitRegistry { units: typeof CONTRACT_UNITS } }`
  (augment the module that DECLARES the interface — a re-export is TS2664). The five composers are
  a builder call plus re-exports: they call the builders with `CONTRACT_UNITS` and export the names
  they always did; their closed types are `…From<typeof CONTRACT_UNITS>` (or `z.infer` of the
  schema they destructured), so `JobType` here and `JobType` in `kit/jobs.ts` are one type.
  `ai/agent-timeline.ts` and the two barrels only re-export; they are app-side for that reason, and
  `shared-imports.test.ts` checks that nothing else in `src/` reaches the unit lists.
- **So the composers are the app's files, not the kit's.** The five, `ai/agent-timeline.ts` and the
  two barrels hold no logic of their own: every builder, generic schema and registered type is in
  `kit/<module>`, and the composers only publish the app's contracts object under the names they
  always had. They sit with `units.ts`, `app.ts`, `contracts.ts` and `ai/example-agents.ts` on the
  app side; every other file in `src/` outside a unit's tree is the kit's and imports none of
  them, type-only included. Published plugins still import them at the same paths; new plugin
  code takes a type from `@rocketflare/shared/plugins/api` or `kit/<module>` and a value from its
  context (`ctx.contracts`).
- **One contracts object.** `kit/contracts.ts` has `buildKitContracts(units)` →
  `{ units, jobs, agents, features, realtime }` (the four builders' outputs, one object),
  `KitContractsFrom<U>`, the registered `KitContracts`, and `KitContractsSlice<K>` (the members a
  consumer reads, `units` always included). `units.ts` builds it ONCE as `contracts` (beside the
  tuple: `contracts.ts` importing `units.ts` while `units.ts` imported it would be a cycle) and
  the five composers DESTRUCTURE from it, so a composer's runtime name is the object's member.
  `@rocketflare/shared/contracts` is its public path, app-side, not in the `index.ts` barrel. The
  server hands it to kit code as `kit.contracts` (a request's `contractsOf(c)`, a job, task or
  agent context's `ctx.contracts`), and to the kit's UI through its assembly
  (`createKitUi({ contracts })` in `apps/web/src/ui/kit.ts`, read with `useContracts()`); kit code
  never imports a composer for a VALUE, and a type it names comes from `kit/<module>`, which is
  the same type.
- **The registry's second key, `bindings`, is filled from the web app**, never from this package
  (which names no platform type): `apps/web/src/env.ts` declares
  `declare module '@rocketflare/shared/kit/registry' { interface KitRegistry { bindings: AppBindings } }`.
  `RegisteredBindings` is that type in the app and `Readonly<Record<string, unknown>>` with nothing
  registered (both type-test programs assert it); kit code types `env` with it and passes it on.
  Two more keys come from the same file, for the plugin API's last platform types:
  `emailMessage` (`ForwardableEmailMessage`, an email handler's message → `RegisteredEmailMessage`)
  and `objectBucket` (`R2Bucket`, an upload target's deprecated `bucket` → `RegisteredObjectBucket`). The example
  agents' input/output schemas live with their keys in `ai/example-agents.ts`; `ai/agents.ts`
  publishes them through `units.ts`.
- **Compiled twice more.** `typecheck` also runs `tsconfig.kit.json` (`src/kit/` alone, nothing
  registered: core members only, `AgentKey` is `never` — `type-tests/kit-alone/`) and
  `tsconfig.kit-fixture.json` (against a one-unit fixture registry — `type-tests/kit-fixture/`).
  The type tests sit outside `src/` so the app's registered program never sees them.
- `agentKeySchema` is a refined `z.string()`, not a `z.enum`: the kit owns no agent, so the list may
  be empty. Nothing derives JSON Schema from it (tool input schemas never embed it).

## Files

`auth.ts` session/login · `linked-providers.ts` the person's linked sign-in providers · `tenants.ts` roles, slugs, members, invitations · `access-requests.ts` ·
`permissions.ts` actions/subjects/`AppAbility`/packed rules (matrix lives in `apps/web/src/permissions/`) ·
`api-keys.ts` · `tenant-settings.ts` · `user-settings.ts` · `notifications.ts` · `admin.ts` ·
`activity.ts` · `errors.ts` envelope + codes · `pagination.ts` ·
`branding.ts` — `brandingSchema` (the branding half of `GET /api/health`), `LOGIN_PANEL_ARTS`,
`taglineSchema` (one line, ≤ 160), `brandAssetUrlSchema` (`https:` or root-relative only);
`config.ts` validates the `[vars]` with the same schemas ·
`features.ts` — the composed feature-flag registry (`CORE_FEATURE_FLAGS` and `CORE_FEATURES` live
in `kit/features.ts`; the demo flag is the `example-feature` PLUGIN — `buildFeatureContracts` merges each
unit's `features` into `FEATURE_FLAGS`, keyed on `FEATURES`/`FeatureName` from `permissions.ts`;
`featureNameSchema` is a refined `z.string()` over the runtime list), `featureBucket` (**a wire format — changing it reshuffles every live
rollout**; `kit/features.ts`), `evaluateFlag`/`evaluateFeatures` (bound to the app's registry; the one
implementation of the environment-then-rollout precedence is `evaluateFlagIn` in `kit/features.ts`),
and the admin contracts. A flag is CONFIGURATION, not a permission: nothing here
touches CASL · `groups.ts` — `groupTypeSchema`/`groupSchema` (with `typeName` and `memberCount`)/`groupDetailSchema`,
`groupRefSchema` (what the auth context, a member row and a restricted resource all carry),
`myGroupsSchema`, the create/update/`addGroupMembers`/`setMemberGroups` request schemas,
`resourceVisibilitySchema` (`tenant | groups`), `setVisibilityRequestSchema`, `resourceAccessSchema`
and `isPrivateSelection()` (a `groups` selection with nothing in it means owner-and-admins only — the
UI warns, it does not block) · server ⇄ UI, no HTTP:
`realtime.ts` — `realtimeEventSchema` `{ type, tenantId, at, payload? }`, `realtimeEventTypeSchema`,
`REALTIME_INVALIDATIONS` (event type → TanStack query-key roots) + `invalidationsFor()` (one of
the five composers: `buildRealtime` unions each unit's `realtimeRoots` into `access.changed`) ·
`plugins/types.ts` + `plugins/index.ts` — `SharedPlugin`, `PLUGIN_ID_RE`/`isPluginId`, the
`SHARED_PLUGINS` barrel one line per installed plugin is written into, and the per-plugin
derivations — `DeclaredBy<P, K>` first (declared in `kit/units.ts`, re-exported here), which narrows the barrel union to the
plugins that actually DECLARE an optional field (indexing `as const` literals directly is a compile
error for a plugin that omits one, and `never` is exactly the empty contribution wanted), then
`JobTypeOf`, `AgentKeyOf`, `PromptKeyOf`, `SubjectOf`, `FeatureKeyOf` on top of it;
**no runtime import of a composer, see Rules**. A plugin's own contracts live in
`plugins/<id>/index.ts`, which is its ONE published shared surface — nothing outside the plugin may
import a deeper path, and `tests/config/plugins.test.ts` is the check ·
`jobs.ts` — re-exports the per-type payload schemas and `CORE_JOB_VARIANTS` (`kit/jobs.ts`), the
ONE list everything else is DERIVED from: `JOB_VARIANTS` = core + every unit's, `jobInputSchema` (what `enqueueJob`
takes), `jobEnvelopeSchema` (`+ id, enqueuedAt, attempt?`, what the consumer parses), `JobType` /
`CoreJobType` / `JOB_TYPES`, `JobOf<T>` ·
`files.ts` — `FILE_SCOPES`/`fileScopeSchema`, `MAX_UPLOAD_BYTES`, `AVATAR_MIME_TYPES`/`isAvatarMimeType`,
`INLINE_MIME_TYPES`/`isInlineMimeType` (served `Content-Disposition: inline`) and
`EMBEDDABLE_MIME_TYPES`/`isEmbeddableMimeType` (may ALSO be framed) and
`EMBEDDABLE_IMAGE_MIME_TYPES`/`isEmbeddableImageMimeType` (raster images a plugin route may frame through
`ctx.embeddable`, never SVG) — separate lists on purpose, because
inline and framable are different properties, `filePath(id)`, `fileSchema`/`uploadResponseSchema` ·
`uploads.ts` — the direct upload: `CORE_UPLOAD_TARGETS`, `UPLOAD_TARGET_PATTERN`
(`<name>` or `<plugin id>.<name>`), `UPLOAD_URL_TTL_SECONDS`, `createUploadRequestSchema`
(`{ target, name, contentType, size, fields? }`), `createUploadResponseSchema` (`{ uploadId, method:
'PUT', url, headers, expiresAt }`); the confirm is `confirmUploadRoute` (`routes/uploads.ts`) — `/api/uploads`, the UI's `api.upload`
and the CLI's `upload` ·
`routes/` — the route contracts the sealed clients call, one module per area
(`routes/<area>.ts`) over `routes/contract.ts` (`defineRoute`, `pathOf`, `responseSchemaOf`,
`RouteResponse`, `RouteQuery`, `RouteBody`, `RouteSlice`): an id, the method, the path template
(`:id` holes), `params`, `query`, `body`, `response`, `answer` (`json | ndjson | sse | redirect`),
`stream` (an `sse` route's, and only its: the `terminal` event types it ends on, what a close
without one means — `reconnect` from the `cursor` query field, or `cancelled` — so the response is
the schema of ONE frame's event), `status`, `errors` (only those a caller branches on, each
`{ status, code, when }`), `auth`. `defineRoute` is marked free of side effects, so a bundle keeps
only the contracts its code reads; a module whose schemas pull in `@ag-ui/core` stays apart from
one eager code imports (`routes/agents-stream.ts` beside `routes/agents.ts`), and so does what the
first page calls (`routes/session.ts` beside `routes/auth.ts`, `routes/pending-invitations.ts`
beside `routes/invitations.ts`): a contract whose arguments build a schema is kept by any bundle
that imports its module. It binds
existing schemas, never redefines one; one that embeds the app's agents or flags is a FUNCTION of
`KitContractsSlice<…>`. A kit directory, so no domain may be called `routes` ·
`jobs.ts` also carries `document.index` (`{ tenantId, documentId }` — re-index a `documents` row) ·
**`ai/`** (barrel `ai/index.ts`, deep imports `@rocketflare/shared/ai/<file>` equally valid):
`config.ts` — `AI_PROVIDERS`/`aiProviderSchema` (append LAST: the DB column is a text enum; `typesafe`
serves `decisions` only), `AI_SCOPES` (`chat | embeddings | decisions | rerank` — a rerank row is `openai_compatible` (a Cohere-style `/rerank`) or `workers_ai`; `WORKERS_AI_RERANK_MODEL`, `DEFAULT_RERANK_MODELS`, presets carry optional `scopes` and `presetsFor(provider, scope?)` filters on them), readiness `source`
`tenant | platform | fallback | none` (`fallback` = decisions answered by the chat model),
`thinkingSchema` + `THINKING_*` bounds, `aiConfigSchema` (sanitised row:
`hasCredential`, never a key), `upsertAiConfigRequestSchema` (`apiKey` write-only), `testAiConfigRequest/ResponseSchema`,
`aiReadinessSchema`, `DEFAULT_MODELS`, `ADAPTIVE_THINKING_MIN_MAX_TOKENS`, `PROVIDER_PRESETS`/`presetsFor` (vendors are data, not enum values),
**`EMBEDDING_DIM = 1024`** (the `chunks.embedding` column width — a change is a migration) ·
`models.ts` — per-MODEL request rules: `modelTraits(provider, model)` → `{ thinking: none|extended|adaptive|effort, thinkingOff, thinksAnyway, forcedToolChoice, sampling }`, `parseClaudeModel`, `anthropicModelTraits`, `openAiModelTraits`, `openAiLowestEffort`, `MODEL_TRAITS_CHECKED`; an unrecognised id gets the NEWEST generation's rules; read by the adapters, the upsert route and the settings form · `evals.ts` — `evalCaseSchema` (the dataset line: `id`, `input` string|object, `messages`,
`context` docs, `expected { output, rubric, tools, toolsMatch, contains, decisions }` (`decisions`
= decision key → question id → label), `tags`, `source` — a
promoted case names the message/run, never the tenant, `agentKey`), `EVAL_TRAJECTORY_MODES`,
feedback (`FEEDBACK_TARGETS` `message|agent_run`, `feedbackRatingSchema` `1|-1`,
`createFeedbackRequestSchema`, `feedbackSchema`, list/mine queries and responses,
`feedbackTargetParamSchema`) and `evalExportQuerySchema` (exactly one of `messageId`/`runId`) /
`evalExportResponseSchema` (`containsTenantData: true`) — `/api/feedback`, `/api/evals`, the CLI and
`apps/evals` ·
`traces.ts` — `TRACE_SPAN_KINDS` (`agent|llm|tool|retrieval|embedding|job|span`), `traceIdSchema` (32 hex), `traceSpanSchema`, `traceSummarySchema`, `traceListQuerySchema` / `traceListResponseSchema`, `traceDetailSchema`, `traceLookupParamSchema` (trace id OR uuid) — `GET /api/traces` and the CLI ·
`prompts.ts` — `promptKeySchema` (kebab-case), `PROMPT_MAX_LENGTH`, `promptDefinitionSchema`, `promptOverrideSchema`,
`updatePromptRequestSchema`, `promptWithResolvedSchema`, `interpolatePrompt()` (`{{var}}`, unknown left visible) ·
`chat.ts` — `conversationSchema`, `messageSchema`, `tokenUsageSchema`, `toolCallRecordSchema`, request bodies,
`MAX_MESSAGE_LENGTH`, `CONVERSATION_TITLE_LENGTH`, `CHAT_MAX_TOOL_TURNS`, and the history budget
(`CHAT_HISTORY_MAX_MESSAGES` backstop, `CHAT_SUMMARY_MAX_CHARS`, `CHAT_COMPACTION_MIN_CHARS`; the
real budget is the `CHAT_HISTORY_MAX_CHARS` var) — the DB-shaped half; the wire protocol is `agui.ts` ·
`agents.ts` — the composer: re-exports the generic half (`kit/agents.ts`) and `CORE_AGENT_KEYS` (the example agents' keys, declared in
`example-agents.ts` as a unit) leading `AGENT_KEYS` = those + every unit's `agentKeys`, and
`agentKeySchema` over it (a refined `z.string()`; the list may be empty), `AgentMeta<Input, Output>`
(the server attaches `run()`), `agentInfoSchema`, `agentRunStatusSchema` + `isRunActive`, `agentRunSchema`,
`createAgentRunRequest/ResponseSchema` (`deduplicated`), `agentRunListQuerySchema`, `AGENT_RUN_EVENT_TYPES`,
`agentRunEventSchema` + `AGENT_RUN_EVENT_DATA` (type → payload schema; `tool.*`/`text`/`status`/`error`
were conventional and are now contracts), `agentRunWithEventsSchema` (`+ interrupts[]`, `artifacts[]`),
`ACTIVE_RUN_STATUSES` vs `CLAIMABLE_RUN_STATUSES` (a parked run holds the exclusive slot but is NOT
claimable — the resolve route flips it back to `running` first), `AGENT_RESUME_EVENT` +
`WORKFLOW_EVENT_TYPE_PATTERN` (Workflows event names allow only letters, digits, `-`, `_`; a `.` is
`workflow.invalid_event_type`, which no Node test would catch), `MAX_INTERRUPT_ROUNDS`, the
`RUN_STREAM_*` cadence constants, and the examples' `summarizeTextInput/OutputSchema` and the rest (declared in `example-agents.ts`) ·
`agent-timeline.ts` — publishes `agentRunTimelineSchema` (built by `buildAgentContracts`) and the entry schema (`kit/agent-timeline.ts`) ·
`interrupts.ts` — human-in-the-loop: `AGENT_INTERRUPT_KINDS` (`approval · choice · input ·
form`, closed), `agentInterruptSpecSchema` (the TYPED `spec` column — an untyped jsonb blob called
`metadata` is where render bugs live), the four payload schemas + `interruptPayloadSchema(spec)` and
`formValuesSchemaFor(fields)` (the ONE validator the route and the UI both call),
`INTERRUPT_REJECTION`/`rejectionFor` (a declined APPROVAL stops the run; every other decline is an
answer the model is told), `AGUI_REASON_FOR_KIND`/`aguiReasonFor`, `agentRunInterruptSchema` (the row;
`key` is MANDATORY and `UNIQUE (run_id, key)` is what stops a re-entered step asking twice),
`resolveInterruptRequestSchema` (`status` + `payload`, AG-UI's own `ResumeEntry` vocabulary — there is
deliberately no second `approved` boolean), the inbox contracts, steering, and the `interrupt` /
`interrupt.resolved` event payloads. **It must not import `@ag-ui/core`** (that is `agui.ts` alone,
where `toAguiInterrupt` lives) **and must not import `./agents`**, which imports IT — two zod modules
in a cycle crash at module evaluation, not at compile time ·
`decisions.ts` — `ctx.decide`'s contract in TypeSafe's vocabulary: `noul`/`choice`/`score`
question schemas (`instructions`, `criteria`; ids `[A-Za-z0-9_.-]{1,64}` so every provider accepts
them as tool-schema properties), `decisionRequestSchema` (≤ 100 questions), `decisionAnswerSchema`,
`DECISION_METHODS` (`typesafe | llm_self_report`), `agentRunDecisionSchema` (the row, on
`agentRunWithEventsSchema.decisions`), the thin `decision` event payload, and TypeSafe's published
confidence formulas (`noulConfidence`, `choiceConfidence`; `scoreConfidence` is ours — the formula
is unpublished) + `decisionAnswerLabel` — the one place both engines and the UI read them ·
`artifacts.ts` — what a run produces that a person opens: `AGENT_ARTIFACT_KINDS`,
`agentArtifactDataSchema` (`document`/`file` carry IDS, never content), `agentArtifactSchema` (`key`
is the upsert key), the thin `artifact` event payload. A table rather than an event type because an
artifact is mutable, queried across runs and outlives the run; size caps live here, not in the column ·
`agui.ts` — the AG-UI wire protocol (`@ag-ui/core` schemas, the ONE file allowed to import it):
`kitAguiEventSchema` (a discriminated union over exactly the events the server emits, never the full
`@ag-ui/core` set), `KIT_AGUI_EVENT_TYPES`, `KIT_CUSTOM_EVENTS` + `kitCustomPayloadSchema` +
`parseKitCustom` (the `kit.` CUSTOM namespace where every kit-specific semantic lives, including
`kit.document` — a `documentCardSchema` for a document a knowledge tool surfaced — and
`kit.entity`, a `chatEntityCardSchema` for a knowledge-facts entity one touched),
`chatRunResultSchema` (`RUN_FINISHED.result` for a chat turn), `toAguiInterrupt(row)` (the row is
the truth, the protocol shape is a projection of it — and the HITL pause/answer need NO new event:
`RunFinishedEventSchema` already validates an `outcome` and `RunAgentInputSchema` already carries
`resume[]`), `kitRunAgentInputSchema` +
`readRunAgentTail` (`POST /api/agui/run`: the server is the transcript, the client supplies the tail) ·
`agent-models.ts` — `agentModelAssignmentSchema`, `upsertAgentModelRequestSchema` (at least one of
`aiConfigId`/`model`), `agentModelEntrySchema` (`effective.source: assignment | tenant | platform | none`) ·
`embeddings.ts` — `documentSchema` (never the text or vectors), `INGEST_TEXT_MAX_CHARS`, `ingestTextRequestSchema`,
`documentListQuerySchema`, `searchRequestSchema` (`SEARCH_MAX_LIMIT`), `searchHitSchema` (RRF `score`, `rank`,
`denseRank`/`lexicalRank`, `rerankScore` 0–1 or null), `searchResponseSchema` (`lexical: 'used' | 'no_terms'` — the query had keywords left after Postgres stopwording, or not), `searchFiltersSchema`, `documentFacetsSchema` (incl. the reader-scoped `staleEmbeddings`), and the read side: `documentContentSchema` + `documentContentQuerySchema`
(`DOCUMENT_WINDOW_CHARS` 20 000, `DOCUMENT_WINDOW_MAX_CHARS` 50 000) + `windowStart()` (snap an offset
down to a window boundary so a deep link and the reader's paging share one cache entry),
`documentPassageSchema`, `documentCardSchema` + `DOCUMENT_EXCERPT_CHARS` + `documentPath()` (the ONE
place the viewer route is written) + `documentCardFromDocument()`, and the pure
`documentCardsFromToolResult()` / `documentCardsFromToolCalls()` + `KNOWLEDGE_TOOLS` +
`documentExcerpt()` that the chat stream, the agent-run projection and the UI's persisted-message
rendering all share · `knowledge-facts.ts` — knowledge facts (D43): `EntityTypeDeclaration` + `entityTypeSchema` (`type` `<unit id>.name` — a bare name is refused, here and in `entityCardParamSchema`, `facts` a zod object of snake_case keys that must render through `z.toJSONSchema` — `entityFactsJsonSchema()` is what the extraction prompt shows), `FACT_STATES` / `OPEN_REVIEW_FACT_STATES` / `ANSWERABLE_FACT_STATES`, `SOURCE_TRUST` (strongest first) + `trustRank`, `isPreferredOver` / `preferredFact` (which side of a disagreement an answer leads with — derived from `observedAt` and trust, never stored), `ENTITY_KINDS`, `FACT_VISIBILITY` (`private` reserved), `entityCandidateSchema`, `knowledgeEntitySchema`, `factSchema`, `entityCardSchema`, `factReviewRequestSchema` / `factReviewActionSchema` / `factReviewResponseSchema`, `possibleMatchSchema` / `knowledgeReviewItemSchema`, `knowledgeReviewQuerySchema` / `knowledgeReviewListSchema`, `entityCardParamSchema`, `entityTargetSchema` (staging uuid or domain id) + `mergeEntityRequestSchema` / `promoteEntityRequestSchema` / `entityActionResponseSchema`, `factHitSchema` / `factHitGroupSchema` / `lookupFactsResultSchema` (the chat tools' answer), `entityPath(type, id)` (the ONE place the entity page's route is written), `reviewEntitySchema` (a fact review item's `entity`), `chatEntityCardSchema` + `entityCardsFromToolResult` / `entityCardsFromToolCalls` / `chatEntityCardKey` (the chat's entity card, read loosely from `lookup_facts` or `search_knowledge`'s `facts` block — the server emits it as `CUSTOM kit.entity`, the UI maps a persisted message's `toolCalls` with the same function; `CHAT_ENTITY_CARD_MAX_FACTS`); the entity card's `entity` also carries `promotable` and `reviewerUserId`; the CASL subject is `KnowledgeFact` (`permissions.ts`) and the codes `fact_conflicting`, `fact_conflict_needs_admin`, `fact_not_reviewable`, `entity_settled`, `entity_target_not_found`, `entity_type_not_promotable` (`errors.ts`) · `usage.ts` — `aiUsageSchema`, `aiUsageSummarySchema`,
`aiUsageSummaryQuerySchema` (`costMicrocents` nullable, `unpricedCalls`), `KNOWLEDGE_USAGE_FEATURES` (the `knowledge.*` feature names) · `pricing.ts` — `MODEL_PRICES`
(USD per million tokens, per provider, longest-prefix model match), `PRICES_UPDATED`, `priceFor`,
`estimateCostMicrocents`; the ONE place to correct rates, unknown model → null, never a guess. `errors.ts` codes added: `ai_not_configured`,
`agent_runs_not_configured`, `agent_run_active`; `permissions.ts` subjects added: `AiConfig`, `Prompt`,
`Conversation`, `AgentRun`, `Document` — plus whatever an installed PLUGIN declares in
`SharedPlugin.subjects` (the analytics plugin's `Dashboard` and `Analytics`, which is
where its contracts live too: `@rocketflare/shared/plugins/analytics/index`).
`GET /api/ai/config/providers` answers `aiProvidersResponseSchema` (`ai/config.ts`; the catalog is
server data in `apps/web/src/api/services/ai/providers.ts`, so the schema is permissive:
`passthrough` for anything newer).

Adding an interrupt kind: the literal in `AGENT_INTERRUPT_KINDS` + an ask variant in
`agentInterruptSpecSchema` + a payload schema + arms in `INTERRUPT_REJECTION`, `AGUI_REASON_FOR_KIND`
and `interruptPayloadSchema` (all four are exhaustive, so the compiler is the checklist) + one UI
branch. Adding a job type: a payload schema + ONE variant in `CORE_JOB_VARIANTS` (`kit/jobs.ts`; both
unions and both type lists follow from it) + an entry in `coreHandlers` (`apps/web/src/api/queues/jobs.ts`); there
is no `runHandler` switch to keep in step, because the handler table's mapped type is the check. Adding an
agent: the key in `CORE_AGENT_KEYS` + its input/output schemas, both in `ai/example-agents.ts` (re-exported by `ai/agents.ts`; then the prompt, the
definition and the `CORE_AGENTS` entry server-side — `docs/ADAPTING.md` §3). **Each of those is a
PLUGIN slot too**: a job type is `SharedPlugin.jobs` + `ServerPlugin.jobHandlers`, an agent
`SharedPlugin.agentKeys` + `ServerPlugin.agents`, a flag `SharedPlugin.features`, a subject
`SharedPlugin.subjects` — declared in `packages/shared/src/plugins/<id>/index.ts` and merged in by
the composer, so a plugin never edits one of these literals. Adding an AI provider: the
value in `AI_PROVIDERS` + `DEFAULT_MODELS` (mirrored in `apps/web/src/db/schema/ai-configs.ts`); a
vendor on an existing wire format is a `PROVIDER_PRESETS` entry only. Adding a streamed event: an AG-UI type in
`kitAguiEventSchema` or a member of the kit CUSTOM namespace in `ai/agui.ts` — the UI drops frames it
cannot parse, so the server may lead. A breaking
payload change is a NEW type (`email.send.v2`) — the `type` string is the version seam. Adding a
realtime event type: the enum + its roots in `REALTIME_INVALIDATIONS` (a ui test checks every root
is a `queryKeys` family). Adding a file scope: `FILE_SCOPES` here AND the mirrored enum in
`apps/web/src/db/schema/files.ts`. Making a NEW resource restrictable: add `visibility` +
`groups: z.array(groupRefSchema)` to its schema here, a `visibility` column plus a junction table
server-side, and a `visible<Resource>(scope)` predicate in a `VisibilityResource` on the owning
unit's `visibilityResources` (documents: `api/services/ai/document-visibility.ts`, on the kit AI unit) — never infer "restricted" from the presence of grant rows.

## Rules

- Imports: `zod`, sibling files, TYPE-only imports from `@casl/ability`, and **`@ag-ui/core`
  (pinned, zod-only, no platform APIs) in `src/ai/agui.ts` alone**. NEVER import from
  `apps/web/src/api`, `apps/web/src/db`, `apps/web/src/ui` or `apps/cli` — this package bundles into the browser and the CLI.
  `@ag-ui/core` is on the list because it satisfies that reason AND because AG-UI is a wire format:
  server and UI must parse the SAME runtime schema, so a loose mirror (the `analytics.ts` precedent,
  where nothing needs to validate a `DashboardConfig`) would mean two sources of truth. A fifth
  dependency needs the same written justification here and in the root `CLAUDE.md`;
  `apps/web/tests/config/shared-imports.test.ts` is the check
- **`plugins/**` never imports one of the five composers AT RUNTIME.** The five are
  `ai/agents.ts`, `jobs.ts`, `permissions.ts`, `features.ts` and `realtime.ts`; each reads the
  plugin barrel to open a closed set (agent keys, job variants, subjects, feature keys, the
  `access.changed` roots), so a plugin module importing one back closes a cycle through
  `plugins/index.ts` — and two zod modules in a cycle crash at module evaluation, not at compile
  time. **A whole-declaration `import type { X } from` is fine**: it is erased before anything
  evaluates. A plugin's contract module needs neither: `plugins/api.ts` (published as
  `@rocketflare/shared/plugins/api`) re-exports the one `FeatureDefinition`, `SharedPlugin` and the
  pagination helpers, and reaches no app-side file. **`import { type X } from` is not** — eliding every
  specifier leaves an empty import clause, and whether that survives as a bare side-effect import is
  the bundler's decision rather than ours. `apps/web/tests/config/shared-imports.test.ts` checks all
  three spellings
- **`src/kit/` never reaches the app.** Its files import `zod`, type-only `@casl/ability`, each
  other and leaf siblings (`activity.ts`, `pagination.ts`), and their whole import closure — type-only
  edges included — stays clear of `units.ts`, `app.ts`, the plugin barrel, a plugin's or domain's
  tree, `ai/example-agents.ts` and the five composers. Need something app-shaped? Take it as an
  argument or a type parameter. `shared-imports.test.ts` checks the closure; `tsconfig.kit.json`
  proves it compiles alone
- **A unit's contract never imports a type derived from the unit list** — the registered unions in
  `src/kit/` (`AgentKey`, `JobType`, `Subjects`…) or the composers' (`JobType` from `jobs.ts`, through
  `plugins/api.ts` too). The unit tuple would refer to itself: TS2456, or the list collapsing to
  `any`. Use the plain contracts (`FeatureDefinition`, `JobVariant`, the `…BaseSchema`s).
  `shared-imports.test.ts` checks plugin trees, domain trees and the example-agents unit
- **Generic code never switches exhaustively over a registered union; it takes a table keyed by
  it.** No guard can see this one yet. A `switch` that is exhaustive with nothing registered (or
  under one app's units) is not exhaustive under another app's, and package source is re-checked
  under each app's registry; `{ [T in JobType]: Handler<T> }` asks the app that ASSEMBLES the table
  for every member instead (`JobHandlers` in `apps/web/src/api/queues/jobs.ts`)
- A role on an INPUT is the app's `contracts.roles.assignableRoleSchema` (the `…SchemaFor(assignable)` request builders in `tenants.ts` / `access-requests.ts`; `tenantRoleSchema` is the kit's four); on an OUTPUT `heldRoleSchema` (`kit/roles.ts`), which passes a role the app no longer declares
- Server code imports via `@rocketflare/shared/*`; UI too. `index.ts` and `ai/index.ts` re-export
  every PUBLIC module by name, never `export *`: a name joins them when it is exported to callers
