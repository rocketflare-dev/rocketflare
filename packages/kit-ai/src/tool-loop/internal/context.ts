/**
 * The context every tool builder is handed (`AgentToolContext`) and what the tool list reads from a
 * unit (`ToolSourceUnit`). The inference context's: the tool loop, the egress check and every tool
 * builder name it, so it sits below the knowledge tools that use it.
 */
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import type { ToolRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { ZodType } from 'zod'
import type { Tool, ToolCardsOption } from '../agent-loop'

/** The slice of `AgentContext` the tools need — structural so tests pass `{ db, cfg, env, scope }`. */
export interface AgentToolContext {
  db: Database
  cfg: AppConfig
  /**
   * The invocation's bindings, handed through untouched to a plugin's tools (`toolCtx(ctx).env`).
   * Kit tools never read a binding from it: they use `platform`.
   */
  env: object
  /**
   * What the kit's tools run on: the hosted models (knowledge search's embedder and reranker), and
   * the store a plugin's tool context answers `storage()` with (`toolCtx`), and the document
   * converter a plugin's tool turns a fetched file into text with (`toolCtx(ctx).platform.converter`).
   * The converter is optional here so a hand-built context needs none; every context the kit
   * builds hands its whole platform, which carries it.
   */
  platform: Pick<Platform, 'ai' | 'storage'> & {
    readonly converter?: Platform['converter']
    /** The queue, for work a tool list leaves for later (an old list of an integration's tools). */
    readonly jobs?: Platform['jobs']
  }
  /**
   * What this run may READ — the tenant AND the requesting person's groups. Built at EXECUTE
   * time from `agent_runs.requestedByUserId`, not snapshotted at enqueue, so a run started before
   * someone left a group does not read on their old access. A run with no requesting user
   * ("system") gets tenant-visible documents only.
   */
  scope: AccessScope
  /**
   * The requester's CASL grant, from their current membership. A plugin gates a tool on it
   * (`ctx.can('manage', SUBJECT)`); `scope.bypass` is row visibility and answers a different
   * question. Absent, or a run with no requester: every check is `false`.
   */
  can?: (action: Actions, subject: Subjects) => boolean
  /**
   * Ceiling on one `get_document` window, in characters — the CALLER's budget, not the tool's.
   * Absent means the agent-run ceiling (`GET_DOCUMENT_MAX_CHARS`); the chat path passes far less,
   * because there a tool result shares one context window with the whole thread.
   */
  maxDocumentChars?: number
  /**
   * URLs the requester wrote (`./requester-urls.ts`): the chat person's own messages, or a run's
   * input when a person submitted it. Absent = none — a tool that fetches the web then reads only
   * URLs its own search returned.
   */
  requesterUrls?: ReadonlySet<string>
  /**
   * The reader's effective feature flags, when the caller already has them (chat: the request's
   * `auth.features`). Absent: `buildAgentTools` reads the tenant's.
   */
  features?: readonly string[]
  /**
   * The person behind the call (`ToolRequester`); absent for a run nobody started, and for a run
   * whose requester was since removed or blocked — whose `scope.domains` then opens no unit.
   */
  requester?: ToolRequester
  /**
   * The person an event-started run acts AS on integrations (the run's `actAsUserId`), with the
   * key their consent is recorded under (the agent's key). Not a requester: it grants no access.
   */
  actAs?: { readonly userId: string; readonly triggerKey: string }
  /**
   * For work nobody requested (a system run): the units turned off for the tenant, whose tools and
   * knowledge sources stay out. A requester's own `domains`, or without one a scope carrying
   * `domains`, already decide, so this is read only when neither does.
   */
  unitsOff?: ReadonlySet<string>
  /**
   * The unit whose `tools(ctx)` builder this context was handed to — stamped by `pluginTools`, so
   * `toolCtx(ctx).unitRole` is the requester's role in THAT unit. Absent for core tools.
   */
  unitId?: string
  /**
   * The app's units (`kit.units`), as the caller holds them: whose tools and knowledge sources join
   * (`buildAgentTools`), whose deployment features count, and what a plugin's tool context reads.
   */
  units: readonly ToolSourceUnit[]
  /** The app's contracts (`kit.contracts`), held beside `units`: the flag registry features resolve over. */
  contracts: KitContracts
  /**
   * Who the tools act for: the chat or MCP caller's person, a run's actor (`runActor`: its
   * requester while their grant holds, else its unit on their behalf), the inventory's admin.
   * Every context the kit builds sets it; one built only to list tools that never run (the egress
   * check's stub) carries the public actor.
   */
  actor: Actor
}

/** What the tool list reads from a unit: its builders and the platform sources it adds. */
export interface ToolSourceUnit extends CoreUnit {
  readonly tools?: (ctx: AgentToolContext) => Tool[] | Promise<Tool[]>
  /** The deprecated name of `tools`, read when `tools` is absent. */
  readonly agentTools?: (ctx: AgentToolContext) => Tool[] | Promise<Tool[]>
  readonly knowledgeSources?: (scope: AccessScope) => readonly string[] | Promise<readonly string[]>
  /** What the unit's records in the knowledge base are: joins `search_knowledge`'s prompt hint. */
  readonly knowledgeDescription?: string
  /** What a chat on a page may be about (`defineChatContext` in kit-sdk; `../../chat/internal/contexts.ts`). */
  readonly chatContexts?: readonly ChatContextDefinition[]
}

/** What a unit's `open` answers of the thing a chat is about. */
export interface ChatContextAnswer {
  /** Its name, for the panel's heading: "Acme Ltd". */
  title: string
  /**
   * What the model should know of it now: a summary and ids, with a tool to read the rest. It reaches
   * the model marked as data, cut at `CHAT_CONTEXT_TEXT_MAX_CHARS`, with every turn.
   */
  text: string
  /** The tools for this one, as it is now (a published page, an archived record), over the kind's own. */
  tools?: ChatContextTools
}

/** The tools a chat about something offers: `all` the person has in ordinary chat, or those named. */
export type ChatContextTools = 'all' | readonly string[]

/** One kind of thing a chat may be about, as the kit runs it: `defineChatContext`'s, types erased. */
export interface ChatContextDefinition {
  readonly kind: string
  readonly ref: ZodType
  readonly hint?: ZodType
  readonly open: (ctx: AgentToolContext, ref: unknown, hint: unknown) => Promise<ChatContextAnswer>
  readonly guard?: { readonly action: Actions; readonly subject: Subjects }
  readonly feature?: string
  readonly tools?: ChatContextTools
  readonly readOnly?: boolean
  readonly instructions?: string
  readonly maxTurns?: number
  readonly toolCards?: Exclude<ToolCardsOption, undefined>
}
