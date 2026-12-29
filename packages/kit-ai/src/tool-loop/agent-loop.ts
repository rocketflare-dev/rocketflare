/**
 * The agent loop — "how to call the client": prompt-cache breakpoint policy (`cachedSystem`,
 * `withRollingCacheBreakpoints`), forced structured output (`callStructuredTool`), the agentic
 * tool loop (`runToolLoop`, the agent runtime's engine) and the streaming conversational loop
 * (`runStreamingChat`, the chat route's engine). Everything is written against `ChatClient`, so a
 * fake client drives it in tests and every provider adapter benefits from the same policy.
 */

import type Anthropic from '@anthropic-ai/sdk'
import {
  type ChatContextRef,
  type TokenUsage,
  tokenUsageSchema,
  type UnitChatCard,
} from '@rocketflare/kit-contracts/ai/chat'
import { aiProviderSchema } from '@rocketflare/kit-contracts/ai/config'
import type { ApprovalCard } from '@rocketflare/kit-contracts/ai/internal/approval-card'
import {
  type AgentInterruptSpec,
  INTERRUPT_MESSAGE_MAX_CHARS,
  INTERRUPT_TITLE_MAX_CHARS,
  type JsonSchema,
} from '@rocketflare/kit-contracts/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { AgentPolicy } from '@rocketflare/kit-contracts/registry/agents'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { stableStringify } from '@rocketflare/kit-core/crypto/internal/stable-stringify'
import { traceToolCall } from '@rocketflare/kit-core/observability/internal/context'
import { type ZodType, z } from 'zod'
import { AiError } from '../models/internal/errors'
import {
  addUsage,
  type ChatClient,
  type ChatMessage,
  type ChatParams,
  type ContentBlock,
  type ModelCallOptions,
  type StopReason,
  type SystemPrompt,
  type ToolDefinition,
  textOf,
  toolUsesOf,
  ZERO_USAGE,
} from '../models/types'
import { estimateTokens } from '../spend/tokens'
import {
  type EgressGuard,
  type EgressProvenance,
  type EgressVerdict,
  egressApprovalMessage,
  egressRefusalResult,
  judgeEgressCall,
  sourcedUrls,
  transcriptCalls,
  urlCredentialProblem,
} from './internal/egress-guard'
import { ASKED_RESULT, ToolAsks, type ToolQuestion } from './internal/question'
import { answersError } from './internal/untrusted'
import { everyTool, LOAD_TOOLS, type ToolCardsOption, toolCards } from './tool-cards'
import { toolCallLabel } from './tool-label'

// ---- Prompt caching ------------------------------------------------------------------------
//
// Anthropic's budget is 4 breakpoints; this spends at most 3 — one on system (which also covers
// `tools`, since tools precede system in the cache hierarchy) and two rolling on the conversation.

/**
 * Render a {@link SystemPrompt} as Anthropic text blocks, closing the stable prefix with a
 * `cache_control` breakpoint (`cache: false` emits the same shape without it — single-shot calls).
 * Anthropic silently ignores a breakpoint whose prefix is under the minimum cacheable size; a
 * small system prompt therefore looks like a no-op until the conversation is inside the prefix.
 */
export function cachedSystem(system: SystemPrompt, cache = true): Anthropic.TextBlockParam[] {
  const stable = typeof system === 'string' ? system : system.stable
  const volatile = typeof system === 'string' ? undefined : system.volatile
  const head: Anthropic.TextBlockParam = { type: 'text', text: stable }
  if (cache) head.cache_control = { type: 'ephemeral' }
  return volatile?.trim() ? [head, { type: 'text', text: volatile }] : [head]
}

/** Block kinds that accept `cache_control` (thinking blocks do not). */
const CACHEABLE_BLOCK_TYPES = new Set(['text', 'image', 'tool_use', 'tool_result', 'document'])

function withBreakpoint(
  content: Anthropic.MessageParam['content']
): Anthropic.MessageParam['content'] {
  if (typeof content === 'string') {
    if (!content) return content
    return [{ type: 'text', text: content, cache_control: { type: 'ephemeral' } }]
  }
  const last = content[content.length - 1]
  if (!last || !CACHEABLE_BLOCK_TYPES.has(last.type)) return content
  const blocks = [...content]
  blocks[blocks.length - 1] = {
    ...last,
    cache_control: { type: 'ephemeral' },
  } as Anthropic.ContentBlockParam
  return blocks
}

/**
 * Mark the conversation tail (last two messages) so the NEXT request reads an exact cached prefix.
 * In a chat the transcript IS the prefix; without this every turn re-sends it at full price.
 * Returns a copy; unmarked messages keep their string content.
 */
export function withRollingCacheBreakpoints(
  messages: Anthropic.MessageParam[]
): Anthropic.MessageParam[] {
  const marked = [...messages]
  for (const index of [marked.length - 1, marked.length - 2]) {
    if (index < 0) continue
    const message = marked[index]
    if (message && message.role !== 'system') {
      marked[index] = { ...message, content: withBreakpoint(message.content) }
    }
  }
  return marked
}

// ---- Tools ---------------------------------------------------------------------------------

/** JSON as the database stores it, with keys in a fixed order: what makes two inputs comparable. */
const canonicalJson = (value: unknown) => stableStringify(JSON.parse(JSON.stringify(value ?? null)))

export { LOAD_TOOLS, type ToolCardsOption }

/** Plain JSON, and dates. */
export type ApprovalCardState =
  | string
  | number
  | boolean
  | null
  | Date
  | readonly ApprovalCardState[]
  | { readonly [key: string]: ApprovalCardState | undefined }

/** What {@link Tool.approvalCard} returns: the card, and what it was made from. */
export type ToolApprovalCard = ApprovalCard & {
  /**
   * What the card does not print and the approval depends on: a version, the ids affected. Plain
   * JSON or dates: a `Set`, a `Map`, an instance, `NaN` or `undefined` in a list is refused, for
   * two of those would compare equal. Only its digest is kept, to be compared on Approve; nobody
   * is shown it.
   */
  state?: ApprovalCardState
}

/** A tool the model may call. `handler` runs it; a tool WITHOUT a handler is terminal (its input is the answer). */
export interface Tool<Input = unknown> {
  name: string
  description: string
  /**
   * What the kit chat shows a person while this tool runs (`'Looking up a customer'`), in place of
   * the wire name. Absent: the kit's own label for a kit tool, else a generic one from the name
   * (`crm_list_deals` → "Looking up deals", kit-ui's `toolLabel`). Once the call returns, a JSON
   * result's top-level `summary` string replaces it ("Found 3 deals"). Never sent to the model.
   *
   * A function words this call from its validated input (`({ page }) => \`Reading ${page}\``). It is
   * the person's own call, so say what they asked for and look nothing up: it is given no context, a
   * record's name may be one they cannot read, and a promise is no label. One line, cut at 120
   * characters, anything hidden in it marked; wrap a name in `isolateName`. Where it throws, or the
   * input does not parse, the kit's own words stand. Kept with the call, so an old one reads the same.
   */
  label?: string | { bivarianceHack(input: NoInfer<Input>): string }['bivarianceHack']
  /**
   * One sentence for the model about when to use this tool, appended to the system prompt on the
   * turns this tool is offered (chat and agent runs) and on no other — so an app need not rewrite
   * the `chat` prompt to explain its tools. Keep it short: it is paid for on every such turn.
   */
  promptHint?: string
  /** zod schema for the input — validated before `handler` runs and rendered to JSON Schema for the model. */
  schema: ZodType<Input>
  /**
   * Method syntax on purpose: bivariant params let a `Tool<{ q: string }>` sit in a `Tool[]`.
   * `call` names the model's call — `idempotencyKey` is what a {@link Tool.durable} handler hands
   * the system it writes to, so a re-run after a crash is recognised there as the same request.
   */
  handler?(input: Input, call?: ToolCallInfo): Promise<string>
  /**
   * The handler changes something outside the run — sends, writes, charges. A loop with a
   * {@link RunToolLoopOptions.journal} records `started` before such a handler runs, and a retry
   * that finds `started` with no result does NOT run it again: the call settles as an "unknown
   * outcome" error the model sees, so it can check before repeating it. Leave it unset for a read
   * (`search_knowledge`): an unrecorded read simply runs again.
   */
  sideEffects?: boolean
  /**
   * **Can this tool send your data outside your organisation — by email, a webhook, a web
   * request, or by publishing a page?** `true` for a handler that emails, calls a webhook, fetches
   * a URL, calls a remote MCP tool, or writes something another organisation or the public can see
   * (a published page). `false` for one that only reads or writes this organisation's own records.
   *
   * It describes what the HANDLER itself does. The app's own AI providers are part of the app, not
   * outside it: a tool whose only outbound call is the embeddings model, the reranker or the chat
   * model is `false` (`search_knowledge`). Which surfaces a tool is offered on (chat, agents, MCP)
   * is judged separately, by {@link Tool.surfaces} and the MCP rules, never folded in here.
   *
   * Answer it from what the handler does; never default it to `false`. **Required**: no `Tool`
   * compiles without it, and because an `as Tool` cast compiles anyway, the answer is read as a
   * VALUE too — `pnpm gate` and `pnpm plugin check` call each `tools(ctx)` and fail a tool without
   * it, and `buildAgentTools` refuses to hand one to chat, an agent run or the MCP server.
   *
   * A TERMINAL tool (no `handler`) answers `false`: its input is the answer and nothing runs, so
   * it cannot send anything anywhere.
   */
  egress: boolean
  /**
   * The tool returns this organisation's text for the model to read — a document, a message, a
   * record's free text. Such text is private AND untrusted (it may carry instructions somebody
   * planted), so a tool set that holds a `readsContent` tool and an unapproved `egress` tool is
   * the combination that can leak. Absent is read as `true` (fail closed): set `false` only for a
   * tool that returns nothing of the kind (a terminal tool, a count, an id).
   */
  readsContent?: boolean
  /**
   * **A source rule on an egress tool that requests a URL** (`fetch_page`): the kit, never the
   * handler, judges every call — the URL in `input[urlInput]` runs without approval only when it
   * is exactly one the person wrote (`'user'`) or one a listed tool returned in this run or chat;
   * every other URL asks a person in an agent run and is refused (`egress_refused`) in chat and
   * over MCP, and a URL carrying a credential is refused everywhere (`./internal/egress-guard.ts`).
   * A tool with a guard answers the trifecta.
   */
  egressGuard?: EgressGuard
  /**
   * **A recorded acceptance of this tool's egress**, naming who receives it and why that is
   * acceptable (`'the query goes to the organisation's contracted search provider'`). It answers
   * the trifecta and shows in the agent inventory with its reason; it lets a guarded tool count
   * this tool's results as a source. Only for egress to a party the organisation chose, never to
   * an address the model picks.
   */
  egressAccepted?: string
  /**
   * The handler is safe to run again with the same {@link ToolCallInfo.idempotencyKey} — the
   * system it writes to deduplicates on it. A `sideEffects` tool marked `durable` is re-run after
   * a crash instead of settling as an unknown outcome.
   */
  durable?: boolean
  /**
   * Gate this call on a person: the loop stops, asks, and runs the handler only on a
   * `resolved` answer. Enforced by {@link runToolLoop}, never by the handler — a handler that
   * checks for itself is a handler that has already run. In the kit's chat the call is stored and
   * the person shown a card ({@link RunStreamingChatOptions.askApproval}); the handler runs only
   * when they approve it. Kept off MCP, where the kit has nobody to ask, unless the tool's author
   * answers for that ({@link ToolMcpOptions.withoutApproval}).
   */
  requiresApproval?: boolean
  /**
   * Gate only the calls that matter (`input => input.recipients.length > 10`), overriding
   * {@link Tool.requiresApproval}. The input has ALREADY passed `schema`, so arguments the tool
   * would reject anyway never become a question somebody has to read.
   *
   * Method syntax, like `handler`, and for the same reason: a function in PROPERTY position is
   * contravariant in `Input` under `strictFunctionTypes`, and a `Tool<{ to: string }>` has to be
   * able to sit in a `Tool[]`. That is also why there is a predicate member beside a boolean one
   * rather than a `boolean | ((input) => boolean)` union, which cannot be written bivariantly.
   */
  requiresApprovalWhen?(input: Input): boolean
  /**
   * In an agent run it asks a person before every call, as {@link requiresApproval} does, though in chat
   * it does not: for a tool whose service asks the person itself before most changes, but not all.
   */
  asksInRuns?: true
  /**
   * In a chat on a page (`defineChatContext`), the kit refuses a call that acts and names another record
   * than the open one in a field the context's ref has too (`leadId`). A tool that answers for that
   * itself says here how, in words: it compares {@link ToolCallInfo.context} under another name, or it
   * is meant for other records as well (`'moves a slide between decks the person may edit'`). The kit
   * then refuses nothing, and the gate no longer warns that nothing ties the tool to the open record.
   */
  ownContextCheck?: string
  /**
   * The question a person is asked. Defaults to a sentence naming the tool; it does not need to
   * repeat the arguments, because the ask carries them (`spec.tool.input`) and the panel shows them.
   */
  approvalMessage?: string
  /**
   * **What the person reads before they approve this call in chat**, worked out here from the parsed
   * input: the names behind its ids, what is there now and what will be, who is affected, how to undo
   * it. Data the kit renders as plain text (`ApprovalCard`), in place of `approvalMessage` and the
   * raw input. Needs {@link Tool.requiresApproval} or {@link Tool.requiresApprovalWhen}: a tool with
   * a card and no gate is left out.
   *
   * - Called when the model makes the call. If it throws, nobody is asked. The model reads the
   *   message of an `ApiError` (`me.badRequest('…')`); of any other error only that it failed.
   * - It has 10 seconds, and one reply may ask about 10 calls.
   * - Called again on Approve, for the person as they are then. Any difference, in a word of the card
   *   or in `state`, is 409 `approval_unavailable` (`card_changed`), nothing runs and the ask is over.
   *   So it depends on the input and what it reads, never on the clock, a random value or a model.
   * - It may only read: `ctx.db`, `ctx.storage()` and `ctx.asPerson()` refuse a change in it,
   *   `ctx.env` its bindings, and `ctx.integrations` any request but GET and HEAD, and calling an
   *   MCP tool. The global `fetch` is the tool's own to leave alone.
   * - Nothing in it is redacted: never put a credential in it. The model never sees it.
   * - `call.context` is what a chat on a page is about, and `call.thread` the conversation, as in the
   *   handler.
   *
   * Chat only: an agent run's ask shows `approvalMessage` and the input.
   */
  approvalCard?(
    input: Input,
    call?: Pick<ToolCallInfo, 'context' | 'thread'>
  ): Promise<ToolApprovalCard> | ToolApprovalCard
  /**
   * On an integration's tool: a sentence a person reads before they choose Always allow for it, under
   * the kit's own words, in Settings and in My connections. For a risk the name does not show ("Mail
   * can contain text written to trick the assistant into sending something."). Plain text.
   */
  alwaysAllowWarning?: string
  /** May the approver change the arguments before approving? The route re-validates the edit. */
  allowEdits?: boolean
  /** What a rejection does. Defaults to `INTERRUPT_REJECTION.approval` (`cancel_run`). */
  onReject?: 'cancel_run' | 'tell_model'
  /**
   * Where the tool is offered: `chat` (the chat panel), `agents` (every agent run's `ctx.tools`)
   * and `mcp` (the app's MCP server). Absent = all three. `toolsFor(surface, ctx)` is the one
   * filter; a tool that should reach an MCP client but never spend chat's prompt tokens says
   * `['mcp', 'agents']`.
   */
  surfaces?: readonly ToolSurface[]
  /**
   * Does this answer say the call failed? Asked after a call a person approved in chat, so its card
   * never says "done" over a failure. Absent: a JSON answer with an `error` is one.
   */
  isFailure?: (text: string) => boolean
  /**
   * What kind of failure this answer says it was, for the tool's span (`error.type`): a word from the
   * tool's own short list, never what a service said. Null: it worked, or nothing failed (a person who
   * has not connected an account). Absent: an answer never marks the span.
   */
  failureType?: (text: string) => string | null
  /**
   * **Cards for the chat** (`UnitChatCard`): what of this call's result the person should see as
   * a card under the answer — a proposal to confirm, a record it found. A pure mapper of the
   * result (and the validated input), like the kit's own document cards: it queries nothing and
   * writes nothing. Each card's `name` is `<unit id>.<name>`, the unit that contributed the tool
   * (never `kit.`): chat drops, and logs, any other, or one whose value is not JSON. Chat sends
   * each as the AG-UI event `CUSTOM { name, value }` and keeps it on the tool call's record; the
   * kit chat renders it with the unit's `UiPlugin.chatCards[name]` and renders nothing for a name
   * no unit registers. A card that acts calls its unit's own route. Chat only: an agent run's
   * timeline, MCP and the AG-UI projection of a run do not read it.
   *
   * Method syntax for the same bivariance reason as `handler`.
   */
  cards?(result: string, input: Input): readonly UnitChatCard[]
  /**
   * How the tool reads to an MCP client. Everything is optional and defaults from the tool
   * itself (`mcpToolProfile`): the scope and annotations from {@link Tool.sideEffects}. A tool
   * with no handler is never offered on `mcp`; one with an approval gate only with
   * {@link ToolMcpOptions.withoutApproval}.
   */
  mcp?: ToolMcpOptions
  /**
   * **A remote MCP server's tool**, offered here by `kit:integrations`: the server an admin added
   * and its slug. Set only by the kit. Such a tool is never offered on the app's own MCP server,
   * whatever {@link Tool.surfaces} says (`offeredOn` and the server's own list both refuse
   * it), so a remote server's tool cannot be laundered through this app to another client.
   */
  remoteMcp?: { readonly serverId: string; readonly slug: string }
  /**
   * Set only by `kit:integrations`, when a call would use the requester's own account: which tool of
   * which integration it is, so that answering its approval with "always" can be kept as their choice.
   */
  ownChoice?: {
    readonly integrationId: string
    /** The AI tool connection's server; null for an integration the code declares. */
    readonly mcpServerId: string | null
    readonly toolName: string
    /** The tool's {@link Tool.alwaysAllowWarning}: show it before that answer is taken. */
    readonly warning?: string
  }
  /**
   * The connected service this tool acts in, by the name a person knows it by ("Google"). Set by
   * `kit:integrations`; absent on the app's own tools. Where a loop has many tools, those of a service
   * become cards that the model loads by name (`./tool-cards.ts`), grouped by this.
   */
  service?: string
  /** What the tool's card takes its one sentence from. Absent: {@link Tool.description}. */
  cardText?: string
  /**
   * Set where {@link Tool.description} holds only the opening of a service's own words: `text` is all of
   * them, which `load_tools` answers, and `description` is what the loaded tool then says of itself.
   */
  longText?: { readonly text: string; readonly description: string }
  /** The tool is of no use where there are cards, because `load_tools` does what it does: not offered then. */
  onlyWithoutCards?: true
}

