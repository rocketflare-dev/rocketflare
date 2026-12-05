/**
 * The plugin API — the ONE module a plugin's server half imports from the host.
 *
 * `import { requestCtx, createRouter, validate } from '@/plugins/api'` and that is the whole of it.
 * Everything a plugin needs at RUNTIME arrives through an injected context; everything it needs to
 * NAME (a `Database` in its own service signature, a `Tool`, an `AccessScope`) is a type re-exported
 * here. The enforcement rule in `packages/kit-testkit/src/fixtures/plugins.ts` is the sentence this file makes true:
 * *a plugin imports only from declared entries, and receives everything else as injected context.*
 *
 * **This file is the APP's (shell), over the plugin SDK** (`@rocketflare/kit-sdk`, whose members it
 * re-exports unchanged). What is written here (at the end) is deprecated, each member naming its
 * form in a kit package, but `workflowCtx`, which only the app's assembly can build.
 *
 * **Three things are deliberately NOT here.**
 *
 * - `./peers` — the deprecated `extensions(key)` and `allTables()` read the whole installed set,
 *   which means this module would read the plugin barrel, which every plugin imports. Their forms
 *   read the context instead: `extensions(ctx, key)` (`@rocketflare/kit-sdk/units`) and
 *   `allTables(ctx.db)` (`@rocketflare/kit-sdk/db`).
 * - `./ui` and `./ui-wiring` — React. A plugin's server half must never pull the browser half into
 *   the Worker bundle, and the two UI halves are separately importable for a reason of their own
 *   (one ships in the main bundle, one must not).
 * - Schema helpers. `tenantRef`, `timestamps` and `tenantIsolation` are needed at MODULE scope by a
 *   table file, so they can come neither from a context nor from a module that reads the plugin
 *   barrel. They are at `@/db/schema/kit` — beside `rls.ts`, below the barrel.
 */

// ---- The SDK's members, re-exported file by file -----------------------------------------------
//
// Explicit and in this order on purpose: a plugin module evaluated inside the barrel cycle sees
// only what is re-exported BEFORE the first module that reaches the barrel
// (`tests/config/plugin-api-load-order.test.ts`); an `export *` over one SDK file would hide all
// of it until the whole SDK had loaded.

