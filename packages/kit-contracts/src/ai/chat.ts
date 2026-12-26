/**
 * Chat contracts: the persisted `conversations` / `messages` rows and the request bodies.
 * The wire protocol the streaming route speaks is AG-UI and lives in `agui.ts`; this file is the
 * DB-shaped half — `tokenUsageSchema` and `toolCallRecordSchema` are jsonb column types as well as
 * response fields.
 */
import { z } from 'zod'
import { rowVisibilitySchema } from '../org/domain-grants'
import { paginationQuerySchema } from '../pagination'
import { aiProviderSchema } from './config'
import { approvalQuestionSchema, shownApprovalCardSchema } from './internal/approval-card'

const chatRoleSchema = z.enum(['user', 'assistant', 'system', 'tool'])
export type ChatRole = z.infer<typeof chatRoleSchema>

/** Provider-normalised token usage for one generation (cache fields only where the provider reports them). */
export const tokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative().optional(),
  cacheWriteTokens: z.number().int().nonnegative().optional(),
})
export type TokenUsage = z.infer<typeof tokenUsageSchema>

/**
 * `<unit id>.<name>`: a unit's chat card name, its AG-UI CUSTOM event name on the wire. Never
 * `kit.` (the kit's own namespace), always the id of the unit whose tool made it: a plugin's or a
 * domain's (`crm`), or a kit unit's (`kit:integrations`, whose remote MCP tools answer the
 * Connect card).
 */
export const UNIT_CHAT_CARD_RE = /^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?\.[a-z0-9][a-z0-9._-]*$/

/** `null` when `name` is a card name in unit `unitId`'s namespace, else the sentence saying why not. */
export function unitChatCardProblem(unitId: string, name: string): string | null {
  if (name.startsWith('kit.')) return `'${name}' is in the kit's own namespace ('kit.')`
  if (!name.startsWith(`${unitId}.`)) return `'${name}' must start with '${unitId}.'`
  if (name.length > 120 || !UNIT_CHAT_CARD_RE.test(name))
    return `'${name}' must be '${unitId}.' then lower-case letters, digits, '.', '_' or '-'`
  return null
}

/**
 * A card a unit's tool put in a chat turn (`Tool.cards`): sent as the AG-UI event
 * `CUSTOM { name, value }` while streaming and kept on the tool call's record, so a reloaded
 * thread shows it again. `value` is the unit's own shape: its card component narrows it.
 */
export const unitChatCardSchema = z.object({
  name: z.string().regex(UNIT_CHAT_CARD_RE),
  value: z.unknown(),
})
export type UnitChatCard = z.infer<typeof unitChatCardSchema>

/** A tool call the assistant made in a turn, with the result the loop fed back (if any). */
const toolCallRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
  result: z.string().optional(),
  isError: z.boolean().optional(),
  /** The words the person was shown for it (`Tool.label`), when its tool had any. */
  label: z.string().optional(),
  /** The cards its unit's tool made of the result (`Tool.cards`), when it made any. */
  cards: z.array(unitChatCardSchema).optional(),
})
export type ToolCallRecord = z.infer<typeof toolCallRecordSchema>

/** Every unit card a persisted turn's tool calls carry, in call order. Pure. */
export function unitChatCardsFromToolCalls(
  toolCalls: readonly ToolCallRecord[] | null | undefined
): UnitChatCard[] {
  return (toolCalls ?? []).flatMap(call => call.cards ?? [])
}

// ---- A chat about what a page shows ------------------------------------------------------------