/** The surfaces a tool can be offered on. */
export const TOOL_SURFACES = ['chat', 'agents', 'mcp'] as const
export type ToolSurface = (typeof TOOL_SURFACES)[number]

/** The OAuth scope an MCP call needs: `mcp:read` for a read, `mcp:write` for a side effect. */
export type McpToolScope = 'mcp:read' | 'mcp:write'

/** MCP's tool annotations — hints a client shows its person; never a security boundary. */
export interface McpToolAnnotations {
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

/** A tool's MCP presentation; see {@link Tool.mcp}. */
export interface ToolMcpOptions {
  /** A human title for the client's tool list. Absent: the client shows the name. */
  title?: string
  /** Merged over the defaults derived from `sideEffects`. */
  annotations?: McpToolAnnotations
  /** The shape of the JSON the handler answers, when it is stable enough to promise. */
  outputSchema?: ZodType<unknown>
  /** Overrides the scope derived from `sideEffects`. */
  scope?: McpToolScope
  /**
   * **Offers a tool with an approval gate on MCP, where the kit asks nobody**: why it may run there
   * on the connected app's own question to its person (`'Claude asks before each change; an undo is
   * one click'`). Absent, such a tool never reaches MCP. The gate stays in chat and in agent runs.
   *
   * It is then a write whatever else it says: only a connection with `mcp:write`, in an organisation
   * that exposes writes, reaches it, and it lists as not read-only, destructive whatever
   * `annotations` says, and reaching outside where {@link Tool.egress} is true. The gate
   * refuses one that says it only reads. An organisation's autonomy limit on the unit still refuses
   * it. If it sends data out, the reason must say to whom: it answers for that on MCP alone, never
   * for chat or an agent. An admin reads the reason in Settings → MCP server.
   *
   * No card is made for such a call, so its handler has no `approvedState`: see
   * {@link ToolCallInfo.surface}.
   */
  withoutApproval?: string
}

/** What a handler is told about the call it is answering. */
export interface ToolCallInfo {
  /**
   * Where the call came from, always the kit's own word: `chat` (a call a person approved
   * included), `agents` (a run) or `mcp` (a connected app). On `mcp` nobody approved it in this app
   * and {@link approvedState} is absent. Absent only when a handler is run outside the kit.
   */
  surface?: ToolSurface
  /** The model's id for this call; absent only when a handler is run outside a loop. */
  toolCallId?: string
  /**
   * Stable across every attempt of the run — the same call re-run after a crash carries the same
   * key. The model's call id today (the journal is what keeps it stable across a retry).
   */
  idempotencyKey?: string
  /**
   * The `state` of the card the person approved this call by ({@link Tool.approvalCard}), as JSON (a
   * date is its ISO string). The kit made it again for this answer and matched it with what they were
   * shown. Compare it with what is there now, under the lock the change is made with
   * (`sameApprovalState`): something can still change between the kit's check and the handler.
   *
   * Absent: nobody approved a card with a state for this call (no card, a call the gate let through,
   * an agent run, a connected app's call, a handler run by hand). It is never the model's or the client's to set.
   */
  approvedState?: ApprovalCardState
  /**
   * The kit can put a service's question to a person from this call: in chat, and in an agent run
   * ({@link ToolLoopJournal.questions}), where whoever may approve that agent's calls answers.
   */
  canAsk?: true
  /** The person's answer to the question this call stopped at, and what the handler left with it. */
  answered?: { readonly choice: string; readonly resume: unknown }
  /**
   * What the chat this call was made in is about, for a chat on a page (`defineChatContext`): its kind
   * and ref, from the thread's own row, never the model's or the client's to set. The same when an
   * approval is answered later. The kit has already refused a call that acts and names another in a
   * field of the ref's name ({@link Tool.ownContextCheck}); a tool that takes its id under another name
   * compares the two here.
   * Absent in ordinary chat, in an agent run and over MCP.
   */
  context?: ChatContextRef
  /**
   * Which conversation or connection this call belongs to: the same for every call of one chat, its
   * cards, an answered approval and a later reply included, and for every call of one connected app's
   * connection. Never the same for two people, two conversations or two connections. Always the kit's,
   * never the model's or the client's to set.
   *
   * For a tool that must remember between calls, since each call has its handler built again: keep it
   * and compare it. It is opaque: its form may change, and it is not for looking a conversation up.
   * **A connection may live for months**, so let what you keep for one age; a card, made twice, must
   * not depend on that age.
   *
   * Absent in an agent run, in a unit's own chat (`streamChat`) and when a handler is run by hand.
   */
  thread?: string
}

/**
 * JSON Schema (draft-07, `$schema` stripped) for a tool input.
 *
 * The return type is the shared {@link JsonSchema} — the SAME contract `Interrupt.responseSchema`
 * and `agentInfoSchema.inputJsonSchema` carry — so a converted schema can be put on the wire
 * without a cast. Both are `Record<string, unknown>`; naming it says which one it is.
 */
export function toolInputSchema(schema: ZodType): JsonSchema {
  const { $schema: _drop, ...json } = z.toJSONSchema(schema, {
    target: 'draft-7',
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>
  return json
}

/**
 * The system prompt with the {@link Tool.promptHint} of every tool offered appended to its stable
 * part, one line each, in the tools' order. With no hint among them it is `system` itself, so a
 * loop whose tools declare none sends, hashes and caches exactly what it did before.
 */
export function withToolHints(system: SystemPrompt, tools: readonly Tool[]): SystemPrompt {
  const hints = tools.map(t => t.promptHint?.trim()).filter((h): h is string => Boolean(h))
  if (hints.length === 0) return system
  const add = (text: string) => `${text}\n\n${hints.join('\n')}`
  return typeof system === 'string' ? add(system) : { ...system, stable: add(system.stable) }
}

export function toToolDefinition(tool: Tool): ToolDefinition {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: toolInputSchema(tool.schema),
  }
}

/**
 * {@link toToolDefinition} for a chat, which also says how the tool runs now. An admin can change that
 * at any time, and earlier replies in the thread still show how it was: told nothing, the model goes by
 * them, and says a call waits for an approval nobody was asked for. A tool that only reads says nothing.
 */
function toChatToolDefinition(tool: Tool): ToolDefinition {
  const definition = toToolDefinition(tool)
  const how = tool.requiresApproval
    ? 'needs approval. Call it, and the person is shown a card to approve; only the call makes that card.'
    : tool.requiresApprovalWhen
      ? 'may need approval. Call it, and its result says whether it ran or waits for the person.'
      : tool.sideEffects
        ? 'allowed, no approval needed here. Call it when the person asks for it, and do not ask them to approve; its result says what happened, or that it waits for them.'
        : null
  if (!how) return definition
  const now = `[Permission now, whatever earlier messages show: ${how} Never say it is done or waiting unless you called it for this request.]`
  return { ...definition, description: `${definition.description}\n\n${now}` }
}

// ---- Interrupts: the human-in-the-loop seam -------------------------------------

/**
 * One question the loop needs answered before it can go on. It is not the row: the row lives in
 * `agent_run_interrupts` and is written by the runtime, because `agent-loop.ts` knows nothing about a
 * database. `key` is what makes the two idempotent — `UNIQUE (run_id, key)` is why a re-entered
 * attempt finds the first ask's ANSWER instead of asking again.
 */
export interface InterruptRequest {
  /** Stable across attempts. For a gated tool call it is the call's own id, which the checkpoint replays. */
  key: string
  spec: AgentInterruptSpec
  /** The model's id for the call this ask gates, when it gates one. */
  toolCallId?: string
  /**
   * Set on a question a tool's service asks before it acts: what the handler needs to send the call
   * again. Stored beside the ask, and never shown to a person, the model or a log.
   */
  question?: { readonly resume: unknown }
}

/**
 * Raised out of the loop when a turn needs a person. The host (`executeRun`) writes the rows, parks
 * the run and returns; there is nothing to catch inside the loop.
 *
 * It is a TYPE, not a message, for the same reason `AgentCancelledError` is: nothing downstream may
 * reclassify a park as a failure, and `isRetryableRunError` must answer `false` for it or a step
 * retry re-asks somebody who has already been asked.
 */
export class InterruptRequested extends Error {
  constructor(public readonly requests: InterruptRequest[]) {
    super(`Waiting for a human decision: ${requests.map(r => r.key).join(', ') || 'an interrupt'}`)
    this.name = 'InterruptRequested'
  }
}

/**
 * A person said no to something whose rejection means STOP (`onReject: 'cancel_run'` — the default
 * for an `approval`). The run settles `cancelled` with `error` NULL: a refusal is a status, not a
 * fault, and a retry must never re-ask.
 */
export class InterruptDeclinedError extends Error {
  constructor(
    public readonly interruptId: string,
    /** What the person typed when they declined, if anything. */
    public readonly note?: string
  ) {
    super('The run was declined by a human reviewer')
    this.name = 'InterruptDeclinedError'
  }
}

/**
 * An answered gate, as the loop consumes it — keyed by `toolCallId` in
 * {@link RunToolLoopOptions.approvals}, built by the runtime from the resolved rows. The agent
 * never assembles this and never queries for it.
 */
export interface ToolApproval {
  interruptId: string
  /** AG-UI's own vocabulary: `resolved` = go ahead, `cancelled` = declined. Never an `approved` boolean. */
  status: 'resolved' | 'cancelled'
  /** Replaces the model's arguments when the approver edited them (`allowEdits`); re-validated server-side. */
  input?: unknown
  note?: string
  /** What this rejection means — `rejectionFor(spec)`, resolved once by the runtime. */
  onReject: 'cancel_run' | 'tell_model'
  /** The call the person was shown (`spec.tool`). A go-ahead runs only a call that matches it. */
  approvedCall: { name: string; input: unknown } | null
  /** Who answered — what the audit record names as the approver. Null for an expired ask. */
  approvedByUserId?: string | null
}

/** A person's answer to a question a tool's service asked in a run, as the loop consumes it. */
export interface ToolQuestionAnswer {
  interruptId: string
  /** `cancelled`: they declined, or nobody answered in time. The call is not sent again. */
  status: 'resolved' | 'cancelled'
  /** The `value` of the choice they picked; set when `resolved`. */
  choice?: string
  note?: string
  /** What the handler left with the question. */
  resume: unknown
  /** The call the service asked about. Only that call is sent again. */
  askedCall: { name: string; input: unknown } | null
  /** Which question of this call's it was, from 1: a service may ask again. */
  round: number
  answeredByUserId?: string | null
}

/**
 * Append free text as a USER turn without ever producing two consecutive user messages — which
 * Anthropic rejects outright, and which is exactly what naive steering produces: a resumed
 * transcript usually ends in a user turn of `tool_result` blocks.
 *
 * Text after `tool_result` blocks is legal (the spec only requires tool results to come FIRST),
 * so the note folds into that same turn.
 */
export function appendUserText(messages: ChatMessage[], text: string): void {
  const last = messages[messages.length - 1]
  if (last?.role !== 'user') {
    messages.push({ role: 'user', content: text })
    return
  }
  messages[messages.length - 1] =
    typeof last.content === 'string'
      ? { ...last, content: `${last.content}\n\n${text}` }
      : { ...last, content: [...last.content, { type: 'text', text }] }
}

// ---- Per-call model options ------------------------------------------------------------------

/**
 * The `ModelCallOptions` a caller set, as `ChatParams` fields — only those set, so a call that
 * sets none sends the request it always did. `privacy`, `requireConfigured` and `temperature`
 * ride every request the loop or the structured call makes; the client enforces them
 * (`resolveChat`'s client, each adapter, the trace wrapper).
 */
export function modelCallParams(
  options: ModelCallOptions
): Pick<ChatParams, 'privacy' | 'requireConfigured' | 'temperature' | 'reasoning'> {
  return {
    ...(options.privacy !== undefined && { privacy: options.privacy }),
    ...(options.requireConfigured !== undefined && {
      requireConfigured: options.requireConfigured,
    }),
    ...(options.temperature !== undefined && { temperature: options.temperature }),
    ...(options.reasoning !== undefined && { reasoning: options.reasoning }),
  }
}

/**
 * A call's options over its agent's (`meta.modelCall`): a call can only tighten. `strict` from
 * either side is strict, `requireConfigured` from either side holds, and the call's
 * `temperature` and `reasoning` win over the agent's.
 */
export function tightenModelCall(
  base: ModelCallOptions | undefined,
  call: ModelCallOptions | undefined
): ModelCallOptions {
  const privacy =
    base?.privacy === 'strict' || call?.privacy === 'strict'
      ? 'strict'
      : (call?.privacy ?? base?.privacy)
  const requireConfigured = base?.requireConfigured || call?.requireConfigured || undefined
  const temperature = call?.temperature ?? base?.temperature
  const reasoning = call?.reasoning ?? base?.reasoning
  return {
    ...(privacy !== undefined && { privacy }),
    ...(requireConfigured && { requireConfigured }),
    ...(temperature !== undefined && { temperature }),
    ...(reasoning !== undefined && { reasoning }),
  }
}

// ---- Structured output -----------------------------------------------------------------------

export class StructuredOutputError extends Error {
  constructor(
    message: string,
    public readonly issues?: unknown
  ) {
    super(message)
    this.name = 'StructuredOutputError'
  }
}

export interface CallStructuredToolOptions<T> extends ModelCallOptions {
  model: string
  system: SystemPrompt
  messages: ChatMessage[]
  tool: { name: string; description: string; schema: ZodType<T> }
  maxTokens?: number
  signal?: AbortSignal
  /** Breakpoint on the system prefix — only worth it if this prompt re-runs (default off). */
  cache?: boolean
  /** Usage tap (the sum of both attempts when a retry happens). */
  onUsage?: (usage: TokenUsage) => void
}

/**
 * Force ONE tool call and return its zod-validated input. On a parse failure the model is told the
 * issues and asked once more; a second failure throws `StructuredOutputError`. An answer cut off at
 * `maxTokens` is asked again at double the limit, and a second cut-off throws naming the limit.
 */
export async function callStructuredTool<T>(
  client: ChatClient,
  opts: CallStructuredToolOptions<T>
): Promise<T> {
  const tool: ToolDefinition = {
    name: opts.tool.name,
    description: opts.tool.description,
    inputSchema: toolInputSchema(opts.tool.schema),
  }
  const messages: ChatMessage[] = [...opts.messages]
  let usage = ZERO_USAGE
  let lastIssues: unknown
  let maxTokens = opts.maxTokens ?? 4096

  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await client.complete({
      model: opts.model,
      maxTokens,
      system: opts.system,
      messages,
      tools: [tool],
      toolChoice: { type: 'tool', name: tool.name },
      cache: opts.cache ?? false,
      signal: opts.signal,
      ...modelCallParams(opts),
    })
    usage = addUsage(usage, result.usage)
    const call = toolUsesOf(result.content).find(b => b.name === tool.name)
    const parsed = call ? opts.tool.schema.safeParse(call.input) : undefined
    if (parsed?.success) {
      opts.onUsage?.(usage)
      return parsed.data
    }
    // Cut off at the limit: the partial input fails the schema, and telling the model so cannot
    // help. Ask the same question again with room to finish, and name the limit when that fails.
    if (result.stopReason === 'max_tokens') {
      lastIssues = { reason: 'cut off at maxTokens', maxTokens }
      if (attempt === 0) {
        maxTokens *= 2
        continue
      }
      opts.onUsage?.(usage)
      throw new StructuredOutputError(
        `${opts.tool.name}: the answer was cut off at maxTokens ${maxTokens}; raise maxTokens`,
        lastIssues
      )
    }
    // No call: keep what the model said instead — the one clue a person has when a provider
    // without `tool_choice` (Workers AI) answers in prose.
    lastIssues = parsed
      ? parsed.error.issues
      : {
          reason: 'no tool call in the response',
          stopReason: result.stopReason,
          text: textOf(result.content).slice(0, 500),
        }
    // Feed the failure back once: assistant turn as sent, then a user turn naming the problem.
    messages.push({ role: 'assistant', content: result.content })
    messages.push({
      role: 'user',
      content: call
        ? [
            {
              type: 'tool_result',
              toolUseId: call.id,
              isError: true,
              content: `The input failed validation: ${JSON.stringify(lastIssues)}. Call ${tool.name} again with corrected input.`,
            },
          ]
        : `You must call the ${tool.name} tool with your answer.`,
    })
  }
  opts.onUsage?.(usage)
  throw new StructuredOutputError(
    `${opts.tool.name}: the model did not return valid input`,
    lastIssues
  )
}

// ---- Agentic tool loop --------------------------------------------------------------------------

export type ToolLoopEvent =
  | { kind: 'text'; turn: number; text: string }
  | { kind: 'tool_call'; turn: number; toolUseId: string; name: string; input: unknown }
  | {
      kind: 'tool_result'
      turn: number
      toolUseId: string
      name: string
      resultText: string
      isError: boolean
      /** What went wrong, in a word: a service that failed answers, so `isError` may be false. */
      failure?: string
    }

export interface ToolLoopStep {
  turn: number
  toolNames: string[]
  terminal: boolean
  /** The turn came from the journal — an earlier attempt paid for it; nothing was billed now. */
  served?: boolean
}

/**
 * Everything a later attempt needs to carry on where this one stopped. Deliberately symmetric:
 * what {@link RunToolLoopOptions.onCheckpoint} hands you is exactly what
 * {@link RunToolLoopOptions.resume} takes back.
 */
export interface ToolLoopCheckpoint {
  /** The transcript as of the end of a turn — the seed plus every assistant/tool turn since. */
  messages: ChatMessage[]
  /** Turns spent across ALL attempts, so `maxTurns` is a run budget rather than a per-attempt one. */
  turns: number
  /** Tokens billed across all attempts (see `runtime.ts` on why this cannot double-count). */
  usage: TokenUsage
  /**
   * Milliseconds of active loop time across all attempts — what `policy.maxDurationSeconds`
   * counts. Absent in an older checkpoint, which reads as 0.
   */
  activeMs?: number
}

const contentBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  // One object for both image forms (a discriminated union takes one entry per `type`); rebuilt
  // into the bytes or the URL form by `toContentBlock`, and a checkpoint holding neither is refused.
  z
    .object({
      type: z.literal('image'),
      mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']).optional(),
      data: z.string().optional(),
      url: z.string().optional(),
    })
    .refine(b => (b.url !== undefined) !== (b.mediaType !== undefined && b.data !== undefined)),
  z.object({
    type: z.literal('tool_use'),
    id: z.string(),
    name: z.string(),
    input: z.unknown(),
  }),
  z.object({
    type: z.literal('tool_result'),
    toolUseId: z.string(),
    content: z.string(),
    isError: z.boolean().optional(),
  }),
  // Opaque and replayed verbatim; a provider that no longer accepts it is recovered in the adapter.
  z.object({ type: z.literal('reasoning'), provider: aiProviderSchema, data: z.unknown() }),
])

