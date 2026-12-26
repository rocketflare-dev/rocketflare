/**
 * Chat's half of asking a person about a tool call: the ask a turn stores (`askChatApproval`), the
 * card it shows, what the model reads while it waits, and what the person is shown of the input.
 * The answer, which runs the call, is kit-agents' (`@rocketflare/kit-agents/interrupts/chat-approvals`):
 * it writes the audit row, which lives there.
 */
import {
  CHAT_APPROVAL_CARD,
  type ChatApproval,
  type ChatApprovalCardValue,
  type ChatContextRef,
  type UnitChatCard,
} from '@rocketflare/kit-contracts/ai/chat'
import { aguiReasonFor } from '@rocketflare/kit-contracts/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { ConflictError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { and, eq, gt, inArray, isNull } from 'drizzle-orm'
import type { AiDatabase } from '../../internal/database'
import { redactForReader } from '../../models/internal/errors'
import type { Tool } from '../../tool-loop/agent-loop'
import type { ToolQuestion } from '../../tool-loop/internal/question'
import { cutText, withoutNotice } from '../../tool-loop/internal/untrusted'
import { toolCallLabel } from '../../tool-loop/tool-label'
import { messages } from '../tables/messages'
import { type ChatToolApprovalRow, chatToolApprovals } from '../tables/tool-approvals'
import { asStoredJson, jsonDigest, type MadeCard, plainText } from './approval-card'

/**
 * The digest an ask keeps of what it is for: the call's input and, in a chat on a page, the thing the
 * chat is about.
 */
export const approvalInputDigest = (input: unknown, about?: ChatContextRef | null) =>
  jsonDigest(about ? { input, about } : input)

/** What the person is asked: the tool's own question, else its words for the call, else its name. */
export function approvalMessageOf(
  tool: Pick<Tool, 'name' | 'approvalMessage' | 'label' | 'schema'>,
  input: unknown
): string {
  return tool.approvalMessage?.trim() || toolCallLabel(tool, input) || `Run ${tool.name}?`
}

/** The model's result for a call that is waiting on a person. */
export function awaitingApprovalResult(toolName: string, asked = false): string {
  return JSON.stringify({
    status: 'awaiting_approval',
    tool: toolName,
    hint: asked
      ? 'The service asks the person to confirm this call, with its own question and buttons under your answer. Nothing was done yet. Say it is waiting for their answer there, without naming a button, and do not call it again; once they answer, its outcome reaches you and you go on from it.'
      : 'The person was asked to approve this call, with Approve and Cancel under your answer. It has not run. Tell them it is waiting for their approval, and do not call it again; once they answer, its outcome reaches you and you go on from it.',
  })
}

/** The card a gated call shows: in its unit's namespace, naming only the ask. */
export function approvalCard(unit: string, approvalId: string): UnitChatCard {
  const value: ChatApprovalCardValue = { approvalId }
  return { name: `${unit}.${CHAT_APPROVAL_CARD}`, value }
}

/**
 * Store a gated call as a pending ask, in the person's own conversation, for `ttlSeconds`. The
 * model's call id makes it idempotent: the same call asked twice is one row while it waits. A
 * provider that uses an id again, for another call or after the answer, gets a new ask. `input` is the call's
 * input as the tool's schema parsed it (`ChatApprovalAsk`): the row stores, digests and shows that
 * value, and the answer runs it.
 */