export {
  DEFAULT_RESOLVE_MIN_SCORE,
  defaultEntityResolver,
} from '@rocketflare/kit-ai/knowledge/facts/resolve'
export type {
  EntityResolver,
  EntityResolveScope,
  EntityTypeRegistration,
} from '@rocketflare/kit-ai/knowledge/facts/types'
export type {
  AccessScope,
  ResourceGrantRow,
  SetResourceGroupsInput,
  VisibilityResource,
} from '@rocketflare/kit-sdk/access'
export { sharedWithMyGroups } from '@rocketflare/kit-sdk/access'
export { eventBinding, eventTrigger } from '@rocketflare/kit-sdk/agent-runs'
export type {
  AgentContext,
  AgentCtx,
  AgentDecide,
  AgentEvent,
  AgentInterruptAnswer,
  AgentInterruptAsk,
  AgentSummary,
  AgentToolContext,
  BindableAgent,
  ChatMessage,
  ChatModelContext,
  Decision,
  DefinedTool,
  EgressGuard,
  FusedItem,
  InterruptRequest,
  MapOptions,
  McpToolAnnotations,
  McpToolScope,
  OnceOptions,
  PickOptions,
  PickResult,
  PluginAgent,
  PluginStructuredOptions,
  PluginToolLoopOptions,
  SiftOptions,
  SiftResult,
  StopReason,
  StreamingToolCall,
  Tool,
  ToolApproval,
  ToolAuthorization,
  ToolCallInfo,
  ToolCallToAuthorize,
  ToolCtx,
  ToolLoopCheckpoint,
  ToolLoopExhaustion,
  ToolLoopResult,
  ToolLoopStep,
  ToolMcpOptions,
  ToolRequester,
  ToolSurface,
  UsageInput,
} from '@rocketflare/kit-sdk/ai'
export {
  AiNotConfiguredError,
  anyTermTsquery,
  candidatePoolSize,
  defineTool,
  fuseByRank,
  recordUsage,
  toolInputSchema,
} from '@rocketflare/kit-sdk/ai'
// A plugin's server assembly (`<id>/server.ts`, scaffold) attaches its routes to its engine.
export type { PluginRoutes } from '@rocketflare/kit-sdk/assembly'
export { withRoutes } from '@rocketflare/kit-sdk/assembly'
export type {
  AbilityCheck,
  Actions,
  MembershipRole,
  PluginAuth,
  PublicCaller,
  Subjects,
  User,
} from '@rocketflare/kit-sdk/auth'
/** @deprecated Use `seesAllRows(auth, unit)` for row visibility, or `ctx.can(...)` for a power. */
export {
  DomainUnavailableError,
  definePublic,
  hasFeature,
  isAdminLevel,
  isGlobalAdmin,
  isOwnerLevel,
  requireFeature,
  requireUnitOn,
  seesAllRows,
} from '@rocketflare/kit-sdk/auth'
export type {
  StreamChatEmit,
  StreamChatOptions,
  StreamChatResult,
  StreamChatToolCtx,
  StreamChatTurn,
} from '@rocketflare/kit-sdk/chat'
export {
  customEventNameIssue,
  InvalidCustomEventError,
  streamChat,
  usageFeatureIssue,
} from '@rocketflare/kit-sdk/chat'
export type { HookCtx, SeedCtx, Tenant } from '@rocketflare/kit-sdk/db'
export {
  affected,
  containsPattern,
  escapeLike,
  isUniqueViolation,
  pgErrorCode,
  prefixPattern,
  rows,
  transaction,
} from '@rocketflare/kit-sdk/db'
export { defineDomain, domainIdProblem } from '@rocketflare/kit-sdk/domain'
export type {
  EmailContext,
  EmailCtx,
  EmailHandler,
  PluginEmailMessage,
} from '@rocketflare/kit-sdk/email'
export {
  EMAIL_CATCH_ALL,
  emailButton,
  emailCtx,
  emailLocalPart,
  emailShell,
  emailSubaddress,
  escapeHtml,
} from '@rocketflare/kit-sdk/email'
export type {
  AgentEventBinding,
  AgentEventTrigger,
  DeliveredEvent,
  Emit,
  EmitInput,
  EmittedEvent,
  EventContext,
  EventCtx,
  EventHandler,
  EventName,
  EventPayload,
  TenantEmit,
  TenantEmitInput,
} from '@rocketflare/kit-sdk/emit'
export { eventCtx } from '@rocketflare/kit-sdk/emit'
export {
  ApiError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  isApiError,
  NotFoundError,
  RateLimitedError,
  ServiceUnavailableError,
  UnauthorizedError,
} from '@rocketflare/kit-sdk/errors'
export type {
  ActivityInput,
  DurableObjectNamespaceLike,
  NotifyInput,
  Realtime,
} from '@rocketflare/kit-sdk/events'
export {
  durableObject,
  notify,
  notifyMany,
  nudge,
  nudgeEntity,
  nudgeUser,
  nudgeUsers,
  realtimeEvent,
  recordActivity,
  recordActivityAs,
} from '@rocketflare/kit-sdk/events'
export type {
  AppRouter,
  DetachedCtx,
  PluginMount,
  PluginPublicMount,
  PluginPublicMountOptions,
  PublicSiteCsp,
  PublicSiteFormPath,
  PublicSitesDeclaration,
  RequestCtx,
  RequestVisibility,
  UnitRateLimitOptions,
} from '@rocketflare/kit-sdk/http'
export {
  createRouter,
  pageWindow,
  rateLimit,
  requestCtx,
  validate,
} from '@rocketflare/kit-sdk/http'
export type {
  IdpAppRole,
  PluginDeprovisionResult,
  PluginIdentity,
  PluginIdentityUser,
  PluginLoginMethodDeclaration,
  PluginMember,
  PluginProvision,
  PluginSignInInput,
  SsoRequirement,
} from '@rocketflare/kit-sdk/identity'
export { resolveOwnerTenant } from '@rocketflare/kit-sdk/identity'
export type {
  BackgroundMethods,
  CronCtx,
  JobCtx,
  JobEnvelope,
  JobHandler,
  JobInput,
  JobOf,
  JobType,
  PerTenantTaskOptions,
  ScheduledTask,
  StartAgentRun,
  StartAgentRunInput,
  StartedAgentRun,
  TenantCronCtx,
} from '@rocketflare/kit-sdk/jobs'
export { cronCtx, jobCtx, perTenantTask } from '@rocketflare/kit-sdk/jobs'
export type {
  KnowledgeFilter,
  KnowledgeSearchToolOptions,
  PlatformDocumentInput,
  PlatformDocumentResult,
  PluginIngestFileInput,
  PluginIngestResult,
  PluginIngestTextInput,
  SearchKnowledgeContext,
  SearchKnowledgeHit,
  SearchKnowledgeInput,
  SearchKnowledgeResult,
} from '@rocketflare/kit-sdk/knowledge'
export { knowledgeSearchTool, PlatformEmbeddingsError } from '@rocketflare/kit-sdk/knowledge'
export type {
  AgentTraceContext,
  SpanKind,
  SpanParams,
  ToolCallParams,
  TraceHandle,
  Tracer,
} from '@rocketflare/kit-sdk/observability'
export {
  noopTracer,
  traceChatClient,
  traceStep,
  tracingEnabled,
  withAgentTrace,
} from '@rocketflare/kit-sdk/observability'
export type {
  AnyServerDomain,
  AnyServerPlugin,
  AnyUiPlugin,
  DomainDefinition,
  DomainServerSlots,
  NotificationLinkFn,
  NotificationLinks,
  PluginHeaderItem,
  PluginHeaderPlacement,
  PluginHomeCard,
  PluginNavGroup,
  PluginRequires,
  PluginRoute,
  PluginRouteTier,
  PluginSeedContext,
  PluginSettingsTab,
  ServerDomain,
  ServerPlugin,
  ServerUnit,
  UiPlugin,
  UnitKind,
} from '@rocketflare/kit-sdk/plugin-types'
export type { PublicCtx } from '@rocketflare/kit-sdk/public'
export { PUBLIC_MOUNT_ROOT, PUBLIC_SITE_PAGE_CSP_HEADER } from '@rocketflare/kit-sdk/public'
export type { StepRealtime } from '@rocketflare/kit-sdk/realtime-step'
export { openSecret, sealSecret, signState, verifyState } from '@rocketflare/kit-sdk/secrets'
export type {
  Actor,
  Database,
  DatabaseHandle,
  Logger,
  PluginBindings,
  PluginConfig,
  PluginContext,
  PluginLogger,
  PluginPlatform,
  PluginUnits,
  StorageService,
  StoredObject,
  StoredObjectMeta,
} from '@rocketflare/kit-sdk/types'
export type {
  PluginConfirmedUpload,
  PluginUploadPrepared,
  PluginUploadPrepareInput,
  PluginUploadTarget,
} from '@rocketflare/kit-sdk/uploads'
export type { StepCtx, StepOptions, WorkflowCtx } from '@rocketflare/kit-sdk/workflow'
export { DuplicateStepNameError } from '@rocketflare/kit-sdk/workflow'