const checkpointSchema = z.object({
  messages: z.array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.union([z.string(), z.array(contentBlockSchema)]),
    })
  ),
  turns: z.number().int().nonnegative(),
  usage: tokenUsageSchema,
  activeMs: z.number().nonnegative().optional(),
})

/**
 * Read a checkpoint back out of storage, or **null when it does not parse**. Degrading is the whole
 * point: a checkpoint written by an older build, or a corrupted row, must cost ONE replayed
 * attempt — which is exactly the behaviour before checkpoints existed — rather than failing a run
 * or feeding a provider a malformed transcript. Never widen this to a throw.
 *
 * The blocks are rebuilt field by field rather than returned straight from zod because
 * `z.unknown()` infers `input?: unknown`, which does not satisfy `ContentBlock`'s required `input`.
 */
export function parseToolLoopCheckpoint(value: unknown): ToolLoopCheckpoint | null {
  const parsed = checkpointSchema.safeParse(value)
  if (!parsed.success) return null
  return {
    turns: parsed.data.turns,
    usage: parsed.data.usage,
    ...(parsed.data.activeMs !== undefined ? { activeMs: parsed.data.activeMs } : {}),
    messages: parsed.data.messages.map(toChatMessage),
  }
}

type ParsedMessage = z.infer<typeof checkpointSchema>['messages'][number]
type ParsedBlock = z.infer<typeof contentBlockSchema>

