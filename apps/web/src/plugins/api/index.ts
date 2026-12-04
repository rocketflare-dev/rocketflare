/**
 * The plugin API — the ONE module a plugin's server half imports from the host.
 *
 * `import { requestCtx, createRouter, validate } from '@/plugins/api'` and that is the whole of it.
 * Everything a plugin needs at RUNTIME arrives through an injected context; everything it needs to
 * NAME (a `Database` in its own service signature, a `Tool`, an `AccessScope`) is a type re-exported
 * here. The enforcement rule in `packages/kit-testkit/src/fixtures/plugins.ts` is the sentence this file makes true:
 * *a plugin imports only from declared entries, and receives everything else as injected context.*
 *
 * **This file is the APP's (shell), over the plugin SDK** (every other `plugins/api/*` file, whose
 * members it re-exports unchanged). What is written here needs something only the app has: its
 * agents (`listAgents`), and its choice of runtime — `createStepRealtimeFor(env)` and
 * `workflowCtx(step, env, …)` take Cloudflare's objects, and `searchKnowledge` /
 * `chatModelAvailable` accept a context a plugin assembled by hand from `db`, `config` and `env`,
 * which carries no `platform`, so the app's is built for it. A context the kit built carries its
 * own `platform` (the one its invocation holds) and is used as it is.
 *
 * **Three things are deliberately NOT here.**
 *
 * - `./peers` — `extensions()` and `allTables()` read the whole installed set, which means this
 *   module would read the plugin barrel, which every plugin imports. Keeping it out means the
 *   common path is acyclic; importing it is then a deliberate act with its own file to explain
 *   itself.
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
  emailCtx,
  emailLocalPart,
  emailSubaddress,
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
} from '@rocketflare/kit-sdk/http'
export { createRouter, pageWindow, requestCtx, validate } from '@rocketflare/kit-sdk/http'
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
  ScheduledTask,
  StartAgentRun,
  StartAgentRunInput,
  StartedAgentRun,
  TenantCronCtx,
} from '@rocketflare/kit-sdk/jobs'
export { cronCtx, jobCtx, perTenantTask } from '@rocketflare/kit-sdk/jobs'
export type {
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
export { PlatformEmbeddingsError } from '@rocketflare/kit-sdk/knowledge'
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
export type { BindableAgent } from '@rocketflare/shared/ai/agents'

// ---- The app's own members --------------------------------------------------------------------
//
// Imported here, after every re-export above, for the same reason: `./identity` reaches the barrel,
// so it is requested only once `./http` and `./ai` have loaded.

import type { WorkflowStep } from 'cloudflare:workers'
import type {
  AgentContext,
  AgentDirectory,
  AnyAgentDefinition,
} from '@rocketflare/kit-agents/definition'
import type { EventName } from '@rocketflare/kit-core/events/registry'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import { platformWithContracts } from '@rocketflare/kit-core/jobs/validated-jobs'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { cloudflareRealtime } from '@rocketflare/kit-platform-cloudflare/realtime'
import { cloudflareStep } from '@rocketflare/kit-platform-cloudflare/step'
import {
  type AgentCtx,
  type AgentSummary,
  type AgentToolContext,
  agentCtx as agentCtxIn,
  type ChatModelContext,
  chatModelAvailableWith,
  listAgentsIn,
  type ToolCtx,
  toolCtx as toolCtxIn,
} from '@rocketflare/kit-sdk/ai'
import type { Actions, Subjects } from '@rocketflare/kit-sdk/auth'
import type { PluginIdentity, PluginProvision } from '@rocketflare/kit-sdk/identity'
import {
  identityFor as identityForIn,
  provisionFor as provisionForCtx,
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
  searchKnowledgeWith,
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
import type { BindableAgent } from '@rocketflare/shared/ai/agents'
import { contracts } from '@rocketflare/shared/contracts'
import type { AppConfig } from '../../config'
import { appEnvHost, appUnits } from '../../units/app-units'

/**
 * The app's agents, for the members below that are called with no context — and so no unit list
 * to read them from (`agentDirectoryOf(ctx.units)` is how every context-carrying member reads
 * them). This module is the app's own, so it reads the app's registry; at CALL time, because the
 * registry reads the server barrel, which must stay off this module's load path
 * (`tests/config/plugin-api-load-order.test.ts`).
 */