/** `<unit id>.<name>`: a kind of thing a chat may be about, as its unit registers it (`chatContexts`). */
export const CHAT_CONTEXT_KIND_RE = /^[a-z][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/

/** Longest ref or hint accepted, in characters of its JSON: it names a thing, it never carries one. */
export const CHAT_CONTEXT_REF_MAX_CHARS = 2_000

const smallObject = z
  .record(z.string(), z.json())
  .refine(value => JSON.stringify(value).length <= CHAT_CONTEXT_REF_MAX_CHARS, {
    message: `At most ${CHAT_CONTEXT_REF_MAX_CHARS} characters`,
  })
  // Postgres stores neither in `jsonb`.
  .refine(value => !/\\u0000|\\ud[89a-f]/.test(JSON.stringify(value).replaceAll('\\\\', '')), {
    message: 'It holds a character that cannot be stored',
  })

/**
 * What a chat on a page is about: its kind and the ref that names the thing (its ids). A thread is
 * opened about it and keeps it for good; no later message, model or tool can change it.
 */
export const chatContextRefSchema = z
  .object({ kind: z.string().max(120).regex(CHAT_CONTEXT_KIND_RE), ref: smallObject })
  .strict()
export type ChatContextRef = z.infer<typeof chatContextRefSchema>

/**
 * What the person is looking at in it as they write (a selected row). It comes from the browser: the
 * unit's schema checks it, the model reads what the unit makes of it as data, and it grants nothing.
 */
export const chatContextHintSchema = smallObject
export type ChatContextHint = z.infer<typeof chatContextHintSchema>

export const conversationSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  userId: z.string().uuid(),
  title: z.string(),
  provider: aiProviderSchema,
  model: z.string(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  lastMessageAt: z.coerce.date().nullable(),
  /**
   * The unit whose chat opened the thread — `core` for the app's own. Always sent; optional so an
   * older server's response and an existing fixture still parse — absent means `core`.
   */
  domain: z.string().optional(),
  /**
   * Who may see the thread beyond the usual rule, stored at creation from its unit's access mode
   * (`@rocketflare/kit-contracts/org/domain-grants`). Optional like `domain`: absent means
   * `tenant`.
   */
  visibility: rowVisibilitySchema.optional(),
  /** The kind of thing the thread is about (`<unit id>.<name>`); null for an ordinary chat. */
  contextKind: z.string().nullish(),
})
export type Conversation = z.infer<typeof conversationSchema>

const messageSchema = z.object({
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  role: chatRoleSchema,
  content: z.string(),
  toolCalls: z.array(toolCallRecordSchema).nullable().optional(),
  usage: tokenUsageSchema.nullable().optional(),
  /** What answered this turn. Null on a user row, and on assistant rows written before 0.2. */
  provider: aiProviderSchema.nullable().optional(),
  model: z.string().nullable().optional(),
  /**
   * Set on a reply that ended before the assistant was done: `max_turns` (it reached the most steps
   * one reply may take) or `stopped` (the person stopped it). Null on any other.
   */
  stopReason: z.string().nullish(),
  createdAt: z.coerce.date(),
})
export type Message = z.infer<typeof messageSchema>

export const conversationWithMessagesSchema = conversationSchema.extend({
  messages: z.array(messageSchema),
})
export type ConversationWithMessages = z.infer<typeof conversationWithMessagesSchema>

/** `POST /api/chat/conversations` — title is optional; the first user message titles it otherwise. */
export const createConversationRequestSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  /** Opens the thread about this, for good: every turn is told what it is, and has its tools alone. */
  context: chatContextRefSchema.optional(),
})
export type CreateConversationRequest = z.infer<typeof createConversationRequestSchema>

/** Longest user turn accepted (characters). */
export const MAX_MESSAGE_LENGTH = 32_000

/**
 * The person's time zone (`Europe/Amsterdam`), sent by the browser with a message and with a
 * continuation, so the assistant knows what day it is for them. Absent or unknown: the
 * organisation's own setting.
 */
export const CHAT_TIME_ZONE_HEADER = 'X-Time-Zone'

export const sendMessageRequestSchema = z.object({
  content: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
})
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>

/** A message on a thread about a thing (`contextKind`), with what the person is looking at in it now. */
export const sendPageChatMessageRequestSchema = sendMessageRequestSchema.extend({
  hint: chatContextHintSchema.optional(),
})
export type SendPageChatMessageRequest = z.infer<typeof sendPageChatMessageRequestSchema>

/** `POST /api/chat/contexts/open`: what is this chat about, and is there a thread about it already. */
export const openChatContextRequestSchema = z.object({ context: chatContextRefSchema }).strict()
export type OpenChatContextRequest = z.infer<typeof openChatContextRequestSchema>

export const openChatContextResponseSchema = z.object({
  /** What it is about, in the unit's words ("Acme Ltd"). */
  title: z.string(),
  /** The caller's latest thread about it; null when they have none yet. */
  conversation: conversationSchema.nullable(),
  /** False when chat's tools are switched off here (`CHAT_KNOWLEDGE_TOOLS`): it can only talk. */
  tools: z.boolean(),
})
export type OpenChatContextResponse = z.infer<typeof openChatContextResponseSchema>