function toContentBlock(block: ParsedBlock): ContentBlock {
  if (block.type === 'image') {
    return block.url !== undefined
      ? { type: 'image', url: block.url }
      : { type: 'image', mediaType: block.mediaType ?? 'image/png', data: block.data ?? '' }
  }
  return block.type === 'tool_use'
    ? { type: 'tool_use', id: block.id, name: block.name, input: block.input }
    : block.type === 'reasoning'
      ? { type: 'reasoning', provider: block.provider, data: block.data }
      : block
}

function toChatMessage(message: ParsedMessage): ChatMessage {
  return {
    role: message.role,
    content:
      typeof message.content === 'string' ? message.content : message.content.map(toContentBlock),
  }
}

// ---- The turn journal -------------------------------------------------------------------------

/** One model turn as an earlier attempt recorded it. */
export interface RecordedModelTurn {
  content: ContentBlock[]
  stopReason: StopReason
  usage: TokenUsage
  /** What `beforeTurn` folded in before the call — re-applied, never asked for again. */
  injected: ChatMessage[]
  /** {@link toolLoopRequestHash} of the transcript (and tool list) the turn answered. */
  requestHash: string
  /** {@link toolLoopSystemHash} of the system prompt it ran under. */
  systemHash: string
}

/** One tool call as an earlier attempt recorded it. `started`: a side-effect handler began, no result. */
export type RecordedToolCall =
  | { status: 'settled'; text: string; isError: boolean }
  | { status: 'started' }

/**
 * Where the loop records each model turn and tool result AS IT SETTLES, so a retried attempt is
 * handed them instead of paying for a turn again or re-running a tool that already finished. The
 * agent runtime keeps it in `agent_run_turns` (`packages/kit-agents/src/runtime/turns.ts`,
 * `ctx.journal`); a replay answers from that table; this file knows neither.
 */
export interface ToolLoopJournal {
  /**
   * Open one loop's record. `key` names the loop within the run and must be stable across
   * attempts; a second `open` of the same key in ONE attempt throws (`EffectKeyConflictError`), so
   * two loops cannot silently share a record. Loads what is recorded under it.
   */
  open(key: string): Promise<ToolLoopRecord>
  /**
   * The run's default timeline for a loop that passes no `onEvent` of its own: every text block,
   * tool call and tool result, with the same served-turn rule (a served event is not re-emitted
   * unless `reemitServed`). The terminal tool is skipped. A loop WITH `onEvent` owns its rows and
   * this is never called.
   */
  onEvent?: (event: ToolLoopEvent) => void | Promise<void>
  /**
   * The URLs the person who requested the run wrote in its input (`requesterUrlsForRun`): the
   * `'user'` source of a tool's {@link Tool.egressGuard}. Absent: no URL counts as the person's.
   */
  requesterUrls?: ReadonlySet<string>
  /**
   * The answers to what tools' services asked in this run, by the model's `toolCallId`. Present, even
   * empty, where the run can park for a person: the runtime always sets it. Absent (a loop outside the
   * runtime, a replay), a service that asks has its call refused, with nothing done.
   */
  questions?: ReadonlyMap<string, ToolQuestionAnswer>
}

/**
 * What a {@link ToolLoopAdmission} does with a loop's tools. `admit` judges the set before the
 * first model turn and throws to refuse it (the runtime computes its autonomy tier and the
 * trifecta, `tool-loop/internal/governance.ts`). `auditTools` returns the tools as they will RUN:
 * each handler recording its calls in the audit record and tightened to the organisation's limit,
 * so an agent's OWN tools are governed like `ctx.tools`. A tool already wrapped comes back as it
 * is.
 */
interface ToolAdmissionCheck {
  admit(tools: readonly Tool[], key: string): void | Promise<void>
  auditTools?(tools: readonly Tool[]): Tool[]
}

/**
 * The run's judgement of a tool loop, and the one thing {@link runToolLoop} cannot run without.
 * An agent passes `admission: ctx.admission`; the runtime builds it from the agent's
 * `maxAutonomy`, the organisation's limit and the audit record. It is a class with a private
 * field, so an object literal never type-checks as one, and the loop checks the same field at run
 * time: a caller that dodges the compiler (`as any`, plain JavaScript) is refused with
 * {@link ToolLoopNotAdmittedError} before the model is asked anything.
 */
export class ToolLoopAdmission {
  readonly #check: ToolAdmissionCheck
  constructor(check: ToolAdmissionCheck) {
    this.#check = check
  }
  /** True only for an admission this class built. */
  static is(value: unknown): value is ToolLoopAdmission {
    return typeof value === 'object' && value !== null && #check in value
  }
  admit(tools: readonly Tool[], key: string): void | Promise<void> {
    return this.#check.admit(tools, key)
  }
  /** The tools as they will run: the check's `auditTools`, or the same tools. */
  toolsToRun(tools: readonly Tool[]): Tool[] {
    return this.#check.auditTools?.(tools) ?? [...tools]
  }
}

/** `runToolLoop` was handed no {@link ToolLoopAdmission}: its tools were never judged, none ran. */
export class ToolLoopNotAdmittedError extends Error {
  readonly code = ERROR_CODES.toolLoopUnadmitted
  constructor() {
    super(
      'Refused: a tool loop ran without an admission, so its tools were never judged for ' +
        'autonomy or the trifecta. An agent passes `admission: ctx.admission` to runToolLoop. ' +
        'Nothing ran.'
    )
    this.name = 'ToolLoopNotAdmittedError'
  }
}

export interface ToolLoopRecord {
  /**
   * `true`: a served turn or result emits its `onEvent`s again (a replay rebuilding the timeline).
   * `false`: it does not — the attempt that recorded it already emitted them (the runtime).
   */
  readonly reemitServed: boolean
  modelTurn(turn: number): RecordedModelTurn | null
  /**
   * May this recorded turn answer the request the loop is about to send? The runtime's answer is
   * "only if the transcript is the same" (`requestHash`); a strict replay serves a changed one and
   * reports it as drift. Omitted = compare `requestHash`.
   */
  accept?(turn: number, recorded: RecordedModelTurn, current: TurnHashes): boolean
  recordModelTurn(turn: number, record: RecordedModelTurn): Promise<void>
  toolCall(toolCallId: string): RecordedToolCall | null
  /** Written before a `sideEffects` handler runs. */
  startToolCall(turn: number, toolCallId: string, name: string): Promise<void>
  settleToolCall(
    turn: number,
    toolCallId: string,
    name: string,
    result: { text: string; isError: boolean }
  ): Promise<void>
  /** A handler that raised an interrupt did not finish: forget its `started` marker. */
  forgetToolCall(toolCallId: string): Promise<void>
}

export interface TurnHashes {
  requestHash: string
  systemHash: string
}

/** The fingerprint of what one model turn answered: the transcript and the tools on offer. */
async function toolLoopRequestHash(
  messages: ChatMessage[],
  toolNames: readonly string[]
): Promise<string> {
  return (await hashToken(canonicalJson({ messages, tools: toolNames }))).slice(0, 16)
}

async function toolLoopSystemHash(system: SystemPrompt): Promise<string> {
  return (await hashToken(canonicalJson(system))).slice(0, 16)
}

const recordedModelTurnSchema = z.object({
  content: z.array(contentBlockSchema),
  stopReason: z.string(),
  usage: tokenUsageSchema,
  injected: checkpointSchema.shape.messages,
})

/**
 * A stored model turn back into a {@link RecordedModelTurn}, or **null when it does not parse** —
 * the same rule as {@link parseToolLoopCheckpoint}: a row an older build wrote costs one model
 * call, never a failed run.
 */
export function parseRecordedModelTurn(
  value: unknown,
  hashes: { requestHash: string | null; systemHash: string | null }
): RecordedModelTurn | null {
  const parsed = recordedModelTurnSchema.safeParse(value)
  if (!parsed.success || !hashes.requestHash) return null
  return {
    content: parsed.data.content.map(toContentBlock),
    stopReason: parsed.data.stopReason as StopReason,
    usage: parsed.data.usage,
    injected: parsed.data.injected.map(toChatMessage),
    requestHash: hashes.requestHash,
    systemHash: hashes.systemHash ?? '',
  }
}

/** The journal's turn number for a policy's forced final-answer call. */
const SALVAGE_TURN = 0

/** What a `sideEffects` tool's call settles as when a retry cannot know whether it ran. */
export const UNKNOWN_OUTCOME_RESULT =
  'Unknown outcome: the run was interrupted while this call was running, so it may or may not have taken effect. Check whether it did before calling it again.'

export interface RunToolLoopOptions extends ModelCallOptions {
  model: string
  system: SystemPrompt
  /** Seed conversation — usually one user message. Ignored when `resume` is given. */
  messages: ChatMessage[]
  /** Read tools (with handlers) PLUS the terminal tool (no handler). */
  tools: Tool[]
  /**
   * The run's judgement of `tools`, REQUIRED: an agent passes `ctx.admission`. The loop asks it
   * before anything is recorded or sent, and runs the tools it hands back (audited, tightened).
   * Without one the loop refuses with {@link ToolLoopNotAdmittedError}.
   */
  admission: ToolLoopAdmission
  /** Hard cap on model turns (live agents pass `cfg.AGENT_MAX_TURNS`). */
  maxTurns?: number
  maxTokens?: number
  /** Called once per turn (before tools run) so callers can stream live progress. */
  onStep?: (step: ToolLoopStep) => void | Promise<void>
  /** Fine-grained transcript: text blocks, each tool call, each result (after the handler). */
  onEvent?: (event: ToolLoopEvent) => void | Promise<void>
  /**
   * Pick up a previous attempt instead of replaying it: its `messages` REPLACE the seed and its
   * `turns`/`usage` seed the counters, so the model is never asked to redo work it already did.
   */
  resume?: ToolLoopCheckpoint
  /**
   * Awaited at the end of each turn, after that turn's messages are appended. Persist it and a
   * retried step resumes here. A throw propagates — a checkpoint that cannot be written is a
   * failure the caller should see, not a silent loss of the transcript.
   */
  onCheckpoint?: (checkpoint: ToolLoopCheckpoint) => void | Promise<void>
  signal?: AbortSignal
  /**
   * Answers to gates already decided, keyed by the model's `toolCallId` — built by the RUNTIME from
   * the resolved `agent_run_interrupts` rows, never by the agent. A call with an entry here is not
   * asked about again; it is executed, refused or edited according to the answer.
   */
  approvals?: ReadonlyMap<string, ToolApproval>
  /**
   * Called with the open gates before the loop stops for them. `'throw'` (the default) raises
   * {@link InterruptRequested}, which is what an agent run wants: the Workflow step unwinds and the
   * run parks. `'return'` makes the loop RETURN with `stopReason: 'interrupt'` instead — the
   * Part-3 seam, because a chat host has no Workflow to unwind.
   */
  onInterrupt?: (requests: InterruptRequest[]) => Promise<'throw' | 'return'>
  /**
   * Runs an APPROVED tool call at most once across every attempt of the run. The runtime passes
   * `ctx.once`; without it an approved call re-executes on a step retry, which is precisely the
   * side effect a person was asked about.
   */
  runApproved?: <T>(key: string, fn: () => Promise<T>) => Promise<T>
  /**
   * Awaited at the top of every turn, BEFORE the model is called. Anything it returns is folded
   * into the transcript — this is where a steering note lands. A `user` message with string content
   * goes through {@link appendUserText}, so a note after a turn of tool results never becomes a
   * second consecutive user turn.
   */
  beforeTurn?: (turn: number) => Promise<ChatMessage[] | undefined>
  /**
   * The run's limits and what running out means (`AgentMeta.policy`) — pass the agent's
   * `meta.policy`. `maxTurns` above stays the ceiling. Without a policy the loop behaves as it
   * always has: it stops at `maxTurns` or on a turn with no tool call and hands back no answer.
   */
  policy?: AgentPolicy
  /**
   * How the tools of connected services ({@link Tool.service}) are sent when there are many: as cards
   * the model loads from (`load_tools`), unless this is `false`. `always` names those sent in full on
   * every turn. A turn that only loads tools does not count towards `maxTurns`, for the first five.
   */
  toolCards?: ToolCardsOption
  /** Awaited once before the `'final-answer'` salvage call, so a caller can show it is recovering. */
  onExhausted?: (reason: ToolLoopExhaustion) => void | Promise<void>
  /**
   * Decide, before anything else happens to it, whether a tool call may run at all — a deny by
   * POLICY, where `requiresApproval` asks a PERSON. A denied call is never gated and never
   * executed: the model gets an error result saying why and carries on. Runs on the resume path
   * too, so an answer to an old gate cannot slip a call past a rule that changed while it waited,
   * and once more on an approver's edited input, just before the handler would run it.
   */
  authorizeTool?: (call: ToolCallToAuthorize) => ToolAuthorization | Promise<ToolAuthorization>
  /**
   * Record every model turn and tool result as it settles, and serve them back on a retry — pass
   * `ctx.journal`. With it a retried attempt never pays for a turn it already took and never
   * re-runs a tool that already finished, even mid-turn; a {@link Tool.sideEffects} call that may
   * have run settles as an unknown outcome instead of running twice. It also makes the loop
   * replayable from the record (`agent:replay` strict). Without it, a retry resumes from the last
   * checkpoint and redoes whatever came after.
   */
  journal?: ToolLoopJournal
  /**
   * This loop's name in the journal, stable across attempts. Default `'tool-loop'`; a run with
   * two loops in one scope names them, or the second throws `EffectKeyConflictError`.
   */
  key?: string
}

