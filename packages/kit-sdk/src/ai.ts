/**
 * Agent tools and agents, as a plugin writes them.
 *
 * `AgentCtx` is derived from the core `AgentContext` (`services/agents/registry.ts`) and from
 * what agents demonstrably use, and nothing speculative is added beyond that. It was first widened
 * for a plugin that holds a conversation with a person (`interrupt`, `chatModel`): widen it again
 * when a plugin exists to widen it for.
 *
 * Two core rules carry over and matter more inside a plugin, because a plugin's author is
 * further from the runtime that enforces them:
 *
 * - **A tool is bound to the RUN, never to the model.** The tenant comes from `ctx.scope`, which
 *   the runtime built at EXECUTE time from the run's requester — current membership, not a
 *   snapshot from enqueue. A `tenantId` argument on a tool's input schema is the model choosing its
 *   own tenant, which is the whole game.
 * - **A dead end is still information.** A tool that answers only "nothing found" makes a model
 *   invent. Answer with an `error`/`hint` it can act on, and where it helps, what DOES exist.
 *
 * This module names `services/agents/**` and `@rocketflare/kit-ai/tool-loop/agent-loop`, the agent
 * runtime — the same dependency `plugins/types.ts` already carries and for the same reason: the
 * real types are what make a registration an exhaustiveness check rather than a shape a plugin can
 * get subtly wrong.
 */