async function appAgentDirectory(): Promise<AgentDirectory<AnyAgentDefinition>> {
  return (await import('../../api/services/agents/registry')).agentDirectory
}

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
 * contracts when a plugin assembled it by hand (a test's `{ db, config, logger, env }`), so the
 * declared functions below that read `ctx.platform`, `ctx.units` and `ctx.contracts` behave as
 * they did when they read `ctx.env` and the barrels.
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
 * Adapt the runtime's tool context for a plugin's tools (`./ai`). A context the kit built is used
 * as it is; one a plugin assembled by hand without `platform` gets the app's.
 */
export function toolCtx(ctx: AgentToolContext): ToolCtx {
  const platform = ctx.platform ?? appPlatform(ctx.env as PluginBindings, ctx.cfg)
  return toolCtxIn({
    ...ctx,
    platform,
    units: ctx.units ?? appUnits(),
    contracts: ctx.contracts ?? contracts,
  })
}

/**
 * Adapt the runtime's `AgentContext` for a plugin's agent (`./ai`). A context the runtime built is
 * used as it is. One assembled by hand (a plugin's test) gets the app's platform when it has none,
 * and — when it carries no admission — its tool loops are judged here exactly as the runtime
 * judges a run's: the trifecta refused, the organisation's autonomy limit applied, every call
 * audited (`admissionOutsideRuntime`). Never an open loop.
 */
export function agentCtx<Input>(ctx: AgentContext<Input>): AgentCtx<Input> {
  const given = ctx as Partial<AgentContext<Input>>
  const own =
    given.platform && given.units && given.contracts
      ? ctx
      : {
          ...ctx,
          platform: given.platform ?? appPlatform((given.env ?? {}) as PluginBindings, ctx.cfg),
          units: given.units ?? appUnits(),
          contracts: given.contracts ?? contracts,
        }
  return agentCtxIn(own, {
    admitOutsideRuntime: async () => {
      const { admissionOutsideRuntime } = await import(
        '@rocketflare/kit-agents/governance/loop-admission'
      )
      return admissionOutsideRuntime(own, await appAgentDirectory())
    },
  })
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
 * Sign people in and provision them as this plugin (`./identity`, over `withHostUnits`), with the
 * app's "SSO required" check bound to this request, as the sign-in routes bind it. `units/sso`
 * reads the unit list, which imports every plugin, and every plugin imports this barrel, so it is
 * imported when a sign-in asks, never at load.
 */
export function identityFor(c: AppContext, pluginId: string): PluginIdentity {
  const [db, config, logger] = [c.get('db'), c.get('config'), c.get('logger')]
  return identityForIn(withHostUnits(c), pluginId, async emails => {
    const { ssoDecisionFor } = await import('../../units/sso')
    return ssoDecisionFor(db, config, emails, logger)
  })
}

/** A public handler's context (`./public`, over `withHostUnits`). */
export function publicCtx(c: AppContext): PublicCtx {
  return publicCtxIn(withHostUnits(c))
}

/** Is this grant still held (`./public`, over `withHost`). */
export function memberCan(
  ctx: PluginContext,
  who: { tenantId: string; userId: string },
  action: Actions,
  subject: Subjects
): Promise<boolean> {
  return memberCanIn(withHost(ctx), who, action, subject)
}

/** Provision people into this plugin's organisations (`./identity`, over `withHost`). */
export function provisionFor(ctx: PluginContext, pluginId: string): PluginProvision {
  return provisionForCtx(withHost(ctx), pluginId)
}

/** Index text into an organisation's knowledge (`./knowledge`). */
export function ingestDocument(
  ctx: PluginContext,
  input: PluginIngestTextInput
): Promise<PluginIngestResult> {
  return ingestDocumentIn(withHost(ctx), input)
}

/** Store and index a file into an organisation's knowledge (`./knowledge`). */
export function ingestDocumentFile(
  ctx: PluginContext,
  input: PluginIngestFileInput
): Promise<PluginIngestResult> {
  return ingestDocumentFileIn(withHost(ctx), input)
}

/** The item is gone upstream: delete its document, chunks, grants and stored original. */
export function deleteIngestedDocument(
  ctx: PluginContext,
  input: { tenantId: string; source: string; externalId: string }
): Promise<boolean> {
  return deleteIngestedDocumentIn(withHost(ctx), input)
}

/** Write one platform document, readable by every organisation (`./knowledge`). */
export function ingestPlatformDocument(
  ctx: JobCtx | CronCtx,
  input: PlatformDocumentInput
): Promise<PlatformDocumentResult> {
  return ingestPlatformDocumentIn(withHost(ctx), input)
}

/** Delete the platform documents of `source` not in `keepExternalIds` (`./knowledge`). */
export function prunePlatformDocuments(
  ctx: JobCtx | CronCtx,
  input: { source: string; keepExternalIds: readonly string[] }
): Promise<number> {
  return prunePlatformDocumentsIn(withHost(ctx), input)
}

/**
 * The app's agent catalogue: `{ key, title, description }` for every agent. Guard it with `read
 * AgentRun` yourself.
 */
export async function listAgents(): Promise<readonly AgentSummary[]> {
  return listAgentsIn(await appAgentDirectory())
}

/**
 * The agents that opt in (`bindable`) to being started by `event` — what an editor's agent picker
 * lists. The same list for every tenant: agents are code. A browser reads it through
 * `GET /api/agents/bindable?event=` (`read AgentRun`), which answers this.
 */
export async function listBindableAgents(event: EventName | string): Promise<BindableAgent[]> {
  const [agents, { bindableAgents }] = await Promise.all([
    appAgentDirectory(),
    import('@rocketflare/kit-agents/runs/triggers'),
  ])
  return bindableAgents(event, agents)
}

/**
 * The kit's hybrid knowledge search, for a plugin (`./knowledge`, `searchKnowledgeWith`): the
 * caller's tenant documents as its `AccessScope` may read them (narrowed by `sources`), plus — only
 * when named — the platform documents of `platformSources`. Works from any context carrying a scope
 * (`RequestCtx`, `ToolCtx`, `DetachedCtx`) or one assembled from `db`, `config`, `env` and `scope`.
 * A missing embedder degrades to keyword search (`semantic: 'unavailable'`) rather than a 503.
 */
export function searchKnowledge(
  ctx: SearchKnowledgeContext,
  input: SearchKnowledgeInput
): Promise<SearchKnowledgeResult> {
  return searchKnowledgeWith({ ...ctx, platform: platformFor(ctx) }, input)
}

/**
 * Would a chat model resolve for this prompt key and tenant? (`./ai`, `chatModelAvailableWith`).
 * Answers the same question `resolveChat` will, without building a client, so a plugin's route or
 * UI can say "no model" up front instead of failing inside a run.
 */
export function chatModelAvailable(
  ctx: ChatModelContext,
  tenantId: string,
  promptKey: string
): Promise<boolean> {
  return chatModelAvailableWith({ ...ctx, platform: platformFor(ctx) }, tenantId, promptKey)
}

/**
 * Collecting nudges from somewhere with no `waitUntil`, over the hub a plugin's `env` binds. A
 * context the kit built has the same thing without bindings: `stepRealtime(ctx.platform.realtime)`
 * is what its own `nudge` does.
 */
export function createStepRealtimeFor(env: PluginBindings): StepRealtime {
  return stepRealtime(cloudflareRealtime(env))
}

/**
 * A plugin's half of a durable multi-step run (`./workflow`), from its Workflow class's `run()`:
 * the Cloudflare `WorkflowStep` adapted to the neutral `Step`, and the run's platform and database
 * opener built once from its bindings by the app's own `kit.platform` and `kit.database`, exactly
 * as the agent run's Workflow builds its own.
 */
export function workflowCtx(
  step: WorkflowStep,
  env: PluginBindings,
  config: AppConfig,
  logger: Logger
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
  })
}