/**
 * What {@link RunToolLoopOptions.authorizeTool} is asked about. `input` is the model's, unparsed;
 * for a call an approver edited, it is asked again about the edit, as the schema parsed it.
 */
export interface ToolCallToAuthorize {
  name: string
  input: unknown
  toolUseId: string
  turn: number
}

/** `true` / `{ allow: true }` runs the call; `false` / `{ allow: false, reason }` refuses it. */
export type ToolAuthorization = boolean | { allow: boolean; reason?: string }

/** Why a loop under a {@link AgentPolicy} ran out of road. */
export type ToolLoopExhaustion =
  | 'max_turns'
  | 'no_tool_call'
  | 'max_tool_calls'
  | 'max_duration'
  | 'repeated_failures'

/**
 * A loop under a policy ran out and could not salvage an answer: `onExhaustion: 'fail'`, or a
 * `'final-answer'` loop that does not have exactly one terminal tool to force. Not retryable — a
 * retry would resume the same exhausted transcript.
 */
export class ToolLoopExhaustedError extends Error {
  constructor(
    public readonly reason: ToolLoopExhaustion,
    public readonly turns: number
  ) {
    super(`The agent ran out of its execution budget (${reason}) after ${turns} turns`)
    this.name = 'ToolLoopExhaustedError'
  }
}

export interface ToolLoopResult {
  /** The terminal tool's validated input, or null if the loop ended without one. */
  terminalInput: unknown | null
  terminalTool: string | null
  turns: number
  stopReason: StopReason | ToolLoopExhaustion | 'interrupt'
  usage: TokenUsage
  /** The full transcript (seed + assistant/tool turns); also what `onCheckpoint` persists. */
  messages: ChatMessage[]
  /** Set only with `stopReason: 'interrupt'` and `onInterrupt` answering `'return'`. */
  interrupts?: InterruptRequest[]
  /**
   * The loop ran out (`stopReason` says how) and `terminalInput` came from the policy's ONE forced
   * call to the terminal tool, not from a turn of the loop.
   */
  salvaged?: boolean
}

/**
 * Read the policy's two transcript-derived counters back out of a transcript: tool calls answered
 * (the terminal tool's answer is not one) and the run of error results at its end. Derived rather
 * than stored so an older checkpoint — or any resumed attempt — counts what really
 * happened.
 */
function countToolResults(
  messages: ChatMessage[],
  byName: ReadonlyMap<string, Tool>,
  /** `load_tools`, where there are cards: choosing tools is no use of one. */
  loader?: Tool
): { toolCalls: number; consecutiveFailures: number } {
  const nameOf = new Map<string, string>()
  let toolCalls = 0
  let consecutiveFailures = 0
  for (const message of messages) {
    if (typeof message.content === 'string') continue
    for (const block of message.content) {
      if (block.type === 'tool_use') nameOf.set(block.id, block.name)
      if (block.type !== 'tool_result') continue
      const tool = byName.get(nameOf.get(block.toolUseId) ?? '')
      if (!tool || (tool.handler && tool !== loader)) toolCalls += 1
      consecutiveFailures = block.isError ? consecutiveFailures + 1 : 0
    }
  }
  return { toolCalls, consecutiveFailures }
}

function isAllowed(decision: ToolAuthorization): { allow: boolean; reason?: string } {
  return typeof decision === 'boolean' ? { allow: decision } : decision
}

/** Is `input` other than the model's `original`: an edit nobody's policy has judged yet? Pure. */
function edits(original: unknown, input: unknown): boolean {
  return input !== original && canonicalJson(input) !== canonicalJson(original)
}

/**
 * THE tool runner — both loops call it, and so does a chat approval's answer
 * (`runApprovedToolCall`), so it is also where every tool execution becomes an
 * `execute_tool <name>` span under whatever span is active. Untraced when nothing is.
 */
function runHandler(
  tool: Tool | undefined,
  name: string,
  input: unknown,
  toolUseId: string | undefined,
  from: Pick<ToolCallInfo, 'surface' | 'approvedState' | 'canAsk' | 'answered'>
): Promise<HandlerResult> {
  return traceToolCall(
    name,
    toolUseId,
    input,
    () =>
      executeHandler(tool, name, input, {
        toolCallId: toolUseId,
        idempotencyKey: toolUseId,
        ...from,
      }),
    tool !== undefined
  )
}

/** What a handler came to; `question` when its service asks the person first, and did nothing. */
type HandlerResult = {
  text: string
  isError: boolean
  question?: ToolQuestion
  /** What went wrong, in a word for the span: {@link Tool.failureType}'s, or one of the runner's own. */
  failure?: string
}

/** A call the loop turned away: no handler runs, and a trace still says it was asked for and why not. */
const refusedCall = (
  tool: Tool | undefined,
  block: ToolUseBlock,
  refusal: { text: string; isError: boolean },
  failure = 'refused'
): Promise<HandlerResult> =>
  traceToolCall(
    block.name,
    block.id,
    block.input,
    async () => ({ ...refusal, failure }),
    tool !== undefined
  )

async function executeHandler(
  tool: Tool | undefined,
  name: string,
  input: unknown,
  call: ToolCallInfo
): Promise<HandlerResult> {
  if (!tool) return { text: `Unknown tool: ${name}`, isError: true, failure: 'unknown_tool' }
  const parsed = tool.schema.safeParse(input)
  if (!parsed.success) {
    return {
      text: `Invalid input for ${name}: ${JSON.stringify(parsed.error.issues)}`,
      isError: true,
      failure: 'invalid_input',
    }
  }
  if (!tool.handler)
    return { text: `${name} is a terminal tool and cannot be executed`, isError: true }
  try {
    const text = await tool.handler(parsed.data, call)
    const failure = tool.failureType?.(text)
    return { text, isError: false, ...(failure && { failure }) }
  } catch (err) {
    // The ONE thing that is not a tool failure. Raising an interrupt from inside a handler is the
    // natural place to ask ("which of these three customers did you mean?"), and swallowing it into
    // an `isError` result would leave the model to simply ask the same question again, forever.
    // `runStreamingChat` deliberately does NOT get this rethrow — see the note on its handler loop.
    if (err instanceof InterruptRequested) throw err
    if (err instanceof ToolAsks && call.canAsk) {
      return { text: ASKED_RESULT, isError: false, question: err.question }
    }
    return { text: err instanceof Error ? err.message : 'Tool execution failed', isError: true }
  }
}

/**
 * Run one call a person approved outside a loop (a chat approval): the same runner as the loops —
 * the schema checked, the `execute_tool` span, a thrown error turned into an error result.
 */
export function runApprovedToolCall(
  tool: Tool,
  input: unknown,
  toolCallId: string,
  /** The state of the card it was approved by, where it had one ({@link ToolCallInfo.approvedState}). */
  approved?: Pick<ToolCallInfo, 'approvedState' | 'answered'>
): Promise<HandlerResult> {
  return runHandler(tool, tool.name, input, toolCallId, {
    ...approved,
    surface: 'chat',
    canAsk: true,
  }).then(result => ({
    ...result,
    isError: result.isError || (tool.isFailure ?? answersError)(result.text),
  }))
}

/** Carries an asking call out of `runApproved`, which would otherwise record it as the result. */
class CallAsks extends Error {
  constructor(readonly outcome: unknown) {
    super('The service asks the person before it does this')
  }
}

const QUESTION_TOO_LONG =
  'The service asked for a confirmation too long to show here, so nothing was done. Do not try it again.'

/**
 * A service's question as a run's ask: its words, its choices, and the call they are about. Null when
 * it does not fit: nothing is cut, so nobody answers what they could not read.
 */
function questionAsk(
  tool: Tool,
  toolCallId: string,
  input: unknown,
  { shown, resume }: ToolQuestion,
  round: number
): InterruptRequest | null {
  const heading = shown.title.length <= INTERRUPT_TITLE_MAX_CHARS
  const message = heading
    ? shown.text || shown.title
    : [shown.title, shown.text].filter(Boolean).join('\n\n')
  const parsed = tool.schema.safeParse(input)
  if (message.length > INTERRUPT_MESSAGE_MAX_CHARS || !parsed.success) return null
  return {
    // Stable across attempts: the call's id is replayed, and the round counts its answered questions.
    key: `question:${toolCallId}:${round}`,
    toolCallId,
    question: { resume },
    spec: {
      kind: 'choice',
      ...(heading && { title: shown.title }),
      message,
      options: shown.choices.map(({ value, label }) => ({ value, label })),
      allowOther: false,
      tool: { name: tool.name, input: parsed.data },
      ...(shown.declineLabel && { rejectLabel: shown.declineLabel }),
    },
  }
}

/**
 * Does this call of `tool` ask a person first? `requiresApprovalWhen` decides when the tool has
 * one (a predicate that throws asks, fail closed), else `requiresApproval`. An input that does not
 * parse asks nothing: the call is refused as invalid before anything runs.
 */
export function callNeedsApproval(tool: Tool, input: unknown): boolean {
  if (!tool.requiresApproval && !tool.requiresApprovalWhen) return false
  const parsed = tool.schema.safeParse(input)
  if (!parsed.success) return false
  if (!tool.requiresApprovalWhen) return tool.requiresApproval === true
  try {
    return tool.requiresApprovalWhen(parsed.data)
  } catch {
    return true
  }
}

/** The URL a guarded tool's input names (`egressGuard.urlInput`), or null. */
function guardedUrlOf(tool: Tool, input: unknown): string | null {
  const field = tool.egressGuard?.urlInput
  const raw =
    field && input && typeof input === 'object' ? (input as Record<string, unknown>)[field] : null
  return typeof raw === 'string' ? raw.trim() : null
}

/** A `tool_use` block, as the loop and its gate pass one around. */
type ToolUseBlock = Extract<ContentBlock, { type: 'tool_use' }>

/**
 * The tool calls of a transcript's TRAILING assistant turn that nothing has answered yet — which is
 * exactly what a parked run's checkpoint looks like, because the gate raises after the assistant
 * turn is pushed and before any handler runs.
 *
 * Nothing else in the loop can produce this shape: every other path pushes a `user` turn of
 * `tool_result` blocks before it checkpoints. It matters because `runToolLoop`'s `while` opens with
 * `client.complete(messages)`, and sending an unanswered `tool_use` is a 400 on Anthropic and
 * garbage everywhere else — so without this a resumed run could never take its first turn.
 */
function pendingToolUses(messages: ChatMessage[]): ToolUseBlock[] {
  const last = messages[messages.length - 1]
  if (last?.role !== 'assistant' || typeof last.content === 'string') return []
  return toolUsesOf(last.content)
}

/**
 * Drive the model until it calls a TERMINAL tool (one without a handler), stops calling tools, or
 * hits `maxTurns`. Each turn: run every requested read tool (unknown/erroring → `is_error` result
 * so the model can recover), append assistant + tool_result turns, continue. The terminal tool is
 * never executed — its input is the answer.
 *
 * The loop is RESUMABLE: `onCheckpoint` is awaited at the end of every turn, and handing that
 * checkpoint back as `resume` continues the same conversation with the turn and token counters
 * intact, so a retried Workflow step costs the turns it still owes rather than all of them again.
 *
 * It is also INTERRUPTIBLE: a tool may declare `requiresApproval`, and a turn with an
 * unanswered gate checkpoints and raises {@link InterruptRequested} rather than running anything.
 * Two properties of that are load-bearing and easy to break:
 *
 * - **The gate scans the WHOLE turn before any handler runs.** A turn with three calls, one of them
 *   gated, parks with nothing executed — so resuming has only the approved call to make idempotent,
 *   and the plural `interrupts[]` is what `RunFinishedInterruptOutcome` already models.
 * - **The resume path and the in-loop path share ONE `executeToolUses`.** Two copies of the
 *   approval rules is how a gate ends up bypassed on the resume path only.
 */