import {
  type AgentContext,
  type AgentDefinition,
  type AgentInterruptAnswer,
  type AgentInterruptAsk,
  agentDefinitions,
} from '@rocketflare/kit-agents/definition'
import { activeToolAudit } from '@rocketflare/kit-agents/governance/internal/tool-notes'
import type { AgentDecide } from '@rocketflare/kit-agents/runtime/internal/decisions'
import type { AgentToolContext as CoreAgentToolContext } from '@rocketflare/kit-ai/knowledge/tools'
import {
  AiError,
  type AiErrorCode,
  AiNotConfiguredError,
  describeAiError,
  isRetryableAiError,
} from '@rocketflare/kit-ai/models/internal/errors'
import {
  AiImageRefusedError,
  assertImagesAllowed,
  DEFAULT_IMAGE_MAX_BYTES,
  DEFAULT_IMAGE_MAX_TOTAL_BYTES,
} from '@rocketflare/kit-ai/models/internal/images'
import { traceChatClient } from '@rocketflare/kit-ai/models/internal/tracing'
import type {
  ChatClient,
  ChatMessage,
  ChatResult,
  ImageBlock,
  ModelCallOptions,
} from '@rocketflare/kit-ai/models/types'
import { recordUsage } from '@rocketflare/kit-ai/spend/usage'
import type {
  CallStructuredToolOptions,
  RunToolLoopOptions,
  Tool,
  ToolLoopResult,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import {
  callStructuredTool,
  LOAD_TOOLS,
  modelCallParams,
  runToolLoop,
  StructuredOutputError,
  ToolLoopAdmission,
  toolInputSchema,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type {
  ChatContextAnswer,
  ChatContextDefinition,
  ChatContextTools,
} from '@rocketflare/kit-ai/tool-loop/internal/context'
import { noRequesterUrls } from '@rocketflare/kit-ai/tool-loop/internal/requester-urls'
import { cardRecordsOf, toolPersonOf } from '@rocketflare/kit-ai/tool-loop/internal/tool-person'
import { chatContextProblem } from '@rocketflare/kit-contracts/ai/chat'
import type { AiProvider } from '@rocketflare/kit-contracts/ai/config'
import type { PromptKey } from '@rocketflare/kit-contracts/ai/prompts'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import type {
  AgentKey,
  BindableAgent,
  RunSubject,
} from '@rocketflare/kit-contracts/registry/agents'
import { inOrder, started } from '@rocketflare/kit-core/db/internal/in-order'
import type { EventName } from '@rocketflare/kit-core/events/internal/registry'
import type { TenantEmit } from '@rocketflare/kit-core/events/internal/types'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import { ForbiddenError, ValidationError } from '@rocketflare/kit-core/http/errors'
import { activeSpan, withActiveSpan } from '@rocketflare/kit-core/observability/internal/context'
import {
  noopTracer,
  type TraceHandle,
  type Tracer,
} from '@rocketflare/kit-core/observability/internal/tracer'
import { requireUnitOn } from '@rocketflare/kit-core/org/internal/domain-switch'
import { tenantStatusOf } from '@rocketflare/kit-core/org/internal/tenant-status'
import { roleMatrixIfAny } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access-sql'
import {
  type Actor,
  actorOrPublic,
  actorUserId,
} from '@rocketflare/kit-core/permissions/internal/actor'
import { unitRoleOf } from '@rocketflare/kit-core/permissions/internal/domains'
import type { ToolRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import { kitRoles, roleProperties } from '@rocketflare/kit-core/permissions/roles'
import type { ZodType, z } from 'zod'
import type { AbilityCheck } from './auth'
import { boundIntegrations, readOnlyIntegrations } from './context-integrations'
import { tenantEmitter } from './emit'
import type { ContextIntegrations } from './integrations'
import type { PluginIngestResult, PluginIngestTextInput } from './knowledge'
import { type PersonCtx, personCtx, readOnlyPersonCtx } from './person'
import { filesStorage } from './storage'
import type { Database, PluginBindings, PluginConfig, PluginContext, PluginPlatform } from './types'

export type {
  AgentContext,
  AgentEvent,
  AgentInterruptAnswer,
  AgentInterruptAsk,
  OnceOptions,
} from '@rocketflare/kit-agents/definition'
export type { MapOptions } from '@rocketflare/kit-agents/runtime/fanout'
export type {
  AgentDecide,
  Decision,
  PickOptions,
  PickResult,
  SiftOptions,
  SiftResult,
} from '@rocketflare/kit-agents/runtime/internal/decisions'
/**
 * The retrieval primitives, for a plugin that searches a corpus of its own the way the kit
 * searches `chunks`: `anyTermTsquery` (the lexical half's ANY-word tsquery), `candidatePoolSize`
 * ("retrieve wide, fuse narrow") and `fuseByRank` (Reciprocal Rank Fusion, `k = 60`). Pure.
 */
export type { FusedItem } from '@rocketflare/kit-ai/knowledge/internal/fusion'
export {
  anyTermTsquery,
  candidatePoolSize,
  fuseByRank,
} from '@rocketflare/kit-ai/knowledge/internal/fusion'
export type {
  ChatMessage,
  ImageBlock,
  ImageMediaType,
  ModelCallOptions,
  ModelPrivacy,
  StopReason,
} from '@rocketflare/kit-ai/models/types'
export type { UsageInput } from '@rocketflare/kit-ai/spend/usage'
// The types a tool's, a loop's or an agent's own signatures name: a plugin writing one names
// them too (the call a handler is told about, a loop's steps, asks and limits, the authoriser).
export type {
  ApprovalCardState,
  InterruptRequest,
  McpToolAnnotations,
  McpToolScope,
  StreamingToolCall,
  Tool,
  ToolApproval,
  ToolApprovalCard,
  ToolAuthorization,
  ToolCallInfo,
  ToolCallToAuthorize,
  ToolCardsOption,
  ToolLoopCheckpoint,
  ToolLoopExhaustion,
  ToolLoopResult,
  ToolLoopStep,
  ToolMcpOptions,
  ToolSurface,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
export type { ChatContextTools } from '@rocketflare/kit-ai/tool-loop/internal/context'
export type { EgressGuard } from '@rocketflare/kit-ai/tool-loop/internal/egress-guard'
/**
 * What a unit's `tools(ctx)` builder is handed: the runtime's tool context, as the plugin surface
 * publishes it. Every context the kit builds carries `platform`, `units` and `contracts`; a test
 * builds one with `makeAgentToolContext` (`@testkit/unit`).
 */
export type AgentToolContext = CoreAgentToolContext
export { isolateName, sameApprovalState } from '@rocketflare/kit-ai/chat/internal/approval-card'
/** The card a gated tool writes for the person (`Tool.approvalCard`), its rows and its limits. */
export {
  APPROVAL_CARD_LIMITS,
  type ApprovalCard,
  type ApprovalCardRow,
} from '@rocketflare/kit-contracts/ai/internal/approval-card'
export type { ToolRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
export type { PersonCtx } from './person'
/** One agent an event can start, as an agent picker lists it (`listBindableAgents`). */
export type { BindableAgent }
/** A tool whose input schema failed to convert is a tool the model cannot see — fail loudly. */
/** Ledger one model call (`ai_usage`). `feature` is `<plugin id>:<what>` or `agent:<key>`. */
/** 503 `ai_not_configured` — throw it BEFORE any row is written or any stream opens. */
/** A structured call whose answer failed the schema twice (`structured`, `ctx.ai.structured`). */
/**
 * A model call's provider failure, as every model call throws it (`ctx.ai.structured`, a tool
 * loop, `ctx.chat`): `code` is `rate_limit`, `unavailable`, `auth`, `invalid_request` or
 * `unknown`, the message redacted. Tell it apart from a bad answer (`StructuredOutputError`) with
 * `instanceof`; `isRetryableAiError(err)` is the kit's own retry rule (`rate_limit` and
 * `unavailable`, what an agent run's step retries). `describeAiError(err)` is the sentence a
 * person reads for one, derived from its code (never the vendor body): the one a failed run stores.
 */
export {
  AiError,
  type AiErrorCode,
  AiNotConfiguredError,
  describeAiError,
  isRetryableAiError,
  LOAD_TOOLS,
  recordUsage,
  StructuredOutputError,
  toolInputSchema,
}

/**
 * What `ServerPlugin.tools(ctx)` is handed, spelled as the plugin surface rather than as the
 * runtime's internal shape.
 *
 * `scope` and not `tenantId`: the scope carries the tenant AND what this particular requester may
 * read. Passing it to a query is how a plugin's tool answers the same rows the person who
 * started the run would see, rather than everything in the organisation.
 */
export interface ToolCtx {
  db: Database
  config: PluginConfig
  env: PluginBindings
  /**
   * The capabilities a tool runs on, the run's own: its hosted models (`ai`), its storage, and the
   * document converter (`converter`: PDF, Office and HTML → markdown; `null` when the deployment
   * has none). What the kit's functions that take a context read (`searchKnowledge(ctx, …)` from a
   * tool). Never one rebuilt from `env`.
   */
  platform: Pick<PluginPlatform, 'ai' | 'storage' | 'converter'>
  scope: AccessScope
  /** The run's tenant — `scope.tenantId`, surfaced because every query needs it. */
  tenantId: string
  /**
   * Does the requester hold this CASL grant now? Offer a tool that writes only when they hold your
   * subject's manage (`ctx.can('manage', MY_SUBJECT)`) — never decide that from `scope.bypass`,
   * which is the row-visibility flag and is true for roles your grants treat as read-only. A run
   * with no requester holds nothing.
   */
  can: AbilityCheck
  /** The CALLER's budget for one document window, in characters. An agent run's is far larger than a chat turn's. */
  maxDocumentChars?: number
  /**
   * The http(s) URLs the person behind this call wrote themselves, normalised with `new URL()` and
   * no fragment: the chat person's own messages, or an agent run's input when a person submitted it
   * through the API. Never text from a tool result, a page, a document, an email, the model, or a run
   * a plugin or event started (empty there). A tool that fetches the web reads a URL only when it is
   * in here or its own search returned it — compare `new URL(x)` with its hash cleared, `toString()`.
   */
  requesterUrls: ReadonlySet<string>
  /**
   * R2 (the `FILES` bucket), or a 503 `storage_not_configured` — the same service every other
   * context's `storage()` returns. Read and write under `tenants/<ctx.tenantId>/<plugin id>/…`;
   * the tenant is the RUN's, never one the model named.
   */
  storage(): StorageService
  /**
   * The feature keys the run's organisation has — what `ctx.features(tenantId)` answers in a job.
   * A plugin whose tool belongs to a flagged surface returns `[]` when the flag is off, so a dark
   * feature costs no prompt tokens and the model never sees a tool it could only fail with.
   */
  features(): Promise<readonly string[]>
  /**
   * The person behind this call — their role, the admin-level flag (owner, admin, support or a
   * global admin) and their groups with each group's TYPE name — or `null` for a run nobody
   * started. Their own facts, already resolved by the caller; use them to SCOPE (a semantic
   * layer's security context), and gate on `can` rather than on `role`.
   */
  requester: ToolRequester | null
  /**
   * The requester's role inside the unit whose `tools(ctx)` builder this is — their tenant role,
   * raised by a domain grant one of their groups holds here. `null` for a run nobody started.
   */
  unitRole: MembershipRole | null
  /** Admin-level inside this unit (a global admin always is); `false` with no requester. */
  isUnitAdmin: boolean
  /**
   * The app's units, as the run was handed them: what a tool reading a registry other units fill
   * passes to `extensions(ctx, key)` (the analytics plugin's cube tools compile every contributed
   * cube), and what `listAgents(ctx)` reads.
   */
  units: PluginContext['units']
  /**
   * Who the tools act for: the chatting person, the MCP client's person, or the run's actor (its
   * requester while they still hold access, else its unit's system actor). Pass it on to what
   * records (`recordActivityAs`) or reads as the caller (`searchKnowledgeAs`). Read it; never build
   * one.
   */
  actor: Actor
  /**
   * The integrations the requester's call may use (`./integrations`): `await ctx.integrations.client({
   * integration: 'xero' })`. Whose credential acts is the run's, never an argument, and the audit row
   * and the span say so.
   */
  integrations: ContextIntegrations
  /**
   * The person who asked, as a route's service takes them: call the function your screen's route
   * calls, and it checks, records and refuses exactly as it does there.
   *
   *     handler: async input => {
   *       const me: PersonCtx = ctx.asPerson()
   *       return JSON.stringify(await publishPageAs(me, input))
   *     }
   *
   * Their roles, groups, flags and units are today's: resolved for this approval, this MCP call, and
   * in chat for this message, then again before each call of a tool that writes or may send data out. **Call it in the handler**, never while building the list: in an agent run it
   * throws 403 `tool_needs_person`, whoever started the run, so such a tool declares
   * `surfaces: ['chat', 'mcp']`. A role confined to its own paths is 403 `role_confined`.
   *
   * Over an AI client that may only read, whatever the tool declares, the database, the store and
   * every effect refuse a change with 403 `read_only_connection`. That covers what goes through this
   * context, and a change `defer`red there is refused after the tool has answered, so only the log says
   * it: `ToolCtx`'s own `db`, `env` and `storage()`, and a `fetch`, are the tool's to answer for
   * with `sideEffects` and `egress`.
   */
  asPerson(): PersonCtx
}

/** One lazy read, shared by every call of the returned function. */
function once<T>(read: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined
  return () => {
    value ??= read()
    return value
  }
}

/** Adapt the runtime's tool context. The only place a plugin's tools name a core internal. */
export function toolCtx(ctx: AgentToolContext): ToolCtx {
  const records = cardRecordsOf(ctx)
  const integrations = boundIntegrations(
    {
      db: records ?? ctx.db,
      config: ctx.cfg,
      units: ctx.units,
      who: () => ({
        actor: actorOrPublic(ctx.actor),
        requesterUserId: ctx.requester?.userId ?? null,
        ...(ctx.actAs && { actAs: ctx.actAs }),
        runId: () => activeToolAudit()?.runId ?? null,
      }),
      features: tenantId =>
        ctx.features
          ? Promise.resolve(ctx.features)
          : tenantFeatures(ctx.db, ctx.cfg, ctx, tenantId),
    },
    ctx.scope.tenantId
  )
  return {
    db: ctx.db,
    config: ctx.cfg,
    env: ctx.env as PluginBindings,
    platform: withConverter(ctx.platform),
    scope: ctx.scope,
    tenantId: ctx.scope.tenantId,
    can: ctx.can ?? (() => false),
    ...(ctx.maxDocumentChars !== undefined && { maxDocumentChars: ctx.maxDocumentChars }),
    requesterUrls: ctx.requesterUrls ?? noRequesterUrls(),
    storage: () => filesStorage(ctx.platform.storage),
    // The caller's resolved flags when it has them (chat, MCP); otherwise the tenant's, read once.
    features: ctx.features
      ? async () => ctx.features as readonly string[]
      : once(() => tenantFeatures(ctx.db, ctx.cfg, ctx, ctx.scope.tenantId)),
    requester: ctx.requester ?? null,
    ...unitRoleFor(ctx),
    units: ctx.units,
    // Set on every context the kit builds for tools that run; the public actor stands in for a
    // hand-built one that names nobody (`actorOrPublic`).
    actor: actorOrPublic(ctx.actor),
    integrations: records ? readOnlyIntegrations(integrations) : integrations,
    asPerson: () => {
      const { readOnly, records: _, ...person } = toolPersonOf(ctx)
      const deps = {
        ...person,
        // The tool's own handle: the stream's in chat, and the organisation's under row-level security.
        db: ctx.db,
        config: ctx.cfg,
        env: ctx.env as PluginBindings,
        units: ctx.units,
        contracts: ctx.contracts,
        ...(ctx.unitId !== undefined && { unitId: ctx.unitId }),
      }
      return readOnly ? readOnlyPersonCtx(deps) : personCtx(deps)
    },
  }
}

/** The run's platform as a tool reads it: a hand-built one with no converter answers `null`. */
function withConverter(
  platform: CoreAgentToolContext['platform']
): Pick<PluginPlatform, 'ai' | 'storage' | 'converter'> {
  if (platform.converter !== undefined)
    return platform as Pick<PluginPlatform, 'ai' | 'storage' | 'converter'>
  return { ai: platform.ai, storage: platform.storage, converter: null }
}

/**
 * The requester's role in `ctx.unitId`, and whether it sees every row there (`seesAllRows` of that
 * role in the app's matrix; a requester's `isAdmin` already folds in a global admin). The kit's
 * default matrix answers a hand-built context with no units.
 */
function unitRoleFor(ctx: CoreAgentToolContext): {
  unitRole: MembershipRole | null
  isUnitAdmin: boolean
} {
  const requester = ctx.requester
  if (!requester) return { unitRole: null, isUnitAdmin: false }
  const unitRole = unitRoleOf(requester.role, requester.domainRoles, ctx.unitId)
  const roles = roleMatrixIfAny(ctx.units) ?? kitRoles
  const isUnitAdmin = requester.isAdmin || roleProperties(roles, unitRole).seesAllRows
  return { unitRole, isUnitAdmin }
}

/** A tool as {@link defineTool} takes it: `egress` answered, never left out. */
export type DefinedTool<Input> = Tool<Input> & { egress: boolean }

/**
 * Declare a tool. A thin helper, and its only job is to be the thing a plugin imports instead of
 * the `Tool` type from a core path — but it is also where the two rules in this file's header can
 * be stated where somebody is looking.
 *
 * A tool with **no handler is TERMINAL**: its validated input is the agent's answer, and the loop
 * stops when the model calls it.
 *
 * **Where it is offered**: `surfaces` (`'chat' | 'agents' | 'mcp'`, absent = all). On the MCP
 * server a tool needs a handler and no approval gate (or `mcp.withoutApproval`, its author's reason
 * to run there without one), and `mcp` shapes how a client sees it:
 * `scope` (`mcp:read`, or `mcp:write` for a `sideEffects` tool), `annotations` (defaulted from
 * `sideEffects`/`durable`), `title`, `outputSchema`. Whether a tenant exposes it is the tenant's.
 *
 * **Answer `egress`** — can this tool send your data outside your organisation, by email, a
 * webhook, a web request, or by publishing a page? It is required, here and at run time — and
 * `readsContent` (see `Tool`). Write them in this call: the check reads the values `tools(ctx)`
 * returns, and falls back to this call's text when your builder queries before it builds.
 */
export function defineTool<Input>(tool: DefinedTool<Input>): Tool<Input> {
  return tool
}

/** One kind of thing a chat may be about, as its unit writes it (`defineChatContext`). */
export interface ChatContextInput<
  Ref extends ZodType<Record<string, unknown>>,
  Hint extends ZodType<Record<string, unknown>>,
> {
  /** `<unit id>.<name>`, lower-case: `example-sales.lead`. */
  kind: string
  /** What names the thing: its ids, never its text. A conversation keeps the ref it was opened with. */
  ref: Ref
  /**
   * What the person is looking at in it (a selected row), sent with each message. It comes from the
   * browser: use it to say what "this" is, never to decide what they may see or do.
   */
  hint?: Hint
  /**
   * What the chat is about now, for the person who asks. `me` is them, as a route's service has them,
   * and may only read: make the read your screen's route makes, and refuse as it does (`me.guard`,
   * `me.notFound()`). It runs before every message, so the assistant never works from an old copy, and
   * again before each call that changes something. Answer a title, and a short text with the ids the
   * tools take; the model gets it as data, beside the person's message. `tools` in the answer replaces
   * the kind's own for this one as it is now (an archived record). It only narrows: name some of those
   * the kind lists or, where it lists none, some of the unit's own.
   */
  open(
    me: PersonCtx,
    ref: z.output<Ref>,
    hint: z.output<Hint> | undefined
  ): Promise<ChatContextAnswer>
  /** Who may use it, checked before `open`: 403 for anyone else. */
  guard?: ChatContextDefinition['guard']
  /** The feature flag it is behind: 404 in an organisation without it. */
  feature?: string
  /**
   * The tools its assistant has: a list of names (the unit's own, the kit's, another unit's), or
   * `'all'` the person has in ordinary chat. Absent: the unit's own tools and knowledge search
   * (`search_knowledge`, `get_document`). It only narrows: rights, flags, approval and the
   * organisation's limits hold as in ordinary chat, and a tool outside it is neither described to the
   * model nor callable. The gate fails on a name no installed unit has.
   *
   * A list picks TOOLS. To keep one that acts to the open record, name the id in its input as `ref`
   * does: the kit then refuses a call about another. A tool that takes it under another name compares
   * the two itself, with `call.context`, and says so (`Tool.ownContextCheck`).
   */
  tools?: ChatContextTools
  /** Only questions: no tool that changes anything, or may send data out, is offered. */
  readOnly?: boolean
  /** What the assistant is here for, in the unit's fixed words; never data. */
  instructions?: string
  /** Model turns one reply may take, 1 to 20 (chat's own is 6). */
  maxTurns?: number
  /**
   * Where the chat has many tools of connected services, it is sent a card for each and loads those it
   * needs. `false` sends every one in full; `{ always: [names] }` sends those named in full.
   */
  toolCards?: ChatContextDefinition['toolCards']
}

/**
 * One kind of thing a chat on a page may be about, for `chatContexts` on a domain or a plugin. Any page
 * then renders `<ChatPanel context={{ kind: 'example-sales.lead', ref: { leadId } }} />`
 * (`@rocketflare/kit-sdk/ui-chat`):
 *
 *     defineChatContext({
 *       kind: 'example-sales.lead',
 *       ref: z.object({ leadId: z.string().uuid() }),
 *       readOnly: true,
 *       open: async (me, { leadId }) => {
 *         const lead = await readLeadAs(me, leadId)
 *         return { title: lead.name, text: `Stage: ${lead.stage}. Notes: ${lead.notes}` }
 *       },
 *     })
 */
export function defineChatContext<
  Ref extends ZodType<Record<string, unknown>>,
  Hint extends ZodType<Record<string, unknown>> = ZodType<Record<string, unknown>>,
>(input: ChatContextInput<Ref, Hint>): ChatContextDefinition {
  const problem = chatContextProblem(input.kind, input.maxTurns)
  if (problem) throw new Error(`defineChatContext: ${problem}`)
  const { open, ...definition } = input
  return {
    ...definition,
    open: (ctx, ref, hint) =>
      open(toolCtx(ctx).asPerson(), ref as z.output<Ref>, hint as z.output<Hint> | undefined),
  }
}

/**
 * What a plugin's `run(ctx)` is handed.
 *
 * `toolLoop` and `structured` are methods rather than imports because both need the resolved
 * client, the model and the token ceiling that the RUNTIME chose for this run — per-agent model
 * assignment applies, so an agent that built its own client would quietly ignore the tenant's
 * configuration. They also wire the approval plumbing (`approvals`, `runApproved`) that a gated
 * tool needs and that is easy to forget: without the first an answered gate is asked again, and
 * without the second an approved write repeats on a step retry.
 */
export interface AgentCtx<Input = unknown> {
  /** The database; filter every query by `tenantId`. */
  db: Database
  /** The app's typed config: read vars here, never from `env`. */
  config: PluginConfig
  /** The Worker's bindings, for a binding of the unit's own. */
  env: PluginBindings
  /** The run's structured logger. */
  logger: AgentContext['logger']
  /** The organisation the run belongs to. */
  tenantId: string
  /** This run's id (`agent_runs.id`). */
  runId: string
  /** Who asked; null for a system-triggered run. */
  userId: string | null
  /**
   * Who the run acts as: the person who asked while they still hold access, else its unit's
   * system actor. Read it; never build one.
   */
  actor: Actor
  /**
   * The record the run is about (`{ type, id }`), named when it was started; null for none. The
   * kit nudges it on each state change of the run, to the people who may see the run.
   */
  subject: RunSubject | null
  /** Already validated against the agent's own `inputSchema`, twice: at enqueue and before `run()`. */
  input: Input
  /**
   * The integrations this run may call by itself (`ctx.integrations.client({ integration })`), as
   * the run's own actor: its requester's connection, else the organisation's, and an `actAs` person's
   * only under their consent. Tools the run calls resolve the same way.
   */
  integrations: ContextIntegrations
  /**
   * Refresh this organisation's screens of one of YOUR entities — `entity.changed { entity, id }`,
   * sent at once. `entity` is in your unit's namespace (`<id>:<name>`, the query-key root); any
   * other throws, as a bug. Carries no data: the screens re-query.
   */
  nudge(entity: string, id?: string): void
  /** The built-in knowledge tools plus every installed plugin's, bound to this run's scope. */
  tools: Tool[]
  /**
   * R2 (the `FILES` bucket), or a 503 `storage_not_configured` — the same service every other
   * context's `storage()` returns. Read and write under `tenants/<ctx.tenantId>/<plugin id>/…`. A
   * write is a side effect, so it goes through `once` like any other.
   */
  storage(): StorageService
  /**
   * Emit a declared plugin event in the run's organisation. A side effect: wrap it in
   * `once`, and derive its `idempotencyKey` from `runId`, so a retried step emits once.
   */
  emit: TenantEmit
  /**
   * Index text in this organisation's knowledge base: `ingestDocument`
   * (`@rocketflare/kit-sdk/knowledge`), bound to the run's organisation and acting as `actor`. A
   * side effect: wrap it in `once`, and give it an `externalId` so a later run updates the one
   * document rather than adding a second.
   */
  ingestDocument(input: Omit<PluginIngestTextInput, 'tenantId'>): Promise<PluginIngestResult>
  /** The system prompt for this agent's `promptKey`, with `appName`/`tenantName` filled in. */
  prompt(vars?: Record<string, string | undefined>): Promise<string>
  /** A durable timeline row. Never throws — progress must not be able to fail a run. */
  step(
    key: string,
    label: string,
    status: 'running' | 'done' | 'error',
    detail?: string
  ): Promise<void>
  /** Throws when the run was asked to stop. Call it between model turns. */
  checkCancelled(): Promise<void>
  /**
   * Aborts when the run is asked to stop. `toolLoop` and `structured` already pass it; hand it to
   * your own `fetch`es so a cancel reaches them in flight.
   */
  signal: AbortSignal
  /**
   * Run `fn` at most once per `key` across every attempt, replaying its recorded result after.
   *
   * **Anything with a side effect goes through here** — an ingest, a ledger write, an outbound
   * call — because a retry re-enters `run()` from the TOP, and so does a resume after a human
   * answered. `key` is yours and must be stable across attempts, and **the same key twice in one
   * attempt throws** — a call that repeats with different arguments passes them as
   * `options.inputs`, which become part of the key (`label#<hash>`). The result is stored as
   * jsonb, so return ids and scalars, never rows.
   */
  once<T>(key: string, fn: () => Promise<T>, options?: { inputs?: unknown }): Promise<T>
  /**
   * Record what this run has durably done, so a run that fails or is cancelled later still says
   * what was kept.
   *
   * Call it after the point of no return — the `once` that saved the record or made the booking —
   * with ids and scalars (`{ invoiceId }`). One value per run, kept whatever its end: each call
   * replaces it, so a retry that records it again keeps one. A page that follows the run reads
   * `run.committed` (null when never called) and, on a failed run, says what was saved.
   */
  committed(value: unknown): Promise<void>
  /**
   * Start another agent (a kit one or a plugin's) as a CHILD run and resolve with its output.
   * This run parks while the child runs and is woken when it settles; a failed or cancelled child
   * throws. `key` must be stable across attempts. Its budget is what this run could still spend.
   */
  spawn<Output = unknown>(key: string, agentKey: AgentKey, input: unknown): Promise<Output>
  /**
   * The agentic loop, with this run's client, model, ceiling, approval plumbing and journal
   * already bound: a retried attempt is served the turns and tool results it already recorded,
   * so it is never billed twice and never re-runs a finished tool. Mark a tool that writes
   * `sideEffects: true` (and `durable: true` if it passes `call.idempotencyKey` on); give a
   * second loop in the same run its own `key`.
   */
  toolLoop(options: PluginToolLoopOptions): Promise<ToolLoopResult>
  /** One forced tool call, zod-validated, one retry with the issues fed back. */
  structured<T>(options: PluginStructuredOptions<T>): Promise<T>
  /**
   * Typed questions answered with probabilities: `decide(key, { state, questions })`,
   * `decide.sift(key, …)`, `decide.pick(key, …)`. The tenant's decisions engine answers —
   * TypeSafe's Jev, Cloudflare's Clef, or the chat model's uncalibrated fallback — and every call is recorded once per
   * `key`, so `key` must be stable across attempts, exactly like `once`.
   */
  decide: AgentDecide
  /**
   * Ask the person a question and park the run until they answer — `approval`,
   * `choice`, `input` or `form`. The SECOND time this line runs (the run resumed after the answer,
   * re-entering `run()` from the top) it returns the answer instead of asking again, which is why
   * **`key` must be stable across attempts**: derive it from a step or a round number your code
   * controls, never from model output that may differ on the replay. Everything after the call is
   * on the far side of a deploy, so a side effect there still goes through `once`.
   *
   * A declined `approval` throws (the run is cancelled); a declined `choice` / `input` / `form` comes
   * back as `status: 'cancelled'` for the agent to handle. Parse `payload` with
   * `interruptPayloadSchema(spec)` from `@rocketflare/kit-contracts/ai/interrupts`.
   */
  interrupt(ask: AgentInterruptAsk): Promise<AgentInterruptAnswer>
  /**
   * The provider and model this run resolved to (per-agent `agent_models` assignment applied) —
   * what `recordUsage` needs to ledger a `structured` call's `onUsage`. Read-only: the client
   * itself stays with the runtime.
   */
  readonly chatModel: { readonly provider: AiProvider; readonly model: string }
}

/** `runToolLoop` minus what the runtime supplies. */
export type PluginToolLoopOptions = Omit<
  RunToolLoopOptions,
  'model' | 'maxTokens' | 'approvals' | 'runApproved' | 'journal' | 'admission'
> & { maxTokens?: number }

/** `callStructuredTool` minus what the runtime supplies. */
export type PluginStructuredOptions<T> = Omit<
  CallStructuredToolOptions<T>,
  'model' | 'maxTokens'
> & {
  maxTokens?: number
}

/** What {@link agentCtx} does with a context the runtime did not build. */
interface AgentCtxOptions {
  /**
   * The admission for a context that carries none (`ctx.admission` is not one the runtime built):
   * a real judgement of the loop's tools, never an open one. Absent, it is the kit's own judgement
   * of a loop outside the runtime over the context's agents (`ctx.units`): the trifecta refused,
   * the organisation's autonomy limit applied, every call audited. A context with no units has no
   * agents to judge by, and its loop is refused (`tool_loop_unadmitted`).
   */
  admitOutsideRuntime?: () => Promise<ToolLoopAdmission>
}

/**
 * The kit's judgement of a tool loop run outside the agent runtime (a test calling an agent's
 * `run` itself): the same rules a run's admission applies, over the agents in the context's units.
 * Loaded at call time, as the SDK always loaded it: the governance module reads the agent
 * registry, which must stay off this module's load path.
 */
async function admitOutsideRuntime<Input>(ctx: AgentContext<Input>): Promise<ToolLoopAdmission> {
  const [{ admissionOutsideRuntime }, { agentDirectoryOf }] = await Promise.all([
    import('@rocketflare/kit-agents/governance/internal/loop-admission'),
    import('@rocketflare/kit-agents/unit'),
  ])
  return admissionOutsideRuntime(ctx, agentDirectoryOf(ctx.units))
}

/**
 * Adapt the runtime's `AgentContext`.
 *
 * Note what is NOT forwarded: `chat` (the raw client), `emit` (the untyped event writer), `tracer`
 * and `cfg`. An agent that needs the raw client is an agent doing something the loop does not
 * cover, and that is a conversation to have rather than a field to expose by default.
 */
export function agentCtx<Input>(
  ctx: AgentContext<Input>,
  options: AgentCtxOptions = {}
): AgentCtx<Input> {
  // The run's own admission when the runtime built this context; otherwise the caller's judgement
  // of the loop, or none at all, which `runToolLoop` refuses before anything runs.
  const admission = async (): Promise<ToolLoopAdmission> => {
    const given: unknown = ctx.admission
    if (ToolLoopAdmission.is(given)) return ctx.admission
    if (options.admitOutsideRuntime) return options.admitOutsideRuntime()
    // No units, no agents to judge by: no admission, which `runToolLoop` refuses.
    return (ctx as Partial<AgentContext<Input>>).units ? admitOutsideRuntime(ctx) : ctx.admission
  }
  // The runtime always sets it; the public actor stands in for a hand-built context's none.
  const actor = actorOrPublic(ctx.actor)
  return {
    db: ctx.db,
    config: ctx.cfg,
    env: ctx.env as PluginBindings,
    logger: ctx.logger,
    tenantId: ctx.tenantId,
    runId: ctx.runId,
    userId: ctx.userId,
    actor,
    subject: ctx.subject ?? null,
    input: ctx.input,
    integrations: boundIntegrations(
      {
        db: ctx.db,
        config: ctx.cfg,
        units: ctx.units,
        tracer: ctx.tracer,
        who: () => ({
          actor,
          requesterUserId: ctx.userId,
          ...(ctx.actAs && { actAs: ctx.actAs }),
          runId: ctx.runId,
        }),
        features: tenantId => tenantFeatures(ctx.db, ctx.cfg, ctx, tenantId),
      },
      ctx.tenantId
    ),
    nudge: (entity, id) => ctx.nudge(entity, id),
    tools: ctx.tools,
    storage: () => filesStorage(ctx.platform.storage),
    emit: tenantEmitter(
      { db: ctx.db, logger: ctx.logger, platform: ctx.platform, units: ctx.units, actor },
      ctx.tenantId
    ),
    ingestDocument: async input => {
      // Loaded on the first ingest, so the knowledge code stays out of every agent's start-up.
      const { ingestDocument } = await import('./knowledge')
      return ingestDocument(
        {
          db: ctx.db,
          config: ctx.cfg,
          platform: ctx.platform,
          units: ctx.units,
          contracts: ctx.contracts,
          actor,
        },
        { ...input, tenantId: ctx.tenantId }
      )
    },
    prompt: vars => ctx.prompt(vars),
    step: (key, label, status, detail) => ctx.step(key, label, status, detail),
    checkCancelled: () => ctx.checkCancelled(),
    signal: ctx.signal,
    once: (key, fn, options) =>
      ctx.once(key, fn, options?.inputs !== undefined ? { inputs: options.inputs } : undefined),
    committed: value => ctx.committed(value),
    decide: ctx.decide,
    spawn: (key, agentKey, input) => ctx.spawn(key, agentKey, input),
    interrupt: ask => ctx.interrupt(ask),
    // Read when asked, never here: an agent that calls no model runs with no provider at all.
    get chatModel() {
      return { provider: ctx.chat.client.provider, model: ctx.chat.model }
    },
    toolLoop: async loop =>
      runToolLoop(ctx.chat.client, {
        ...loop,
        model: ctx.chat.model,
        maxTokens: loop.maxTokens ?? ctx.chat.maxOutputTokens,
        approvals: ctx.approvals,
        runApproved: ctx.once,
        journal: ctx.journal,
        admission: await admission(),
        signal: loop.signal ?? ctx.signal,
      }),
    structured: call =>
      callStructuredTool(ctx.chat.client, {
        ...call,
        model: ctx.chat.model,
        maxTokens: call.maxTokens ?? ctx.chat.maxOutputTokens,
        signal: call.signal ?? ctx.signal,
      }),
  }
}

/**
 * Would a chat model resolve for this prompt key and tenant? Answers the same question
 * `resolveChat` will, without building a client, so a plugin's route or UI can say "no model" up
 * front instead of failing inside a run. A function-scope import, for the barrel cycle `./agent-runs`
 * explains: `@rocketflare/kit-ai/models/internal/resolve` reads the prompt registry, which reads
 * the plugin barrel.
 */
export async function chatModelAvailable(
  ctx: Pick<PluginContext, 'db' | 'config'> & { platform: Pick<PluginPlatform, 'ai'> },
  tenantId: string,
  promptKey: string
): Promise<boolean> {
  const { planChat, platformChat } = await import('@rocketflare/kit-ai/models/internal/resolve')
  const { config: row } = await planChat(ctx.db, tenantId, promptKey as PromptKey)
  return row !== undefined || platformChat(ctx.config, ctx.platform) !== null
}

/**
 * What `chatModelAvailable` reads of its context: its own
 * `platform` when the kit built it, the app's in its place when a plugin assembled it by hand. The
 * form here takes a context that carries `platform`.
 */
export type ChatModelContext = Pick<PluginContext, 'db' | 'config' | 'env'> &
  Partial<Pick<PluginContext, 'platform'>>

/** A plugin's agent, as `ServerPlugin.agents` takes it. */
export type PluginAgent<Input = unknown, Output = unknown> = AgentDefinition<Input, Output>

/** One registered agent, as a catalogue lists it: no schemas, nothing tenant-specific. */
export interface AgentSummary {
  key: string
  title: string
  description: string
}

/**
 * Every agent of the app — the kit's and every installed unit's — as `{ key, title, description }`,
 * the same catalogue `GET /api/agents` serves, read from the context's units. The caller decides
 * who may see it (`read AgentRun` is the kit's guard).
 */
export async function listAgents(
  ctx: Pick<PluginContext, 'units'>
): Promise<readonly AgentSummary[]> {
  const { agentDirectoryOf } = await import('@rocketflare/kit-agents/unit')
  return agentDefinitions(agentDirectoryOf(ctx.units)).map(({ meta }) => ({
    key: meta.key,
    title: meta.title,
    description: meta.description,
  }))
}

/**
 * The agents that opt in (`bindable`) to being started by `event` — what an editor's agent picker
 * lists — read from the context's units. The same list for every tenant: agents are code. A
 * browser reads it through `GET /api/agents/bindable?event=` (`read AgentRun`), which answers this.
 */
export async function listBindableAgents(
  ctx: Pick<PluginContext, 'units'>,
  event: EventName | string
): Promise<BindableAgent[]> {
  const [{ bindableAgents }, { agentDirectoryOf }] = await Promise.all([
    import('@rocketflare/kit-agents/runs/internal/triggers'),
    import('@rocketflare/kit-agents/unit'),
  ])
  return bindableAgents(event, agentDirectoryOf(ctx.units))
}

// ---- ctx.ai: a unit's one-shot model call ---------------------------------------------------

/** What `ctx.ai.structured` takes. */
export interface StructuredCallOptions<S extends ZodType> extends ModelCallOptions {
  /**
   * A key THIS unit registered in its `prompts`: its text (the organisation's override, or the
   * default) is the system prompt, rendered with `vars`, and an `agent_models` assignment for it
   * picks the model. The unit that registered it is the unit the call is charged to.
   */
  promptKey: string
  /** `{{variables}}` for the prompt, over the defaults `appName` and `tenantName`. */
  vars?: Record<string, string | undefined>
  /** What the model reads as the person's turn: the document to classify, the record to sum up. */
  input: string
  /**
   * Images the model reads after `input`: a document photo, a receipt. Each is the bytes
   * (`{ type: 'image', mediaType, data }`, base64) or an `https://` URL the provider fetches —
   * never this deployment. Checked once the model is resolved and before any request: the type,
   * the size (`AI_IMAGE_MAX_BYTES`), the URL, and whether the model reads images at all (400
   * `validation_failed`, `details[0].code` the reason). A trace records each image's type and
   * size only. A file the caller stores is read under the caller's own access and passed as bytes.
   */
  images?: readonly ImageBlock[]
  /** The answer's shape. The model answers through one forced tool; a reply that fails it is asked again once. */
  schema: S
  /** The `ai_usage` label: `<unit id>`, `<unit id>:<what>` or `<unit id>.<what>`. */
  feature: string
  /** A model id of the resolved provider, in place of the one the chain picked. */
  model?: string
  /** Output tokens for one call; default the resolved ceiling (`AGENT_MAX_OUTPUT_TOKENS`). */
  maxTokens?: number
}

/**
 * `ctx.ai` on a route, an event handler and (with a `tenantId`) a job: a unit's single model calls
 * outside any agent run, on the same chain, budgets, ledger and tracer as everything else.
 */
export interface UnitAi {
  /**
   * One structured model call, parsed by `schema` (`z.infer<S>`), in THIS context's organisation.
   * In order, before anything is spent: the prompt must be the unit's own (and, on a route, the
   * answering unit's), the unit on for the organisation (404 `domain_unavailable`), the
   * organisation active (403 `tenant_suspended`), the unit's daily cap and the organisation's
   * `AGENT_TENANT_DAILY_COST_USD` unspent (429 `ai_budget_exceeded`), and a model the chain
   * resolves under the call's `ModelCallOptions` (503 `ai_not_configured`). Each model request is
   * one `ai_usage` row — the unit's `domain`, the actor's person (null for a system actor), and
   * counted against the organisation's agent spend cap — and one `chat <model>` span under the
   * active span (else a trace of its own), without content when `privacy: 'strict'`. A reply that
   * fails the schema twice throws `StructuredOutputError`.
   */
  structured<S extends ZodType>(options: StructuredCallOptions<S>): Promise<z.infer<S>>
}

/** `ctx.ai` in a job: a job is bound to no organisation, so each call names one. */
export interface JobAi {
  /** As `UnitAi.structured`, in `tenantId` — which a job acting for a person must share with them. */
  structured<S extends ZodType>(
    options: StructuredCallOptions<S> & { tenantId: string }
  ): Promise<z.infer<S>>
}

/** What a context's `ai` is built from: its own handle, config, models, units, tracer and actor. */
export interface UnitAiDeps {
  db: Database
  config: PluginConfig
  platform: Pick<PluginPlatform, 'ai'>
  units: PluginContext['units']
  /** The invocation's tracer (a request's, a job's); the no-op when it has none. */
  tracer?: Tracer
  actor?: Actor
  /** A route's answering unit (`unitId`): its prompts only. Absent on a job or an event. */
  unitId?: string
}

/** The forced tool a structured unit call answers through. */
const STRUCTURED_TOOL = 'submit_answer'

/** Why `feature` is not a usage label `unitId` may record under, or null. Pure. */
function unitFeatureIssue(unitId: string, feature: string): string | null {
  if (feature === unitId) return null
  if (
    (feature.startsWith(`${unitId}:`) || feature.startsWith(`${unitId}.`)) &&
    feature.length > unitId.length + 1
  ) {
    return null
  }
  return `feature '${feature}' must be '${unitId}', '${unitId}:<what>' or '${unitId}.<what>'`
}

/**
 * Every model request of one structured call as an `ai_usage` row the moment it returns — awaited,
 * so a call whose answer fails validation still leaves a row for each request it paid for.
 */
function ledgered(client: ChatClient, record: (result: ChatResult) => Promise<void>): ChatClient {
  return {
    provider: client.provider,
    ...(client.countTokens && { countTokens: client.countTokens.bind(client) }),
    complete: async params => {
      const result = await client.complete(params)
      await record(result)
      return result
    },
    stream: params => client.stream(params),
  }
}

/** One structured call, in `tenantId`. The body of every context's `ai.structured`. */
async function structuredUnitCall<S extends ZodType>(
  deps: UnitAiDeps,
  tenantId: string,
  options: StructuredCallOptions<S>
): Promise<z.infer<S>> {
  const { db, config, units } = deps
  // Function-scope, for the cycle `./chat` names: the registry and the budgets read the units.
  const [
    { promptOwner, promptPlatformModel, resolvePrompt },
    { assertDomainSpend },
    { assertTenantDailyBudget },
  ] = await Promise.all([
    import('@rocketflare/kit-ai/prompts/internal/registry'),
    import('@rocketflare/kit-agents/budgets/budgets'),
    import('@rocketflare/kit-agents/budgets/internal/meter'),
  ])
  const { assertChatPriced, resolveChat } = await import(
    '@rocketflare/kit-ai/models/internal/resolve'
  )

  const unitId = promptOwner(units, options.promptKey)
  if (!unitId) {
    throw new Error(
      `ai.structured: prompt '${options.promptKey}' is not registered by any installed unit's prompts`
    )
  }
  if (deps.unitId !== undefined && deps.unitId !== unitId) {
    throw new Error(
      `ai.structured: prompt '${options.promptKey}' is the ${unitId} unit's, not the ${deps.unitId} unit's`
    )
  }
  const featureIssue = unitFeatureIssue(unitId, options.feature)
  if (featureIssue) throw new Error(`ai.structured: ${featureIssue}`)
  // A person's work is done in their organisation only.
  const actor = deps.actor
  if (actor?.kind === 'person' && actor.tenantId !== null && actor.tenantId !== tenantId) {
    throw new ForbiddenError('This call is outside the organisation it acts for')
  }
  if (actor?.kind === 'public') {
    throw new ForbiddenError('A public request makes no model call')
  }

  const modelCall = modelCallParams(options)
  const strict = options.privacy === 'strict'
  const unit = units.find(u => u.id === unitId) as
    | { budget?: { dailyCostUsd?: number } }
    | undefined
  const costCapped = unit?.budget?.dailyCostUsd !== undefined
  // Every gate's read starts together and is judged in the order the gates have always run: the
  // unit is on, the organisation is active, the unit's cap, the organisation's cap, then the model
  // (the 503). The status comes from the invocation's memo; the prompt waits only for its name,
  // and is judged after the images are.
  const tenantRead = started(tenantStatusOf(db, tenantId))
  const promptRead = started(
    tenantRead.then(tenant =>
      resolvePrompt(db, units, tenantId, options.promptKey as never, {
        appName: config.APP_NAME,
        tenantName: tenant?.name ?? '',
        ...options.vars,
      })
    )
  )
  const [, , , , resolved] = await inOrder([
    requireUnitOn({ db, tenantId }, unitId),
    tenantRead.then(tenant => {
      if (tenant?.status !== 'active') {
        throw new ForbiddenError('Organisation is suspended', 'tenant_suspended')
      }
    }),
    assertDomainSpend(db, units, tenantId, unitId),
    assertTenantDailyBudget(db, config, tenantId),
    resolveChat(db, config, deps.platform, tenantId, {
      promptKey: options.promptKey as PromptKey,
      // The model the unit chose for this prompt on the platform tier (F87), when it chose one.
      platformModel: promptPlatformModel(units, options.promptKey),
      // The unit's own daily cap counts priced rows only: an unpriced model it pays for is refused.
      costCapped,
      ...(options.requireConfigured && { requireConfigured: true }),
      ...(strict && { privacy: 'strict' as const }),
    }),
  ])
  const model = options.model ?? resolved.model
  // A model the unit names is held to the same price rule as the one the resolver picked.
  assertChatPriced(config, { ...resolved, model }, costCapped)
  const messages: ChatMessage[] = [
    {
      role: 'user',
      content: options.images?.length
        ? [{ type: 'text', text: options.input }, ...options.images]
        : options.input,
    },
  ]
  // The client refuses a bad image too; checked here first so a route answers 400, not a failure.
  try {
    assertImagesAllowed(
      resolved.provider,
      { messages, model },
      {
        maxBytes: config.AI_IMAGE_MAX_BYTES ?? DEFAULT_IMAGE_MAX_BYTES,
        maxTotalBytes: config.AI_IMAGE_MAX_TOTAL_BYTES ?? DEFAULT_IMAGE_MAX_TOTAL_BYTES,
      }
    )
  } catch (error) {
    if (!(error instanceof AiImageRefusedError)) throw error
    throw new ValidationError(
      [{ path: ['images'], code: error.reason, message: error.message }],
      `Invalid images: ${error.message}`
    )
  }
  const system = await promptRead
  const userId = actorUserId(actor)

  const tracer = deps.tracer ?? noopTracer
  // How many images, never what they hold; a strict call records not even that.
  const imageCount = !strict && options.images?.length ? options.images.length : 0
  const attributes = {
    'rocketflare.domain': unitId,
    'rocketflare.feature': options.feature,
    ...(actor && { 'rocketflare.actor.kind': actor.kind }),
    ...(actor?.kind === 'system' && { 'rocketflare.actor.unit': actor.unit }),
    ...(imageCount > 0 && { 'rocketflare.images': imageCount }),
  }
  const content = strict ? { content: false as const } : { input: options.input }
  const parent = activeSpan()
  const span: TraceHandle = parent
    ? parent.span({ name: `structured ${options.feature}`, attributes, ...content })
    : tracer.startTrace({
        name: options.feature,
        spanName: `structured ${options.feature}`,
        kind: 'span',
        tenantId,
        ...(userId && { userId }),
        tags: [unitId, 'structured'],
        metadata: { promptKey: options.promptKey },
        ...content,
      })
  if (!parent) span.setAttributes(attributes)

  const client = ledgered(
    traceChatClient(
      resolved.client,
      span,
      { provider: resolved.provider, name: options.feature },
      tracer
    ),
    result =>
      recordUsage(db, {
        tenantId,
        userId,
        feature: options.feature,
        domain: unitId,
        unitCall: true,
        provider: resolved.provider,
        model: result.model,
        usage: result.usage,
      }).then(() => undefined)
  )
  try {
    const answer = await withActiveSpan(span, () =>
      callStructuredTool(client, {
        model,
        system,
        messages,
        tool: {
          name: STRUCTURED_TOOL,
          description: 'Submit the answer in the required shape.',
          schema: options.schema as ZodType<z.infer<S>>,
        },
        maxTokens: options.maxTokens ?? resolved.maxOutputTokens,
        ...modelCall,
      })
    )
    span.end({ output: answer })
    return answer
  } catch (error) {
    span.end({ error })
    throw error
  }
}

/** `ctx.ai` for a context bound to one organisation (a route's, an event handler's). */
export function unitAi(deps: UnitAiDeps, tenantId: string): UnitAi {
  return { structured: options => structuredUnitCall(deps, tenantId, options) }
}

/** `ctx.ai` for a job: each call names its organisation. */
export function jobAi(deps: UnitAiDeps): JobAi {
  return {
    structured: ({ tenantId, ...options }) => structuredUnitCall(deps, tenantId, options),
  }
}