// ---- The app's own members --------------------------------------------------------------------
//
// Imported here, after every re-export above, for the same reason: what they reach loads only once
// `./http` and `./ai` have.
//
// Each member below but `workflowCtx` is DEPRECATED, and each has a form in a kit package that
// takes what it needs from the context the plugin was handed (`@rocketflare/kit-sdk/<subpath>`,
// named in its tag). They stay for published plugins built before those forms, and do two things
// the forms do not: a context a plugin assembled by hand (a test's `{ db, cfg, env, scope }`) is
// given the app's platform, units and contracts, and the ones taking no context read the app's
// own lists. A sealed plugin package cannot import this file, so a plugin moves to the forms.

import type { WorkflowStep } from 'cloudflare:workers'
import type { EventName } from '@rocketflare/kit-core/events/registry'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import { platformWithContracts } from '@rocketflare/kit-core/jobs/validated-jobs'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { cloudflareRealtime } from '@rocketflare/kit-platform-cloudflare/realtime'
import { cloudflareStep } from '@rocketflare/kit-platform-cloudflare/step'
import {
  type AgentContext,
  type AgentCtx,
  type AgentSummary,
  type AgentToolContext,
  agentCtx as agentCtxIn,
  type BindableAgent,
  type ChatModelContext,
  chatModelAvailable as chatModelAvailableIn,
  listAgents as listAgentsIn,
  listBindableAgents as listBindableAgentsIn,
  type ToolCtx,
  toolCtx as toolCtxIn,
} from '@rocketflare/kit-sdk/ai'
import type { Actions, Subjects } from '@rocketflare/kit-sdk/auth'
import type { PluginIdentity, PluginProvision } from '@rocketflare/kit-sdk/identity'
import {
  identityFor as identityForIn,
  provisionFor as provisionForIn,
} from '@rocketflare/kit-sdk/identity'
import type { CronCtx, JobCtx } from '@rocketflare/kit-sdk/jobs'
import {
  deleteIngestedDocument as deleteIngestedDocumentIn,
  ingestDocumentFile as ingestDocumentFileIn,
  ingestDocument as ingestDocumentIn,
  ingestPlatformDocument as ingestPlatformDocumentIn,
  type PlatformDocumentInput,
  type PlatformDocumentResult,
  type PluginIngestFileInput,
  type PluginIngestResult,
  type PluginIngestTextInput,
  prunePlatformDocuments as prunePlatformDocumentsIn,
  type SearchKnowledgeContext,
  type SearchKnowledgeInput,
  type SearchKnowledgeResult,
  searchKnowledge as searchKnowledgeIn,
} from '@rocketflare/kit-sdk/knowledge'
import {
  memberCan as memberCanIn,
  type PublicCtx,
  publicCtx as publicCtxIn,
} from '@rocketflare/kit-sdk/public'
import { type StepRealtime, stepRealtime } from '@rocketflare/kit-sdk/realtime-step'
import type {
  Logger,
  PluginBindings,
  PluginConfig,
  PluginContext,
  PluginPlatform,
} from '@rocketflare/kit-sdk/types'
import { type WorkflowCtx, workflowCtxOn } from '@rocketflare/kit-sdk/workflow'
import { contracts } from '@rocketflare/shared/contracts'
import type { AppConfig } from '../../config'
import { appEnvHost, appUnits, readsAssembledApp } from '../../units/app-units'