export async function runToolLoop(
  client: ChatClient,
  opts: RunToolLoopOptions
): Promise<ToolLoopResult> {
  const policy = opts.policy
  const ceiling = opts.maxTurns ?? 8
  const maxTurns = policy?.maxTurns ? Math.min(ceiling, policy.maxTurns) : ceiling
  // No admission, no loop: a caller that slipped past the type (`as any`) is refused here, before
  // anything is recorded or sent.
  const admission: unknown = opts.admission
  if (!ToolLoopAdmission.is(admission)) throw new ToolLoopNotAdmittedError()
  // The handlers that RUN go through the admission's audit seam; the model is shown the same tools.
  const byName = new Map(admission.toolsToRun(opts.tools).map(t => [t.name, t]))
  // The loop's own `onEvent` owns its timeline; without one, the journal's default sink records
  // it — minus the terminal tool, whose "call" IS the answer the run's output already shows.
  const journalSink = opts.journal?.onEvent
  const onEvent =
    opts.onEvent ??
    (journalSink
      ? (event: ToolLoopEvent) =>
          event.kind !== 'text' && byName.has(event.name) && !byName.get(event.name)?.handler
            ? undefined
            : journalSink(event)
      : undefined)
  const definitions = opts.tools.map(toToolDefinition)
  // The tools' prompt hints and cards, on every request this loop makes: the set it holds does not
  // change, whichever of them a turn is sent.
  const cards = await toolCards(opts.tools, definitions, opts.toolCards)
  const hinted = withToolHints(opts.system, opts.tools)
  const system = cards ? cards.withCards(hinted) : hinted
  const everything = everyTool(definitions)
  const offeredAfter = (transcript: ChatMessage[]) => cards?.offered(transcript) ?? everything
  // Opened before anything else: a second loop under the same key in this attempt throws here,
  // before it could read — or overwrite — the first one's record.
  // Judged before anything is recorded or sent: a refused set never reaches the model.
  await admission.admit(opts.tools, opts.key ?? 'tool-loop')
  const record = opts.journal ? await opts.journal.open(opts.key ?? 'tool-loop') : null
  const systemHash = record ? await toolLoopSystemHash(system) : ''
  // A resumed loop starts from the stored transcript, NOT the seed: replaying it would re-ask the
  // model everything the previous attempt already paid for.
  const messages: ChatMessage[] = [...(opts.resume?.messages ?? opts.messages)]
  let usage = opts.resume?.usage ?? ZERO_USAGE
  let turns = opts.resume?.turns ?? 0
  const loader = cards?.loader(() => messages)
  if (loader) byName.set(loader.name, loader)
  // Read from the transcript, so an attempt that resumes counts as the one before it did.
  const turnsCounted = () => turns - Math.min(turns, cards?.freeTurns(messages) ?? 0)
  // Active time is carried in the checkpoint rather than measured from the run's start, so a run
  // parked on a person for a day resumes with the time it had actually used.
  const attemptStartedAt = Date.now()
  const activeMs = () => (opts.resume?.activeMs ?? 0) + (Date.now() - attemptStartedAt)
  const checkpoint = async () => {
    await opts.onCheckpoint?.({ messages: [...messages], turns, usage, activeMs: activeMs() })
  }

  /** The limit this loop has hit, if any — checked before each model turn and after each tool turn. */
  const spent = (): ToolLoopExhaustion | null => {
    if (!policy) return null
    const { toolCalls, consecutiveFailures } = countToolResults(messages, byName, loader)
    if (policy.repeatedFailureLimit && consecutiveFailures >= policy.repeatedFailureLimit) {
      return 'repeated_failures'
    }
    if (policy.maxToolCalls && toolCalls >= policy.maxToolCalls) return 'max_tool_calls'
    if (policy.maxDurationSeconds && activeMs() >= policy.maxDurationSeconds * 1000) {
      return 'max_duration'
    }
    return null
  }

  /**
   * Out of road. Without a policy: the old result, no answer. With one: `'fail'` throws, and
   * `'final-answer'` forces ONE call to the terminal tool over the transcript so far. That call
   * failing fails the run (`StructuredOutputError`, or the provider's own error, cancellation
   * included) — a salvage that cannot produce an answer is never reported as one.
   */
  const exhaust = async (reason: ToolLoopExhaustion): Promise<ToolLoopResult> => {
    const unanswered = { terminalInput: null, terminalTool: null, turns, usage, messages }
    if (!policy) return { ...unanswered, stopReason: reason }
    const terminals = opts.tools.filter(t => !t.handler)
    const terminal = terminals.length === 1 ? terminals[0] : undefined
    if ((policy.onExhaustion ?? 'final-answer') === 'fail' || !terminal) {
      throw new ToolLoopExhaustedError(reason, turns)
    }
    await opts.onExhausted?.(reason)
    const input = await salvage(terminal)
    return {
      ...unanswered,
      terminalInput: input,
      terminalTool: terminal.name,
      stopReason: reason,
      usage,
      salvaged: true,
    }
  }

  /**
   * The ONE forced call to the terminal tool, journaled as turn 0 (real turns count from 1): a
   * retry that dies after it, and a replay, get the recorded answer instead of a second call.
   */
  const salvage = async (terminal: Tool): Promise<unknown> => {
    const hashes = record
      ? { requestHash: await toolLoopRequestHash(messages, [terminal.name]), systemHash }
      : null
    const recorded = record?.modelTurn(SALVAGE_TURN) ?? null
    if (record && hashes && recorded) {
      const accepted = record.accept
        ? record.accept(SALVAGE_TURN, recorded, hashes)
        : recorded.requestHash === hashes.requestHash
      const call = accepted
        ? toolUsesOf(recorded.content).find(b => b.name === terminal.name)
        : null
      const parsed = call ? terminal.schema.safeParse(call.input) : null
      if (parsed?.success) {
        usage = addUsage(usage, recorded.usage)
        return parsed.data
      }
    }
    let spentHere = ZERO_USAGE
    const input = await callStructuredTool(client, {
      model: opts.model,
      maxTokens: opts.maxTokens ?? 4096,
      system,
      messages,
      tool: { name: terminal.name, description: terminal.description, schema: terminal.schema },
      // The loop just sent this transcript, so a caching provider reads the prefix back.
      cache: true,
      signal: opts.signal,
      ...modelCallParams(opts),
      onUsage: extra => {
        spentHere = extra
        usage = addUsage(usage, extra)
      },
    })
    if (record && hashes) {
      await record.recordModelTurn(SALVAGE_TURN, {
        content: [{ type: 'tool_use', id: `salvage:${terminal.name}`, name: terminal.name, input }],
        stopReason: 'tool_use',
        usage: spentHere,
        injected: [],
        ...hashes,
      })
    }
    return input
  }

  /**
   * `authorizeTool`'s answers for a turn, keyed by tool call id — only the refusals. Asked BEFORE
   * the gates are collected, so nobody is asked to approve a call policy would refuse anyway.
   */
  const authorize = async (toolUses: ToolUseBlock[], turn: number) => {
    const denied = new Map<string, string | undefined>()
    for (const block of toolUses) {
      // Choosing tools does nothing; each one chosen is judged when it is called.
      if (opts.authorizeTool && !(loader && block.name === loader.name)) {
        const decision = isAllowed(
          await opts.authorizeTool({
            name: block.name,
            input: block.input,
            toolUseId: block.id,
            turn,
          })
        )
        if (!decision.allow) {
          denied.set(block.id, decision.reason)
          continue
        }
      }
      // A source rule refuses a URL with a credential (or none) outright — no person is asked,
      // and an earlier approval does not change it. An unsourced URL is a gate, below.
      const verdict = egressVerdictOf(block)
      if (verdict && !verdict.ok && verdict.reason !== 'unsourced') {
        denied.set(block.id, verdict.message)
      }
    }
    return denied
  }

  /**
   * The source rule's verdict on one call of a guarded tool (`Tool.egressGuard`), judged from
   * THIS loop's transcript and the run's requester URLs; null for any other tool or a bad input.
   */
  const egressVerdictOf = (block: ToolUseBlock): EgressVerdict | null => {
    const tool = byName.get(block.name)
    if (!tool?.egressGuard) return null
    const parsed = tool.schema.safeParse(block.input)
    if (!parsed.success) return null
    return judgeEgressCall(tool, parsed.data, () =>
      sourcedUrls(
        tool,
        byName,
        { requesterUrls: opts.journal?.requesterUrls },
        transcriptCalls(messages)
      )
    )
  }

  /**
   * Every open gate in a turn, or none. An input that fails the tool's own schema is skipped on
   * purpose — it takes the existing `isError` path, because nobody should be asked to approve
   * arguments the tool would reject anyway.
   */
  const collectGates = (
    toolUses: ToolUseBlock[],
    denied: ReadonlyMap<string, string | undefined>
  ): InterruptRequest[] => {
    const requests: InterruptRequest[] = []
    for (const block of toolUses) {
      const tool = byName.get(block.name)
      if (!tool || opts.approvals?.has(block.id) || denied.has(block.id)) continue
      if (!tool.requiresApproval && !tool.requiresApprovalWhen && !tool.egressGuard) continue
      const parsed = tool.schema.safeParse(block.input)
      if (!parsed.success) continue
      // A URL no source of the tool's rule gave asks a person once — the run's approval flow.
      const verdict = egressVerdictOf(block)
      const unsourcedUrl =
        verdict && !verdict.ok && verdict.reason === 'unsourced' ? verdict.url : null
      const gated =
        unsourcedUrl !== null ||
        (tool.requiresApprovalWhen
          ? tool.requiresApprovalWhen(parsed.data)
          : tool.requiresApproval === true)
      if (!gated) continue
      const message = unsourcedUrl
        ? egressApprovalMessage(tool, unsourcedUrl)
        : (tool.approvalMessage ?? `Run ${tool.name}?`)
      // Declining an unsourced URL is an answer the model reads, not a reason to stop the run.
      const onReject = tool.onReject ?? (unsourcedUrl ? 'tell_model' : undefined)
      requests.push({
        // The tool call's own id: the checkpoint replays the same assistant turn, so the same id
        // comes back on the next attempt — which is what makes `(run_id, key)` find the answer.
        key: `tool:${block.id}`,
        toolCallId: block.id,
        spec: {
          kind: 'approval',
          message,
          tool: {
            name: tool.name,
            input: parsed.data,
            allowEdits: tool.allowEdits ?? false,
            inputSchema: toolInputSchema(tool.schema),
          },
          ...(onReject ? { onReject } : {}),
        },
      })
    }
    return requests
  }

  /** Checkpoint FIRST — the whole point of parking cheaply — then hand the gates to the host. */
  const raise = async (requests: InterruptRequest[]): Promise<ToolLoopResult | never> => {
    await checkpoint()
    const mode = (await opts.onInterrupt?.(requests)) ?? 'throw'
    if (mode === 'throw') throw new InterruptRequested(requests)
    return {
      terminalInput: null,
      terminalTool: null,
      turns,
      stopReason: 'interrupt',
      usage,
      messages,
      interrupts: requests,
    }
  }

  const defaultConcurrency = 4
  const rawCap = policy?.maxConcurrentToolCalls
  const maxConcurrentToolCalls =
    typeof rawCap === 'number' && Number.isInteger(rawCap) && rawCap >= 1
      ? rawCap
      : defaultConcurrency

  // An approval is good for one execution per attempt. A retried attempt starts a fresh set and
  // replays the recorded effect through `runApproved`.
  const spentApprovals = new Set<string>()

  /** Is this block the very call the person approved? Stored input is parsed, so compare parsed. */
  const isApprovedCall = (tool: Tool | undefined, block: ToolUseBlock, shown: ToolApproval) => {
    const call = shown.approvedCall
    if (!tool || !call || call.name !== block.name) return false
    const parsed = tool.schema.safeParse(block.input)
    if (!parsed.success) return false
    return canonicalJson(parsed.data) === canonicalJson(call.input)
  }

  /** `ask`: the tool's service asks the person first and did nothing, so the call has no result yet. */
  type ToolOutcome = {
    text: string
    isError: boolean
    failure?: string
    served?: boolean
    ask?: InterruptRequest
  }

  const questions = opts.journal?.questions

  /** Run the handler, told the person's answer where the service asked; a new question is an ask. */
  const callHandler = async (
    tool: Tool | undefined,
    block: ToolUseBlock,
    input: unknown,
    answer: ToolQuestionAnswer | undefined
  ): Promise<ToolOutcome> => {
    const { question, ...result } = await runHandler(tool, block.name, input, block.id, {
      surface: 'agents',
      ...(questions && { canAsk: true }),
      ...(answer?.choice !== undefined && {
        answered: { choice: answer.choice, resume: answer.resume },
      }),
    })
    if (result.isError && cards) {
      result.text += cards.schemaFor({ name: block.name, input }, messages)
    }
    if (!question || !tool) return result
    const ask = questionAsk(tool, block.id, input, question, (answer?.round ?? 0) + 1)
    return ask ? { ...result, ask } : { text: QUESTION_TOO_LONG, isError: true }
  }

  /**
   * One call through the journal: a settled record is the answer (nothing runs); a `started`
   * record on a `sideEffects` tool that is not `durable` is an unknown outcome (nothing runs);
   * otherwise the call runs — `started` first when it has side effects — and settles its record.
   */
  const executeSingleToolUse = async (block: ToolUseBlock, turn: number): Promise<ToolOutcome> => {
    if (!record) return executeToolUse(block, turn)
    const tool = byName.get(block.name)
    const recorded = record.toolCall(block.id)
    if (recorded?.status === 'settled') {
      return { text: recorded.text, isError: recorded.isError, served: true }
    }
    const risky = tool?.handler && tool.sideEffects
    if (recorded?.status === 'started' && risky && !tool.durable) {
      const unknown = { text: UNKNOWN_OUTCOME_RESULT, isError: true }
      await record.settleToolCall(turn, block.id, block.name, unknown)
      return unknown
    }
    if (risky && !recorded) await record.startToolCall(turn, block.id, block.name)
    let outcome: ToolOutcome
    try {
      outcome = await executeToolUse(block, turn)
    } catch (err) {
      // A handler that ASKED did not finish: the resumed attempt calls it again with the answer.
      if (risky && err instanceof InterruptRequested) await record.forgetToolCall(block.id)
      throw err
    }
    if (outcome.ask) {
      // Nor did one whose service asked: nothing was done, and the answer sends it again.
      if (risky) await record.forgetToolCall(block.id)
      return outcome
    }
    await record.settleToolCall(turn, block.id, block.name, outcome)
    return outcome
  }

  const executeToolUse = async (block: ToolUseBlock, turn: number): Promise<ToolOutcome> => {
    const tool = byName.get(block.name)
    const approval = opts.approvals?.get(block.id)
    if (approval?.status === 'cancelled') {
      if (approval.onReject === 'cancel_run') {
        throw new InterruptDeclinedError(approval.interruptId, approval.note)
      }
      // `tell_model`: declining is an ANSWER, not a fault, so `isError` is false. An error result
      // would have the model apologising and retrying the thing it was just refused.
      return {
        text: approval.note
          ? `A person declined this action: ${approval.note}`
          : 'A person declined this action. Do not try it again; continue another way.',
        isError: false,
      }
    }
    const answer = questions?.get(block.id)
    if (answer?.status === 'cancelled') {
      return {
        text: answer.note
          ? `A person was asked to confirm this and declined: ${answer.note}. Nothing was done.`
          : 'A person was asked to confirm this and did not, so nothing was done. Do not try it again; continue another way.',
        isError: false,
      }
    }
    /** An answer is good for one sending of the very call the service asked about. */
    const mayAnswer = (input: unknown) => {
      if (!answer) return true
      const asked = answer.askedCall
      const parsed = tool?.schema.safeParse(input)
      if (spentApprovals.has(answer.interruptId) || !parsed?.success || !asked) return false
      if (asked.name !== block.name) return false
      if (canonicalJson(parsed.data) !== canonicalJson(asked.input)) return false
      spentApprovals.add(answer.interruptId)
      return true
    }
    const notAnswered = {
      text: 'This call is not the one a person answered a question about. It did not run.',
      isError: true,
    }
    /** At most once across attempts. An ask is no result: it leaves nothing recorded. */
    const once = async (interruptId: string, run: () => Promise<ToolOutcome>) => {
      if (!opts.runApproved) return await run()
      try {
        return await opts.runApproved(`tool:${interruptId}`, async () => {
          const outcome = await run()
          if (outcome.ask) throw new CallAsks(outcome)
          return outcome
        })
      } catch (err) {
        if (err instanceof CallAsks) return err.outcome as ToolOutcome
        throw err
      }
    }
    if (approval) {
      if (spentApprovals.has(approval.interruptId) || !isApprovedCall(tool, block, approval)) {
        return {
          text: 'This call is not the one a person approved. It did not run.',
          isError: true,
        }
      }
      spentApprovals.add(approval.interruptId)
      // An approver may have edited the arguments; the route re-validated them against the tool's
      // own schema before storing them, and `runHandler` validates once more here.
      const input = approval.input !== undefined ? approval.input : block.input
      // An edited URL is the approver's choice of address, but never one carrying a credential.
      const edited = tool?.egressGuard ? guardedUrlOf(tool, input) : null
      const problem = edited ? urlCredentialProblem(edited) : null
      if (problem) {
        const text = `This call was refused by policy: ${edited}: ${problem}.`
        return refusedCall(tool, block, { text, isError: true })
      }
      // `authorize` judged the model's input; an approver's edit is judged too, by the same policy,
      // immediately before the handler would run it.
      const judged = !edits(block.input, input)
      if (!mayAnswer(input)) return notAnswered
      const run = async () => {
        if (!judged && opts.authorizeTool) {
          const decision = isAllowed(
            await opts.authorizeTool({ name: block.name, input, toolUseId: block.id, turn })
          )
          if (!decision.allow) {
            return refusedCall(tool, block, {
              text: decision.reason
                ? `This call was refused by policy: ${decision.reason}`
                : `This call was refused by policy: ${block.name} may not run here.`,
              isError: true,
            })
          }
        }
        return callHandler(tool, block, input, answer)
      }
      return await once((answer ?? approval).interruptId, run)
    }
    if (answer) {
      if (!mayAnswer(block.input)) return notAnswered
      return await once(answer.interruptId, () => callHandler(tool, block, block.input, answer))
    }
    return await callHandler(tool, block, block.input, undefined)
  }

  /**
   * Run a turn's tool calls and build its `tool_result` blocks. The ONE place the approval rules
   * live — the in-loop path and the resume path both call it.
   *
   * Executes via a single bounded worker pool (size = min(maxConcurrentToolCalls, toolUses.length)).
   * Emits each `tool_result` event progressively as soon as that result and all preceding results
   * in model-request order are ready, preserving transcript order and live timeline updates.
   *
   * A call whose service asks the person does not stop the others: they settle, and every question of
   * the turn is one park (`asks`). The turn then has no results yet; the resumed attempt serves the
   * settled ones from the journal and sends the answered ones again.
   */
  const executeToolUses = async (
    toolUses: ToolUseBlock[],
    turn: number,
    denied: ReadonlyMap<string, string | undefined>
  ): Promise<{ results: ContentBlock[]; asks: InterruptRequest[] }> => {
    if (toolUses.length === 0) return { results: [], asks: [] }

    // Calls already answered before this turn, for `maxToolCalls`. Every call in the turn still
    // gets a result — a `tool_use` left unanswered is a 400 on the NEXT request, the salvage's.
    let budget = policy?.maxToolCalls
      ? policy.maxToolCalls - countToolResults(messages, byName, loader).toolCalls
      : Number.POSITIVE_INFINITY

    type TaskOutcome = { kind: 'result'; outcome: ToolOutcome } | { kind: 'error'; error: unknown }

    const outcomes: (TaskOutcome | undefined)[] = new Array(toolUses.length)
    let nextIndex = 0
    let stopClaiming = false

    let nextEmitIndex = 0
    let emitPromise = Promise.resolve()
    let emitError: unknown

    const flushEmits = () => {
      emitPromise = emitPromise
        .then(async () => {
          while (nextEmitIndex < toolUses.length) {
            if (emitError) break
            const task = outcomes[nextEmitIndex]
            if (!task || task.kind === 'error') break
            const index = nextEmitIndex++
            const block = toolUses[index]
            const outcome = task.outcome
            // It asked: its result comes once it is answered.
            if (outcome.ask) continue
            // Served from the journal: the attempt that recorded it already put it on the timeline.
            if (outcome.served && !record?.reemitServed) continue
            try {
              await onEvent?.({
                kind: 'tool_result',
                turn,
                toolUseId: block.id,
                name: block.name,
                resultText: outcome.text,
                isError: outcome.isError,
                ...(outcome.failure && { failure: outcome.failure }),
              })
            } catch (err) {
              emitError = err
              stopClaiming = true
              break
            }
          }
        })
        .catch(err => {
          emitError = err
          stopClaiming = true
        })
      return emitPromise
    }

    const runWorker = async () => {
      while (true) {
        if (stopClaiming || emitError || opts.signal?.aborted) return

        const index = nextIndex++
        if (index >= toolUses.length) return

        const block = toolUses[index]

        if (denied.has(block.id)) {
          const reason = denied.get(block.id)
          outcomes[index] = {
            kind: 'result',
            outcome: await refusedCall(byName.get(block.name), block, {
              text: reason
                ? `This call was refused by policy: ${reason}`
                : `This call was refused by policy: ${block.name} may not run here.`,
              isError: true,
            }),
          }
          await flushEmits()
          continue
        }

        const loads = loader !== undefined && block.name === loader.name
        if (budget <= 0 && !loads) {
          outcomes[index] = {
            kind: 'result',
            outcome: await refusedCall(
              byName.get(block.name),
              block,
              { text: 'Not run: this run has used all of its tool calls.', isError: true },
              'call_limit'
            ),
          }
          await flushEmits()
          continue
        }

        if (!loads) budget -= 1

        try {
          const outcome = await executeSingleToolUse(block, turn)
          outcomes[index] = { kind: 'result', outcome }
          await flushEmits()
        } catch (err) {
          outcomes[index] = { kind: 'error', error: err }
          stopClaiming = true
          await flushEmits()
          return
        }
      }
    }

    const workerCount = Math.min(maxConcurrentToolCalls, toolUses.length)
    const workers = Array.from({ length: workerCount }, () => runWorker())
    await Promise.all(workers)

    await emitPromise

    if (opts.signal?.aborted) {
      throw new AiError('unavailable', client.provider, 'Agent run cancelled')
    }

    if (emitError) {
      throw emitError
    }

    for (let i = 0; i < toolUses.length; i++) {
      const task = outcomes[i]
      if (task?.kind === 'error') {
        throw task.error
      }
    }

    const asks = outcomes.flatMap(task =>
      task?.kind === 'result' && task.outcome.ask ? [task.outcome.ask] : []
    )
    if (asks.length > 0) return { results: [], asks }

    const results: ContentBlock[] = []
    for (let i = 0; i < toolUses.length; i++) {
      const block = toolUses[i]
      const task = outcomes[i]
      if (task?.kind !== 'result') {
        break
      }
      results.push({
        type: 'tool_result',
        toolUseId: block.id,
        content: task.outcome.text,
        isError: task.outcome.isError,
      })
    }

    return { results, asks: [] }
  }

  /** Fold `beforeTurn`'s (or a recorded turn's) messages into the transcript. */
  const inject = (into: ChatMessage[], injected: readonly ChatMessage[]) => {
    for (const message of injected) {
      if (message.role === 'user' && typeof message.content === 'string') {
        appendUserText(into, message.content)
      } else {
        into.push(message)
      }
    }
  }

  /**
   * One model turn: served from the journal when an earlier attempt recorded it against this
   * same transcript, else asked for and recorded. A recorded turn's steering notes are re-applied
   * rather than asked for again — `ctx.steering()` delivers each note once, and it was delivered
   * to the attempt that recorded the turn. A transcript that changed underneath a record (an
   * unrecorded tool re-ran and answered differently) asks the model and replaces the record.
   */
  const takeTurn = async (
    turn: number
  ): Promise<{ result: Awaited<ReturnType<ChatClient['complete']>>; served: boolean }> => {
    const recorded = record?.modelTurn(turn) ?? null
    if (record && recorded) {
      const candidate = [...messages]
      inject(candidate, recorded.injected)
      const current = {
        requestHash: await toolLoopRequestHash(candidate, offeredAfter(candidate).names),
        systemHash,
      }
      const accepted = record.accept
        ? record.accept(turn, recorded, current)
        : recorded.requestHash === current.requestHash
      if (accepted) {
        messages.splice(0, messages.length, ...candidate)
        return {
          result: {
            content: recorded.content,
            stopReason: recorded.stopReason,
            usage: recorded.usage,
            model: opts.model,
          },
          served: true,
        }
      }
    }
    const injected = [...(recorded?.injected ?? []), ...((await opts.beforeTurn?.(turn)) ?? [])]
    inject(messages, injected)
    const offered = offeredAfter(messages)
    const result = await client.complete({
      model: opts.model,
      maxTokens: opts.maxTokens ?? 4096,
      system,
      messages,
      tools: offered.definitions,
      toolNumbers: offered.numbers,
      toolChoice: { type: 'auto' },
      signal: opts.signal,
      ...modelCallParams(opts),
    })
    if (record) {
      // The hash is over the transcript as SENT — with the folded-in notes, which the record keeps.
      await record.recordModelTurn(turn, {
        content: result.content,
        stopReason: result.stopReason,
        usage: result.usage,
        injected,
        requestHash: await toolLoopRequestHash(messages, offered.names),
        systemHash,
      })
    }
    return { result, served: false }
  }

  // The resume path. A checkpoint whose last turn is an assistant message with unanswered
  // tool calls is what parking leaves behind, and it must be answered BEFORE the `while` body ever
  // calls the model again. A gate that is STILL open (a second round, or a partly answered turn)
  // parks again rather than running anything.
  const pending = pendingToolUses(messages)
  if (pending.length > 0) {
    const denied = await authorize(pending, turns)
    const stillGated = collectGates(pending, denied)
    if (stillGated.length > 0) return await raise(stillGated)
    const { results, asks } = await executeToolUses(pending, turns, denied)
    if (asks.length > 0) return await raise(asks)
    messages.push({ role: 'user', content: results })
    await checkpoint()
  }

  while (turnsCounted() < maxTurns) {
    if (opts.signal?.aborted)
      throw new AiError('unavailable', client.provider, 'Agent run cancelled')
    const limit = spent()
    if (limit) return await exhaust(limit)
    const turn = turns + 1
    const { result, served } = await takeTurn(turn)
    turns = turn
    usage = addUsage(usage, result.usage)
    const toolUses = toolUsesOf(result.content)
    // A served turn's events were emitted by the attempt that paid for it.
    const emits = !served || record?.reemitServed === true

    if (onEvent && emits) {
      for (const block of result.content) {
        if (block.type === 'text' && block.text.trim()) {
          await onEvent({ kind: 'text', turn: turns, text: block.text })
        }
      }
    }
    const terminal = toolUses.find(b => !byName.get(b.name)?.handler && byName.has(b.name))
    await opts.onStep?.({
      turn: turns,
      toolNames: toolUses.map(b => b.name),
      terminal: Boolean(terminal),
      ...(served ? { served: true } : {}),
    })
    if (onEvent && emits) {
      for (const block of toolUses) {
        await onEvent({
          kind: 'tool_call',
          turn: turns,
          toolUseId: block.id,
          name: block.name,
          input: block.input,
        })
      }
    }

    messages.push({ role: 'assistant', content: result.content })

    if (terminal) {
      const tool = byName.get(terminal.name)
      const parsed = tool?.schema.safeParse(terminal.input)
      if (parsed?.success) {
        return {
          terminalInput: parsed.data,
          terminalTool: terminal.name,
          turns,
          stopReason: result.stopReason,
          usage,
          messages,
        }
      }
      // Invalid terminal input: hand the issues back and let the model try again (counts as a turn).
      const issues = parsed ? JSON.stringify(parsed.error.issues) : 'unknown tool'
      const results: ContentBlock[] = [
        {
          type: 'tool_result',
          toolUseId: terminal.id,
          isError: true,
          content: `Invalid input for ${terminal.name}: ${issues}`,
        },
      ]
      await onEvent?.({
        kind: 'tool_result',
        turn: turns,
        toolUseId: terminal.id,
        name: terminal.name,
        resultText: results[0]?.type === 'tool_result' ? results[0].content : '',
        isError: true,
      })
      messages.push({ role: 'user', content: results })
      await checkpoint()
      continue
    }

    if (toolUses.length === 0) return await exhaust('no_tool_call')

    // The gate: after the assistant turn is on the transcript, before any handler has run.
    const denied = await authorize(toolUses, turns)
    const gates = collectGates(toolUses, denied)
    if (gates.length > 0) return await raise(gates)

    // Checkpoint BEFORE the tools run: a retry that dies among them resumes on the pending path
    // with this assistant turn, instead of asking the model for it again.
    await checkpoint()
    const { results, asks } = await executeToolUses(toolUses, turns, denied)
    if (asks.length > 0) return await raise(asks)
    messages.push({ role: 'user', content: results })
    await checkpoint()
  }

  return await exhaust(spent() ?? 'max_turns')
}