/** `POST /api/chat/conversations/:id/stop`: the reply to stop, by its `assistantMessageId`. */
export const stopChatReplyRequestSchema = z.object({ messageId: z.string().uuid() }).strict()
export type StopChatReplyRequest = z.infer<typeof stopChatReplyRequestSchema>

/**
 * `ended`: the reply is over, and no tool call of it can still run. False when the server could not
 * tell in time (a call is still under way, or what ran it died).
 */
export const stopChatReplyResponseSchema = z.object({ ended: z.boolean() })
export type StopChatReplyResponse = z.infer<typeof stopChatReplyResponseSchema>

export const conversationListQuerySchema = paginationQuerySchema
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>

/** Auto-title = first user message, trimmed to this many characters. */
export const CONVERSATION_TITLE_LENGTH = 60

/**
 * Model turns a chat reply may spend calling tools. Deliberately far below `AGENT_MAX_TURNS` (30):
 * that is a budget for a Workflow step with a ten-minute timeout, while a chat turn is interactive
 * and shares the Worker's CPU and subrequest budget with the request that opened it.
 */
export const CHAT_MAX_TOOL_TURNS = 6

/** The most model turns a unit's chat context may ask for (`defineChatContext`'s `maxTurns`). */
export const CHAT_CONTEXT_MAX_TOOL_TURNS = 20

/** Why a chat context cannot be used, or null: `defineChatContext` throws it. */
export function chatContextProblem(kind: string, maxTurns: number | undefined): string | null {
  if (kind.length > 120 || !CHAT_CONTEXT_KIND_RE.test(kind))
    return `'${kind}' must be '<unit id>.<name>' in lower-case letters, digits and '-'`
  if (
    maxTurns !== undefined &&
    !(Number.isInteger(maxTurns) && maxTurns >= 1 && maxTurns <= CHAT_CONTEXT_MAX_TOOL_TURNS)
  )
    return `'${kind}' asks for ${maxTurns} turns: a whole number from 1 to ${CHAT_CONTEXT_MAX_TOOL_TURNS}`
  return null
}

/**
 * Hard backstop on how many stored messages a turn may replay. The REAL budget is a character one
 * (`CHAT_HISTORY_MAX_CHARS`, a `[vars]` knob, because the right value tracks the model's context
 * window and the tenant chooses the model): 40 messages of pasted documents is 1.28M characters at
 * the per-message cap, which no model accepts. This count only stops an absurd number of tiny
 * messages; it is not what keeps a thread inside its window.
 */
export const CHAT_HISTORY_MAX_MESSAGES = 40

/**
 * The rolling summary of everything trimmed out of the window (`conversations.summary`). Bounded
 * because it is prepended to EVERY subsequent turn: an unbounded summary is just a slower version
 * of the problem it solves.
 */
export const CHAT_SUMMARY_MAX_CHARS = 2_000

/**
 * Don't spend a model call summarising less than this much dropped text. Compaction folds the
 * previous summary in, so it runs repeatedly over a long thread; this is what stops it running on
 * every single turn once the window is full.
 */
export const CHAT_COMPACTION_MIN_CHARS = 2_000

// ---- Conversation stats (the chat inspector) -------------------------------------------------
//
// `GET /api/chat/conversations/:id/stats`, admin+ (`manage AiConfig`) on top of the same ownership
// filter as the thread itself. It answers "what is actually going on behind this chat": which model
// will answer next and which have answered, how much of the history budget the next turn will
// spend, what fell out of it, and what the thread has cost. Everything here is DERIVED — from the
// stored rows, the config and the price table — so it is safe to recompute per request and there is
// no state to keep in step.

/** One model's share of a thread. A thread is not pinned to a model, so there may be several. */
const conversationModelUsageSchema = z.object({
  provider: aiProviderSchema.nullable(),
  model: z.string().nullable(),
  turns: z.number().int().nonnegative(),
  usage: tokenUsageSchema,
  /** Null when the price table does not know the model — never a guess. */
  costMicrocents: z.number().nullable(),
})
export type ConversationModelUsage = z.infer<typeof conversationModelUsageSchema>

/**
 * What the NEXT turn will send: the window that fits the character budget, and the older prefix
 * that does not. `summarisedChars` is the part of that prefix already folded into the summary.
 */