export async function askChatApproval(
  db: AiDatabase,
  ask: {
    tenantId: string
    conversationId: string
    requestedByUserId: string
    tool: Tool
    unit: string
    toolCallId: string
    input: unknown
    /** What `makeApprovalCard` answered for this input: a tool with a card asked without it never runs. */
    card?: MadeCard | null
    /** What the tool's service asks, for a call that was made and stopped there. */
    question?: ToolQuestion
    /** What the conversation is about, when it is about something (`contextOf`). */
    about?: ChatContextRef | null
    ttlSeconds: number
  }
): Promise<ChatToolApprovalRow> {
  const input = asStoredJson(ask.input ?? {})
  const values = {
    tenantId: ask.tenantId,
    conversationId: ask.conversationId,
    requestedByUserId: ask.requestedByUserId,
    toolCallId: ask.toolCallId,
    toolName: ask.tool.name,
    unit: ask.unit,
    reason: aguiReasonFor('approval', ask.toolCallId),
    message: approvalMessageOf(ask.tool, ask.input),
    input,
    inputDigest: await approvalInputDigest(input, ask.about),
    card: ask.card?.card ?? null,
    cardState: ask.card?.stateDigest ?? null,
    question: ask.question?.shown ?? null,
    questionResume: ask.question?.resume ?? null,
    expiresAt: new Date(Date.now() + ask.ttlSeconds * 1000),
  }
  const [row] = await db.insert(chatToolApprovals).values(values).onConflictDoNothing().returning()
  if (row) return row
  const [existing] = await db
    .select()
    .from(chatToolApprovals)
    .where(
      and(
        eq(chatToolApprovals.tenantId, ask.tenantId),
        eq(chatToolApprovals.conversationId, ask.conversationId),
        eq(chatToolApprovals.toolCallId, ask.toolCallId)
      )
    )
  if (!existing) throw new Error('chat_tool_approvals: insert returned no row')
  const same =
    existing.status === 'pending' &&
    existing.expiresAt.getTime() > Date.now() &&
    existing.toolName === values.toolName &&
    existing.inputDigest === values.inputDigest &&
    existing.cardState === values.cardState &&
    // A service's question is answered once, for the call that got it: never an earlier row's.
    !existing.question &&
    !values.question &&
    !(await wroteSince(db, existing))
  if (same) return existing
  const toolCallId = `${ask.toolCallId}:${crypto.randomUUID()}`
  const [again] = await db
    .insert(chatToolApprovals)
    .values({ ...values, toolCallId })
    .returning()
  if (!again) throw new Error('chat_tool_approvals: insert returned no row')
  return again
}

/** Did the person write in the conversation after the ask? Then it is over. */
async function wroteSince(db: AiDatabase, ask: ChatToolApprovalRow): Promise<boolean> {
  const [later] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.tenantId, ask.tenantId),
        eq(messages.conversationId, ask.conversationId),
        eq(messages.role, 'user'),
        gt(messages.createdAt, ask.createdAt)
      )
    )
    .limit(1)
  return later !== undefined
}

/** Names what the person was shown to answer: the service's question, else the tool's card. */
export async function shownDigest(
  row: Pick<ChatToolApprovalRow, 'card' | 'question' | 'questionResume'>
): Promise<string | null> {
  if (row.question) return jsonDigest([row.question, row.questionResume])
  return row.card && jsonDigest(row.card)
}

/** The characters of one value a card shows. */
export const APPROVAL_MAX_VALUE_CHARS = 280

/** A key whose value is never shown, whatever it holds. */
const SECRET_KEY =
  /pass(word)?|secret|token|api[-_]?key|authori[sz]ation|credential|cookie|private/i

/**
 * What the person reads of the input: EVERY top-level field the call runs with, as text, each
 * value capped, a secret-looking key shown as hidden and a secret-looking value redacted. No field
 * is left out: the stored input is the schema's output, so its fields are the tool's own. Pure.
 */
export function approvalFields(input: unknown): Pick<ChatApproval, 'fields' | 'moreFields'> {
  const entries =
    input && typeof input === 'object' && !Array.isArray(input)
      ? Object.entries(input as Record<string, unknown>)
      : [['input', input] as const]
  const fields = entries.map(([label, value]) => ({
    label: plainText(String(label)).text,
    value: SECRET_KEY.test(String(label)) ? '(hidden)' : readable(value),
  }))
  return { fields, moreFields: 0 }
}

function readable(value: unknown): string {
  const text =
    typeof value === 'string' ? value : value === undefined ? '' : (JSON.stringify(value) ?? '')
  const safe = plainText(redactForReader(text)).text
  return safe.length > APPROVAL_MAX_VALUE_CHARS
    ? `${cutText(safe, APPROVAL_MAX_VALUE_CHARS)}…`
    : safe
}

/** The characters of an outcome the card shows. */
export const APPROVAL_OUTCOME_MAX_CHARS = 140

/**
 * What an approved call's card says happened: the result's own `summary` when it is JSON that
 * carries one (a unit tool's convention), else the first non-empty line of a plain-text result (or,
 * for a failure, of the error), redacted and capped. Null when the result says nothing short (JSON
 * without a summary, or nothing at all). Pure.
 */