// ---- Streaming conversational loop ----------------------------------------------------------

export interface StreamingToolCall {
  id: string
  name: string
  input: unknown
  result?: string
  isError?: boolean
  /** The tool's own words for this call ({@link Tool.label}), when it has any. */
  label?: string
}

const askedResult = (asked: string | { text: string; isError: boolean }) =>
  typeof asked === 'string' ? { text: asked, isError: false } : asked

/** A gated call chat stops at, for {@link RunStreamingChatOptions.askApproval}. */
export interface ChatApprovalAsk {
  tool: Tool
  toolUseId: string
  /**
   * The input as the tool's schema parsed it: what the person is shown, and exactly what runs
   * once they approve. A call whose input does not parse is never asked about.
   */
  input: unknown
  /** The call was made, and its service asks this before it acts. */
  question?: ToolQuestion
}

export interface RunStreamingChatOptions extends ModelCallOptions {
  model: string
  system: SystemPrompt
  messages: ChatMessage[]
  /** The tools offered (every one here has a handler); zero by default. */
  tools?: Tool[]
  /**
   * Ask the person about a gated call instead of running it: store it, show them a card, and
   * return what the model reads (that it is waiting, or as an error why nobody was asked). With it, a tool with an approval gate is
   * offered and its handler never runs here; the person's answer runs it later. Without it (a
   * plugin's `streamChat`), a gated tool is withheld: not offered, and refused if named.
   */
  askApproval?: (ask: ChatApprovalAsk) => Promise<string | { text: string; isError: boolean }>
  /** How many tools of connected services are sent ({@link RunToolLoopOptions.toolCards}). */
  toolCards?: ToolCardsOption
  maxTurns?: number
  maxTokens?: number
  signal?: AbortSignal
  onDelta: (text: string) => void | Promise<void>
  /** `label` is the tool's own words for this call ({@link Tool.label}), when it has any. */
  onToolStart?: (call: {
    toolUseId: string
    name: string
    input: unknown
    label?: string
  }) => void | Promise<void>
  onToolEnd?: (call: {
    toolUseId: string
    name: string
    result: string
    isError: boolean
    /** Its handler was called: not refused by its source rule, nor waiting for the person. */
    ran: boolean
  }) => void | Promise<void>
  /**
   * Where URLs came from before this turn's transcript: the person's own words and the earlier
   * turns' tool calls. A tool with a source rule (`Tool.egressGuard`) is judged against it and
   * this turn's results; chat cannot ask a person, so an unsourced URL is refused. Absent: only
   * this turn's results count.
   */
  egress?: EgressProvenance
  /**
   * The person's Stop. `requested` is asked before each model turn after the first and before each
   * tool call, so nothing starts once it says yes; `signal` ends a model turn under way. The reply
   * then ends with what it has (`stopReason: 'stopped'`). Not `signal` above: that is the reader
   * having gone, which throws.
   */
  stop?: { signal: AbortSignal; requested: () => Promise<boolean> }
  /**
   * What the reply has used so far, told after each model turn, one that was cut off included: its input
   * as the provider said at the start (else an estimate) and its output estimated from what came. A
   * caller whose reply throws has this to record.
   */
  onUsage?: (total: TokenUsage) => void
}