// The members below read the assembled app when called: a test importing this file has the app
// assembled before its tests run (`units/app-units.ts`).
readsAssembledApp()

/**
 * The app's platform over a plugin's bindings, built as the host builds every invocation's
 * (`kit.platform`): the runtime's, with the app's job contracts on its jobs producer.
 */
function appPlatform(env: PluginBindings, config: PluginConfig): PluginPlatform {
  return platformWithContracts(cloudflarePlatform(env, config), contracts)
}

/**
 * The context's own platform, or — for one a plugin assembled by hand, which has none — the app's,
 * built from its bindings as the host builds every invocation's.
 */
function platformFor(ctx: {
  env: PluginBindings
  config: PluginConfig
  platform?: PluginPlatform
}): PluginPlatform {
  return ctx.platform ?? appPlatform(ctx.env, ctx.config)
}

/**
 * The context itself when the kit built it; a copy carrying the app's platform, unit list and
 * contracts when a plugin assembled it by hand (a test's `{ db, config, logger, env }`).
 */
function withHost<C extends PluginContext>(ctx: C): C {
  const given = ctx as Partial<PluginContext>
  if (given.platform && given.units && given.contracts) return ctx
  return {
    ...ctx,
    platform: platformFor(ctx),
    units: given.units ?? appUnits(),
    contracts: given.contracts ?? contracts,
  }
}

/**
 * The request itself when the app mounted it; given the app's unit list when a plugin mounted a
 * router of its own with no `unitsMiddleware` (its test's `createRouter()` on the kit's
 * middleware), as `platformOf(c)` answers such a router with the empty platform.
 */
function withHostUnits(c: AppContext): AppContext {
  if (!c.get('units')) c.set('units', appUnits())
  if (!c.get('contracts')) c.set('contracts', contracts)
  return c
}

/**
 * Adapt the runtime's tool context for a plugin's tools.
 *
 * @deprecated Use `toolCtx` from `@rocketflare/kit-sdk/ai`: the same, on a context that carries
 * `platform`, `units` and `contracts`, as every one the kit builds does (a test builds one with
 * `makeAgentToolContext` from `@testkit/unit`).
 */
export function toolCtx(ctx: AgentToolContext): ToolCtx {
  return toolCtxIn({
    ...ctx,
    platform: ctx.platform ?? appPlatform(ctx.env as PluginBindings, ctx.cfg),
    units: ctx.units ?? appUnits(),
    contracts: ctx.contracts ?? contracts,
  })
}

/**
 * Adapt the runtime's `AgentContext` for a plugin's agent. A tool loop on a context the runtime
 * did not build is judged as the runtime judges a run's (never an open loop).
 *
 * @deprecated Use `agentCtx` from `@rocketflare/kit-sdk/ai`: the same, on a context that carries
 * `platform`, `units` and `contracts`, as every one the runtime builds does.
 */
