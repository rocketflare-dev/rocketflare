/**
 * The plugin API — the ONE module a plugin's server half imports from the host.
 *
 * `import { requestCtx, createRouter, validate } from '@/plugins/api'` and that is the whole of it.
 * Everything a plugin needs at RUNTIME arrives through an injected context; everything it needs to
 * NAME (a `Database` in its own service signature, a `Tool`, an `AccessScope`) is a type re-exported
 * here. The enforcement rule in `tests/helpers/plugins.ts` is the sentence this file makes true:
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

export type { BindableAgent } from '@rocketflare/shared/ai/agents'
export {
  DEFAULT_RESOLVE_MIN_SCORE,
  defaultEntityResolver,
} from '../../api/services/knowledge/resolve'
export type {
  EntityResolver,
  EntityResolveScope,
  EntityTypeRegistration,
} from '../../api/services/knowledge/types'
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
} from '../types'
export type {
  AccessScope,
  ResourceGrantRow,
  SetResourceGroupsInput,
  VisibilityResource,
} from './access'
export { sharedWithMyGroups } from './access'
export { eventBinding, eventTrigger, listBindableAgents } from './agent-runs'
export type {
  AgentCtx,
  AgentDecide,
  AgentInterruptAnswer,
  AgentInterruptAsk,
  AgentSummary,
  Decision,
  FusedItem,
  McpToolAnnotations,
  McpToolScope,
  PickOptions,
  PickResult,
  PluginAgent,
  PluginStructuredOptions,
  PluginToolLoopOptions,
  SiftOptions,
  SiftResult,
  Tool,
  ToolApproval,
  ToolCtx,
  ToolLoopCheckpoint,
  ToolLoopResult,
  ToolMcpOptions,
  ToolRequester,
  ToolSurface,
} from './ai'
export {
  AiNotConfiguredError,
  anyTermTsquery,
  candidatePoolSize,
  defineTool,
  fuseByRank,
  recordUsage,
  toolInputSchema,
} from './ai'
export type {
  AbilityCheck,
  Actions,
  MembershipRole,
  PluginAuth,
  PublicCaller,
  Subjects,
  User,
} from './auth'
export {
  DomainUnavailableError,
  definePublic,
  hasFeature,
  isAdminLevel,
  isGlobalAdmin,
  isOwnerLevel,
  requireFeature,
  requireUnitOn,
} from './auth'
export type {
  StreamChatEmit,
  StreamChatOptions,
  StreamChatResult,
  StreamChatToolCtx,
  StreamChatTurn,
} from './chat'
export {
  customEventNameIssue,
  InvalidCustomEventError,
  streamChat,
  usageFeatureIssue,
} from './chat'
export type { HookCtx, SeedCtx, Tenant } from './db'
export { affected, isUniqueViolation, pgErrorCode, rows, transaction } from './db'
export { defineDomain, domainIdProblem } from './domain'
export type { EmailContext, EmailCtx, EmailHandler } from './email'
export { EMAIL_CATCH_ALL, emailCtx, emailLocalPart, emailSubaddress } from './email'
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
} from './emit'
export { eventCtx } from './emit'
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
} from './errors'
export type { ActivityInput, DurableObjectNamespaceLike, NotifyInput, Realtime } from './events'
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
} from './events'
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
} from './http'
export { createRouter, pageWindow, requestCtx, validate } from './http'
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
} from './identity'
export { identityFor, resolveOwnerTenant } from './identity'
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
} from './jobs'
export { cronCtx, jobCtx, perTenantTask } from './jobs'
export type {
  PlatformDocumentInput,
  PlatformDocumentResult,
  PluginIngestFileInput,
  PluginIngestResult,
  PluginIngestTextInput,
  SearchKnowledgeHit,
  SearchKnowledgeInput,
  SearchKnowledgeResult,
} from './knowledge'
export { PlatformEmbeddingsError } from './knowledge'
export type {
  AgentTraceContext,
  SpanKind,
  SpanParams,
  ToolCallParams,
  TraceHandle,
  Tracer,
} from './observability'
export {
  noopTracer,
  traceChatClient,
  traceStep,
  tracingEnabled,
  withAgentTrace,
} from './observability'
export type { PublicCtx } from './public'
export { memberCan, PUBLIC_MOUNT_ROOT, PUBLIC_SITE_PAGE_CSP_HEADER, publicCtx } from './public'
export type { StepRealtime } from './realtime-step'
export { openSecret, sealSecret, signState, verifyState } from './secrets'
export type {
  Database,
  DatabaseHandle,
  Logger,
  PluginBindings,
  PluginConfig,
  PluginContext,
  PluginLogger,
  PluginPlatform,
  StorageService,
  StoredObject,
  StoredObjectMeta,
} from './types'
export type {
  PluginConfirmedUpload,
  PluginUploadPrepared,
  PluginUploadPrepareInput,
  PluginUploadTarget,
} from './uploads'
export type { StepCtx, StepOptions, WorkflowCtx } from './workflow'
export { DuplicateStepNameError } from './workflow'

// ---- The app's own members --------------------------------------------------------------------
//
// Imported here, after every re-export above, for the same reason: `./identity` reaches the barrel,
// so it is requested only once `./http` and `./ai` have loaded.

import type { WorkflowStep } from 'cloudflare:workers'
import type { AgentContext } from '../../api/services/agents/definition'
import type { AppConfig } from '../../config'
import * as schema from '../../db/schema'
import { cloudflareDatabase } from '../../platform/cloudflare/database'
import { cloudflarePlatform } from '../../platform/cloudflare/platform'
import { cloudflareRealtime } from '../../platform/cloudflare/realtime'
import { cloudflareStep } from '../../platform/cloudflare/step'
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
} from './ai'
import { appAgents } from './app-agents'
import type { PluginProvision } from './identity'
import { provisionFor as provisionForCtx } from './identity'
import type { CronCtx, JobCtx } from './jobs'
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
} from './knowledge'
import { type StepRealtime, stepRealtime } from './realtime-step'
import type { Logger, PluginBindings, PluginConfig, PluginContext, PluginPlatform } from './types'
import { type WorkflowCtx, workflowCtxOn } from './workflow'

/**
 * The context's own platform, or — for one a plugin assembled by hand, which has none — the app's,
 * built from its bindings as the host builds every invocation's.
 */