interface StreamingChatResult {
  /** The final, tool-free turn's text — what the reader saw. */
  text: string
  toolCalls: StreamingToolCall[]
  usage: TokenUsage
  stopReason: StopReason | 'max_turns' | 'stopped'
}

/**
 * Stream a reply, running read tools between turns until the model answers without one. Text from
 * a tool-calling turn is streamed too (and kept, joined by a paragraph break) so the transcript is
 * byte-for-byte what the reader was shown.
 */
export async function runStreamingChat(
  client: ChatClient,
  opts: RunStreamingChatOptions
): Promise<StreamingChatResult> {
  const maxTurns = opts.maxTurns ?? 8
  // A gated tool is offered only where the host can ask a person (`askApproval`); otherwise it is
  // withheld: the model is not offered it, and naming it anyway finds no tool and gets an error.
  const askApproval = opts.askApproval
  const tools = askApproval
    ? (opts.tools ?? [])
    : (opts.tools ?? []).filter(t => !t.requiresApproval && !t.requiresApprovalWhen)
  const byName = new Map(tools.map(t => [t.name, t]))
  const everything = everyTool(tools.map(toChatToolDefinition))
  const cards = await toolCards(tools, everything.definitions, opts.toolCards)
  // Hints for the tools offered only: a withheld (gated) tool's hint would describe a tool the
  // model cannot call.
  const hinted = withToolHints(opts.system, tools)
  const system = cards ? cards.withCards(hinted) : hinted
  const messages: ChatMessage[] = [...opts.messages]
  const loader = cards?.loader(() => messages)
  if (loader) byName.set(loader.name, loader)
  const toolCalls: StreamingToolCall[] = []
  let usage = ZERO_USAGE
  let carried = ''
  const { stop } = opts
  const signals = [opts.signal, stop?.signal].filter(s => s !== undefined)
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0]
  const stopped = (unfinished = ''): StreamingChatResult => ({
    text: (carried + unfinished).trimEnd(),
    toolCalls,
    usage,
    stopReason: 'stopped',
  })
  const readerGone = () => {
    if (opts.signal?.aborted) throw new AiError('unavailable', client.provider, 'Chat cancelled')
  }

  // Of this reply's own turns: the history it was given is before them.
  const freeTurns = () => cards?.freeTurns(messages.slice(opts.messages.length)) ?? 0
  for (let turn = 0; turn - freeTurns() < maxTurns; turn++) {
    const { definitions, numbers } = cards?.offered(messages) ?? everything
    readerGone()
    if (turn > 0 && (await stop?.requested())) return stopped()
    let turnText = ''
    let result: Awaited<ReturnType<ChatClient['complete']>> | undefined
    let early: TokenUsage | undefined
    // A turn that was cut off is paid for all the same, and no provider says how much.
    const cutOff = () => {
      const sent = () => estimateTokens(JSON.stringify([system, messages, definitions]))
      usage = addUsage(usage, {
        ...(early ?? { inputTokens: sent() }),
        outputTokens: Math.max(early?.outputTokens ?? 0, estimateTokens(turnText)),
      })
      opts.onUsage?.(usage)
    }
    try {
      for await (const delta of client.stream({
        model: opts.model,
        maxTokens: opts.maxTokens ?? 4096,
        system,
        messages,
        tools: definitions.length > 0 ? definitions : undefined,
        toolNumbers: numbers,
        toolChoice: definitions.length > 0 ? { type: 'auto' } : undefined,
        signal,
        ...modelCallParams(opts),
      })) {
        // A client that is slow to act on its signal does not hold a stopped reply open.
        if (stop?.signal.aborted && delta.type !== 'end') break
        if (delta.type === 'text') {
          turnText += delta.text
          await opts.onDelta(delta.text)
        } else if (delta.type === 'usage') {
          early = delta.usage
        } else if (delta.type === 'end') {
          result = delta.result
        }
      }
    } catch (err) {
      // A request the provider refused outright cost nothing.
      if (!result && (signal?.aborted || early || turnText)) cutOff()
      if (!stop?.signal.aborted || opts.signal?.aborted) throw err
      if (!result) return stopped(turnText)
    }
    if (!result && stop?.signal.aborted) {
      cutOff()
      readerGone()
      return stopped(turnText)
    }
    if (!result)
      throw new AiError('unavailable', client.provider, 'The stream ended without a result')
    usage = addUsage(usage, result.usage)
    opts.onUsage?.(usage)
    const toolUses = toolUsesOf(result.content)

    if (toolUses.length === 0) {
      return {
        text: carried + (turnText || textOf(result.content)),
        toolCalls,
        usage,
        stopReason: result.stopReason,
      }
    }

    if (turnText) {
      await opts.onDelta('\n\n')
      carried += `${turnText}\n\n`
    }
    messages.push({ role: 'assistant', content: result.content })
    const results: ContentBlock[] = []
    // A gated call never runs here: `askApproval` stores it and the person's answer runs it later,
    // outside this turn (or, without it, the tool was withheld above). A tool raising
    // `InterruptRequested` in a chat is a BUG, and `runHandler` turning it into an `isError` result
    // is what we want to see: a visible wrong answer rather than a stream that never terminates.
    for (const block of toolUses) {
      // A reader who left, or a person who stopped the reply, starts no further call.
      readerGone()
      if (await stop?.requested()) return stopped()
      const tool = byName.get(block.name)
      const label = toolCallLabel(tool, block.input)
      await opts.onToolStart?.({
        toolUseId: block.id,
        name: block.name,
        input: block.input,
        ...(label && { label }),
      })
      const parsed = tool?.egressGuard ? tool.schema.safeParse(block.input) : null
      const verdict =
        tool && parsed?.success
          ? judgeEgressCall(tool, parsed.data, () =>
              sourcedUrls(tool, byName, opts.egress ?? {}, transcriptCalls(messages))
            )
          : null
      // A gated call is asked about with its input as the schema parsed it: the person approves
      // the very arguments the handler will run with (an input that does not parse asks nothing,
      // and the handler refuses it as invalid).
      const gated =
        tool && askApproval && callNeedsApproval(tool, block.input)
          ? tool.schema.safeParse(block.input)
          : null
      // Refused by the source rule: a typed result the model reads, the handler never run. A gated
      // call that passes it asks the person, the handler never run either.
      let ran = false
      let outcome: { text: string; isError: boolean }
      if (tool && verdict && !verdict.ok) {
        const text = egressRefusalResult(tool, verdict)
        outcome = await refusedCall(tool, block, { text, isError: false })
      } else if (tool && askApproval && gated?.success) {
        outcome = askedResult(await askApproval({ tool, toolUseId: block.id, input: gated.data }))
      } else {
        const made = await runHandler(tool, block.name, block.input, block.id, {
          surface: 'chat',
          ...(askApproval && { canAsk: true }),
        })
        if (made.isError && cards) made.text += cards.schemaFor(block, messages)
        const input = made.question && tool?.schema.safeParse(block.input)
        ran = !made.question
        outcome =
          tool && askApproval && made.question && input?.success
            ? askedResult(
                await askApproval({
                  tool,
                  toolUseId: block.id,
                  input: input.data,
                  question: made.question,
                })
              )
            : made
      }
      const { text, isError } = outcome
      toolCalls.push({
        id: block.id,
        name: block.name,
        input: block.input,
        result: text,
        isError,
        ...(label && { label }),
      })
      results.push({ type: 'tool_result', toolUseId: block.id, content: text, isError })
      await opts.onToolEnd?.({ toolUseId: block.id, name: block.name, result: text, isError, ran })
    }
    messages.push({ role: 'user', content: results })
  }

  return { text: carried.trimEnd(), toolCalls, usage, stopReason: 'max_turns' }
}