export function agentCtx<Input>(ctx: AgentContext<Input>): AgentCtx<Input> {
  const given = ctx as Partial<AgentContext<Input>>
  if (given.platform && given.units && given.contracts) return agentCtxIn(ctx)
  return agentCtxIn({
    ...ctx,
    platform: given.platform ?? appPlatform((given.env ?? {}) as PluginBindings, ctx.cfg),
    units: given.units ?? appUnits(),
    contracts: given.contracts ?? contracts,
  })
}

/**
 * Sign people in and provision them as this plugin, with the "SSO required" check the app's
 * sign-in routes ask (`units/sso`). That reads the unit list, which imports every plugin, and
 * every plugin imports this barrel, so it is imported when a sign-in asks, never at load.
 *
 * @deprecated Use `identityFor` from `@rocketflare/kit-sdk/identity`: the same, asking the policy
 * of the request's own units.
 */
export function identityFor(c: AppContext, pluginId: string): PluginIdentity {
  const [db, config, logger] = [c.get('db'), c.get('config'), c.get('logger')]
  return identityForIn(withHostUnits(c), pluginId, async emails => {
    const { ssoDecisionFor } = await import('../../units/sso')
    return ssoDecisionFor(db, config, emails, logger)
  })
}

/**
 * A public handler's context.
 *
 * @deprecated Use `publicCtx` from `@rocketflare/kit-sdk/public`: the same, on a request the app
 * mounted (its unit list and contracts set).
 */
export function publicCtx(c: AppContext): PublicCtx {
  return publicCtxIn(withHostUnits(c))
}

/**
 * Is this grant still held.
 *
 * @deprecated Use `memberCan` from `@rocketflare/kit-sdk/public`: the same, on a context that
 * carries `platform`, `units` and `contracts`.
 */
export function memberCan(
  ctx: PluginContext,
  who: { tenantId: string; userId: string },
  action: Actions,
  subject: Subjects
): Promise<boolean> {
  return memberCanIn(withHost(ctx), who, action, subject)
}

/**
 * Provision people into this plugin's organisations.
 *
 * @deprecated Use `provisionFor` from `@rocketflare/kit-sdk/identity`: the same, on a context that
 * carries `platform`, `units` and `contracts`.
 */
export function provisionFor(ctx: PluginContext, pluginId: string): PluginProvision {
  return provisionForIn(withHost(ctx), pluginId)
}

/**
 * Index text into an organisation's knowledge.
 *
 * @deprecated Use `ingestDocument` from `@rocketflare/kit-sdk/knowledge`: the same, on a context
 * that carries `platform`, `units` and `contracts`.
 */
export function ingestDocument(
  ctx: PluginContext,
  input: PluginIngestTextInput
): Promise<PluginIngestResult> {
  return ingestDocumentIn(withHost(ctx), input)
}

/**
 * Store and index a file into an organisation's knowledge.
 *
 * @deprecated Use `ingestDocumentFile` from `@rocketflare/kit-sdk/knowledge`: the same, on a
 * context that carries `platform`, `units` and `contracts`.
 */
export function ingestDocumentFile(
  ctx: PluginContext,
  input: PluginIngestFileInput
): Promise<PluginIngestResult> {
  return ingestDocumentFileIn(withHost(ctx), input)
}

/**
 * The item is gone upstream: delete its document, chunks, grants and stored original.
 *
 * @deprecated Use `deleteIngestedDocument` from `@rocketflare/kit-sdk/knowledge`: the same, on a
 * context that carries `platform`, `units` and `contracts`.
 */
export function deleteIngestedDocument(
  ctx: PluginContext,
  input: { tenantId: string; source: string; externalId: string }
): Promise<boolean> {
  return deleteIngestedDocumentIn(withHost(ctx), input)
}

/**
 * Write one platform document, readable by every organisation.
 *
 * @deprecated Use `ingestPlatformDocument` from `@rocketflare/kit-sdk/knowledge`: the same, on a
 * context that carries `platform`, `units` and `contracts`.
 */
export function ingestPlatformDocument(
  ctx: JobCtx | CronCtx,
  input: PlatformDocumentInput
): Promise<PlatformDocumentResult> {
  return ingestPlatformDocumentIn(withHost(ctx), input)
}