const conversationContextStatsSchema = z.object({
  budgetChars: z.number().int().nonnegative(),
  windowChars: z.number().int().nonnegative(),
  windowMessages: z.number().int().nonnegative(),
  droppedMessages: z.number().int().nonnegative(),
  droppedChars: z.number().int().nonnegative(),
  /**
   * Characters that still fit before the OLDEST turns start falling out of the window. Zero means
   * the thread is already trimming — this is the honest answer to "how close am I?", and it moves
   * with what you type, not with a message count.
   */
  headroomChars: z.number().int().nonnegative(),
  /**
   * Where the next turn's prompt actually goes, in characters. These five are disjoint and sum to
   * `totalChars` — the point of the panel is that "my context is full" usually has a cause, and it
   * is often not the conversation: three tool schemas and a system prompt are sent on EVERY turn
   * whether or not they are used.
   */
  composition: z.object({
    /** The `chat` prompt — the cacheable, stable half. */
    systemPrompt: z.number().int().nonnegative(),
    /** The rolling summary, replayed as the system prompt's volatile half. 0 when there is none. */
    summary: z.number().int().nonnegative(),
    /** The JSON Schemas of the knowledge tools, re-sent every turn. 0 when tools are off. */
    toolSchemas: z.number().int().nonnegative(),
    userMessages: z.number().int().nonnegative(),
    assistantMessages: z.number().int().nonnegative(),
  }),
  /** Everything the next turn sends, summary and tool schemas included — not just the transcript. */
  totalChars: z.number().int().nonnegative(),
  /** Characters per token assumed everywhere — the estimate's denominator, stated. */
  charsPerToken: z.number().int().positive(),
})
export type ConversationContextStats = z.infer<typeof conversationContextStatsSchema>

/** The rolling summary and how far it reaches — the visible half of "has this compacted?". */
const conversationCompactionStatsSchema = z.object({
  summary: z.string().nullable(),
  summarisedThroughId: z.string().uuid().nullable(),
  /** Messages outside the window that the summary does NOT yet cover (a job is owed, or running). */
  pendingMessages: z.number().int().nonnegative(),
  /**
   * Characters of that uncovered material. The summariser is a model call, so it deliberately
   * waits until there is at least `minChars` of it — `minChars - pendingChars` is how far the
   * thread is from its NEXT summary, once it has started trimming at all.
   */
  pendingChars: z.number().int().nonnegative(),
  minChars: z.number().int().nonnegative(),
  maxSummaryChars: z.number().int().nonnegative(),
  /** Messages the existing summary covers, or 0 when there is none. */
  summarisedMessages: z.number().int().nonnegative(),
})
export type ConversationCompactionStats = z.infer<typeof conversationCompactionStatsSchema>

export const conversationStatsSchema = z.object({
  conversationId: z.string().uuid(),
  /** What will answer the NEXT turn, re-resolved now — not what the row was created with. */
  next: z.object({
    ready: z.boolean(),
    provider: aiProviderSchema.nullable(),
    model: z.string().nullable(),
    source: z.enum(['agent', 'tenant', 'platform', 'none']),
    maxOutputTokens: z.number().int().positive().nullable(),
    knowledgeTools: z.array(z.string()),
    maxToolTurns: z.number().int().nonnegative(),
  }),
  context: conversationContextStatsSchema,
  compaction: conversationCompactionStatsSchema,
  turns: z.object({
    user: z.number().int().nonnegative(),
    assistant: z.number().int().nonnegative(),
    toolCalls: z.number().int().nonnegative(),
  }),
  usage: tokenUsageSchema,
  /** Summed from what IS priced; `unpricedTurns` says how much of the thread it leaves out. */
  costMicrocents: z.number().nullable(),
  unpricedTurns: z.number().int().nonnegative(),
  byModel: z.array(conversationModelUsageSchema),
})
export type ConversationStats = z.infer<typeof conversationStatsSchema>

/** `POST /api/chat/conversations/:id/compact` — what was queued, so the panel can say so. */
export const compactConversationResponseSchema = z.object({
  conversationId: z.string().uuid(),
  pendingMessages: z.number().int().positive(),
  pendingChars: z.number().int().nonnegative(),
})
export type CompactConversationResponse = z.infer<typeof compactConversationResponseSchema>