function platformFor(ctx: {
  env: PluginBindings
  config: PluginConfig
  platform?: PluginPlatform
}): PluginPlatform {
  return ctx.platform ?? cloudflarePlatform(ctx.env, ctx.config)
}

/**
 * The context itself when the kit built it; a copy carrying the app's platform when a plugin
 * assembled it by hand (a test's `{ db, config, logger, env }`), so the declared functions below
 * that read `ctx.platform` behave as they did when they read `ctx.env`.
 */
function withPlatform<C extends PluginContext>(ctx: C): C {
  return (ctx as Partial<PluginContext>).platform ? ctx : { ...ctx, platform: platformFor(ctx) }
}

/**
 * Adapt the runtime's tool context for a plugin's tools (`./ai`). A context the kit built is used
 * as it is; one a plugin assembled by hand without `platform` gets the app's.
 */
export function toolCtx(ctx: AgentToolContext): ToolCtx {
  const platform = ctx.platform ?? cloudflarePlatform(ctx.env as PluginBindings, ctx.cfg)
  return toolCtxIn({ ...ctx, platform })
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
  const own = given.platform
    ? ctx
    : { ...ctx, platform: cloudflarePlatform((given.env ?? {}) as PluginBindings, ctx.cfg) }
  return agentCtxIn(own, {
    admitOutsideRuntime: async () => {
      const { admissionOutsideRuntime } = await import('../../api/services/agents/loop-admission')
      return admissionOutsideRuntime(own, await appAgents())
    },
  })
}

/** Provision people into this plugin's organisations (`./identity`, over `withPlatform`). */
export function provisionFor(ctx: PluginContext, pluginId: string): PluginProvision {
  return provisionForCtx(withPlatform(ctx), pluginId)
}

/** Index text into an organisation's knowledge (`./knowledge`). */
export function ingestDocument(
  ctx: PluginContext,
  input: PluginIngestTextInput
): Promise<PluginIngestResult> {
  return ingestDocumentIn(withPlatform(ctx), input)
}

/** Store and index a file into an organisation's knowledge (`./knowledge`). */
export function ingestDocumentFile(
  ctx: PluginContext,
  input: PluginIngestFileInput
): Promise<PluginIngestResult> {
  return ingestDocumentFileIn(withPlatform(ctx), input)
}

/** The item is gone upstream: delete its document, chunks, grants and stored original. */
export function deleteIngestedDocument(
  ctx: PluginContext,
  input: { tenantId: string; source: string; externalId: string }
): Promise<boolean> {
  return deleteIngestedDocumentIn(withPlatform(ctx), input)
}

/** Write one platform document, readable by every organisation (`./knowledge`). */
export function ingestPlatformDocument(
  ctx: JobCtx | CronCtx,
  input: PlatformDocumentInput
): Promise<PlatformDocumentResult> {
  return ingestPlatformDocumentIn(withPlatform(ctx), input)
}

/** Delete the platform documents of `source` not in `keepExternalIds` (`./knowledge`). */
export function prunePlatformDocuments(
  ctx: JobCtx | CronCtx,
  input: { source: string; keepExternalIds: readonly string[] }
): Promise<number> {
  return prunePlatformDocumentsIn(withPlatform(ctx), input)
}

/**
 * The app's agent catalogue: `{ key, title, description }` for every agent. Guard it with `read
 * AgentRun` yourself.
 */
export async function listAgents(): Promise<readonly AgentSummary[]> {
  return listAgentsIn(await appAgents())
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
 * opener built once from its bindings, as the app's host builds the agent run's.
 */
export function workflowCtx(
  step: WorkflowStep,
  env: PluginBindings,
  config: AppConfig,
  logger: Logger
): WorkflowCtx {
  return workflowCtxOn(cloudflareStep(step), {
    env,
    config,
    logger,
    platform: cloudflarePlatform(env, config),
    openDatabase: () => cloudflareDatabase(env, config, schema),
  })
}