export function approvalOutcomeSummary(answer: string, isError: boolean): string | null {
  const result = withoutNotice(answer)
  let line: string | undefined
  try {
    const parsed: unknown = JSON.parse(result)
    if (parsed && typeof parsed === 'object') {
      const { summary, error, message } = parsed as Record<string, unknown>
      line = [summary, ...(isError ? [error, message] : [])].find(
        (v): v is string => typeof v === 'string' && v.trim().length > 0
      )
    } else if (typeof parsed === 'string') {
      line = parsed
    }
  } catch {
    // JSON cut short says nothing to a person.
    line = /^\s*[{[]\s*(\n|")/.test(result) ? undefined : result
  }
  const first = line
    ?.split('\n')
    .map(l => l.trim())
    .find(Boolean)
  if (!first) return null
  const safe = redactForReader(first)
  return safe.length > APPROVAL_OUTCOME_MAX_CHARS
    ? `${cutText(safe, APPROVAL_OUTCOME_MAX_CHARS - 1)}…`
    : safe
}

/** Why the assistant may not go on from an answer: `details.reason` of the 409. */
export type ApprovalContinuationRefusal = 'not_answered' | 'no_outcome' | 'continued' | 'moved_on'

export function notContinuable(reason: ApprovalContinuationRefusal): ConflictError {
  const message =
    reason === 'not_answered'
      ? 'This has not been answered yet.'
      : reason === 'no_outcome'
        ? 'This was approved, but its result is not known, so the assistant cannot go on from it.'
        : reason === 'continued'
          ? 'The assistant already went on from this answer.'
          : 'The conversation has moved on since this was answered.'
  return new ConflictError(message, ERROR_CODES.approvalNotContinuable, { reason })
}

/**
 * The caller's own answered ask, for a continuation turn to go on from: on this conversation (the
 * caller's own, checked by the caller), in this tenant, put to them → else 404; approved or declined
 * (`resolved` or `cancelled`, answered) → else 409 `not_answered`; an approved one with its outcome →
 * else 409 `no_outcome` (it still runs, or what ran it died); never continued → else 409 `continued`. Reads only: the claim is {@link claimApprovalContinuation}, after every other check.
 */
export async function continuableApproval(
  db: AiDatabase,
  scope: { tenantId: string; conversationId: string; userId: string },
  approvalId: string
): Promise<ChatToolApprovalRow> {
  const [row] = await db
    .select()
    .from(chatToolApprovals)
    .where(
      and(
        eq(chatToolApprovals.id, approvalId),
        eq(chatToolApprovals.tenantId, scope.tenantId),
        eq(chatToolApprovals.conversationId, scope.conversationId),
        eq(chatToolApprovals.requestedByUserId, scope.userId)
      )
    )
  if (!row) throw new NotFoundError('Approval not found')
  if (!CONTINUABLE.includes(row.status) || !row.answeredAt) throw notContinuable('not_answered')
  if (row.continuedAt) throw notContinuable('continued')
  if (awaitsOutcome(row)) throw notContinuable('no_outcome')
  return row
}

const awaitsOutcome = (row: Pick<ChatToolApprovalRow, 'status' | 'failed'>) =>
  row.status === 'resolved' && row.failed === null

/** The conversation's approved calls whose outcome never came, or has not yet. */
export function unknownOutcomes(
  db: AiDatabase,
  scope: { tenantId: string; conversationId: string }
): Promise<Pick<ChatToolApprovalRow, 'toolCallId' | 'toolName' | 'message'>[]> {
  const { toolCallId, toolName, message } = chatToolApprovals
  return db
    .select({ toolCallId, toolName, message })
    .from(chatToolApprovals)
    .where(
      and(
        eq(chatToolApprovals.tenantId, scope.tenantId),
        eq(chatToolApprovals.conversationId, scope.conversationId),
        eq(chatToolApprovals.status, 'resolved'),
        isNull(chatToolApprovals.failed)
      )
    )
}

const CONTINUABLE: readonly ChatToolApprovalRow['status'][] = ['resolved', 'cancelled']

/**
 * ONE compare-and-set on `continuedAt` being null: of two continues at once, one streams and the
 * other is 409 `continued`.
 */
export async function claimApprovalContinuation(
  db: AiDatabase,
  row: Pick<ChatToolApprovalRow, 'id' | 'tenantId' | 'conversationId' | 'requestedByUserId'>
): Promise<void> {
  const [claimed] = await db
    .update(chatToolApprovals)
    .set({ continuedAt: new Date() })
    .where(
      and(
        eq(chatToolApprovals.id, row.id),
        eq(chatToolApprovals.tenantId, row.tenantId),
        eq(chatToolApprovals.conversationId, row.conversationId),
        eq(chatToolApprovals.requestedByUserId, row.requestedByUserId),
        inArray(chatToolApprovals.status, [...CONTINUABLE]),
        isNull(chatToolApprovals.continuedAt)
      )
    )
    .returning({ id: chatToolApprovals.id })
  if (!claimed) throw notContinuable('continued')
}