/**
 * Delete the platform documents of `source` not in `keepExternalIds`.
 *
 * @deprecated Use `prunePlatformDocuments` from `@rocketflare/kit-sdk/knowledge`: the same, on a
 * context that carries `platform`, `units` and `contracts`.
 */
export function prunePlatformDocuments(
  ctx: JobCtx | CronCtx,
  input: { source: string; keepExternalIds: readonly string[] }
): Promise<number> {
  return prunePlatformDocumentsIn(withHost(ctx), input)
}

/**
 * The app's agent catalogue: `{ key, title, description }` for every agent.
 *
 * @deprecated Use `listAgents(ctx)` from `@rocketflare/kit-sdk/ai`: the same list, read from the
 * context's units.
 */
export function listAgents(): Promise<readonly AgentSummary[]> {
  return listAgentsIn({ units: appUnits() })
}

/**
 * The agents that opt in (`bindable`) to being started by `event`.
 *
 * @deprecated Use `listBindableAgents(ctx, event)` from `@rocketflare/kit-sdk/ai`: the same list,
 * read from the context's units.
 */
export function listBindableAgents(event: EventName | string): Promise<BindableAgent[]> {
  return listBindableAgentsIn({ units: appUnits() }, event)
}

/**
 * The kit's hybrid knowledge search, from a context that may carry no `platform` (one assembled
 * from `db`, `config`, `env` and `scope`): the app's is supplied.
 *
 * @deprecated Use `searchKnowledge` from `@rocketflare/kit-sdk/knowledge`: the same search, on a
 * context that carries `platform` (`RequestCtx`, `ToolCtx`, `DetachedCtx` all do).
 */
export function searchKnowledge(
  ctx: SearchKnowledgeContext,
  input: SearchKnowledgeInput
): Promise<SearchKnowledgeResult> {
  return searchKnowledgeIn({ ...ctx, platform: platformFor(ctx) }, input)
}

/**
 * Would a chat model resolve for this prompt key and tenant, from a context that may carry no
 * `platform`: the app's is supplied.
 *
 * @deprecated Use `chatModelAvailable` from `@rocketflare/kit-sdk/ai`: the same answer, on a
 * context that carries `platform`.
 */
export function chatModelAvailable(
  ctx: ChatModelContext,
  tenantId: string,
  promptKey: string
): Promise<boolean> {
  return chatModelAvailableIn({ ...ctx, platform: platformFor(ctx) }, tenantId, promptKey)
}

/**
 * Collecting nudges from somewhere with no `waitUntil`, over the hub a plugin's `env` binds.
 *
 * @deprecated Use `stepRealtime(ctx.platform.realtime)` (`@rocketflare/kit-sdk/realtime-step`): the
 * same, over the hub the context's platform already holds, with no bindings read.
 */
export function createStepRealtimeFor(env: PluginBindings): StepRealtime {
  return stepRealtime(cloudflareRealtime(env))
}

/**
 * A plugin's half of a durable multi-step run (`./workflow`), from its Workflow class's `run()`:
 * the Cloudflare `WorkflowStep` adapted to the neutral `Step`, and the run's platform and database
 * opener built once from its bindings by the app's own `kit.platform` and `kit.database`, exactly
 * as the agent run's Workflow builds its own.
 *
 * The app's own, and not deprecated: a Workflow class is built by the platform, outside any
 * context, so only the app's assembly can supply its host. A sealed plugin package exports a class
 * FACTORY instead, `createMyWorkflow(host)`, which its worker barrel line calls with the app's
 * `kit` (as `src/worker.ts` builds `AgentRunWorkflow` with `createAgentRunWorkflow(kit)`), and
 * builds the context from the host it is handed with `workflowCtxOn` (`@rocketflare/kit-sdk/workflow`).
 * `unit` names the plugin whose Workflow this is: its steps run as that unit's system actor
 * (kit-core's when it is left out).
 */
export function workflowCtx(
  step: WorkflowStep,
  env: PluginBindings,
  config: AppConfig,
  logger: Logger,
  unit?: string
): WorkflowCtx {
  const host = appEnvHost()
  return workflowCtxOn(cloudflareStep(step), {
    env,
    config,
    logger,
    platform: host.platform(env, config),
    units: appUnits(),
    contracts,
    openDatabase: () => host.database(env, config),
    ...(unit !== undefined && { unit }),
  })
}