// ---- A person approves a tool call in chat --------------------------------------------------------

/**
 * The statuses a chat approval moves through — the agent runs' asks' own
 * (`AGENT_INTERRUPT_STATUSES`): `pending` → `resolved` (approved, and the call ran) | `cancelled`
 * (the person declined) | `expired` (its time ran out, or the person wrote again first). A refusal
 * is a status, never an `approved` boolean.
 */
export const CHAT_APPROVAL_STATUSES = ['pending', 'resolved', 'cancelled', 'expired'] as const
export const chatApprovalStatusSchema = z.enum(CHAT_APPROVAL_STATUSES)
export type ChatApprovalStatus = z.infer<typeof chatApprovalStatusSchema>

/**
 * The card a gated tool call makes in chat: `<unit id>.approve-tool-call`, in the namespace of the
 * unit whose tool asked (`core` for an app's own tool). The kit's chat renders it for every unit,
 * so a unit registers nothing. Its value names the ask only: what it shows is read from the server.
 */
export const CHAT_APPROVAL_CARD = 'approve-tool-call'
export const chatApprovalCardValueSchema = z.object({ approvalId: z.string().uuid() })
export type ChatApprovalCardValue = z.infer<typeof chatApprovalCardValueSchema>

/** One line of what a call will send, for the person to read before approving. */
const chatApprovalFieldSchema = z.object({
  /** The input's own key (`title`), as written. */
  label: z.string(),
  /** Its value, as text, capped; a value under a secret-looking key is never shown. */
  value: z.string(),
})

/** `GET /api/chat/conversations/:id/approvals/:approvalId`: one ask, as its card shows it. */
export const chatApprovalSchema = z.object({
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  /** The model's id for the call it gates. */
  toolCallId: z.string(),
  toolName: z.string(),
  /** The AG-UI `Interrupt.reason` (`tool_call`), from `aguiReasonFor`. */
  reason: z.string(),
  /** The tool's `approvalMessage`, else its `label`, else a sentence naming it. */
  message: z.string(),
  /** What will be sent: every field of the input the call runs with, each value readable and capped. */
  fields: z.array(chatApprovalFieldSchema),
  /** Fields left out of `fields`: always 0, since every field is listed. Kept so a reader still parses. */
  moreFields: z.number().int().nonnegative(),
  /**
   * The card the tool wrote (`Tool.approvalCard`): shown instead of `message` and `fields`. Null when
   * it writes none.
   */
  card: shownApprovalCardSchema.nullish(),
  /**
   * What the service behind the tool asks before it acts: shown instead of `card`, and answered with
   * one of its `choices`. An approved ask may come back `pending` with one.
   */
  question: approvalQuestionSchema.nullish(),
  /**
   * Names `card`, or `question`, as it stands here. Approving sends it back, as proof that it was
   * shown. Null when there is neither.
   */
  cardDigest: z.string().nullish(),
  /** `expired` once `expiresAt` passed or the person wrote again, though the row still says `pending`. */
  status: chatApprovalStatusSchema,
  /** Set once approved: did the call it ran answer an error. */
  failed: z.boolean().nullable(),
  /**
   * Set once approved: the result's own short summary (a JSON result's `summary`, else its first
   * line), or what went wrong when it failed, capped. Null when the result said nothing short.
   */
  outcome: z.string().nullable(),
  expiresAt: z.coerce.date(),
  answeredAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
})
export type ChatApproval = z.infer<typeof chatApprovalSchema>

/**
 * `POST /api/chat/conversations/:id/approvals/:approvalId`: the person's answer, in AG-UI's
 * vocabulary — `resolved` runs the call they were shown, `cancelled` declines it. Nothing else:
 * the input that runs is the one stored with the ask, never one sent here.
 */
export const answerChatApprovalRequestSchema = z
  .object({
    status: z.enum(['resolved', 'cancelled']),
    /**
     * The `cardDigest` read with the card the person was shown. Approving an ask that has a card
     * without it, or with another, is 409 `approval_unavailable` (`card_not_shown`).
     */
    cardDigest: z.string().max(200).optional(),
    /** The `value` of the choice picked, for an ask with a `question`: required there. */
    choice: z.string().max(200).optional(),
  })
  .strict()
export type AnswerChatApprovalRequest = z.infer<typeof answerChatApprovalRequestSchema>
