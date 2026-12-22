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
  type UnitChatCard,
} from '@rocketflare/kit-contracts/ai/chat'
import { aguiReasonFor } from '@rocketflare/kit-contracts/ai/interrupts'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { stableStringify } from '@rocketflare/kit-core/crypto/internal/stable-stringify'
import { and, eq } from 'drizzle-orm'
import type { AiDatabase } from '../../internal/database'
import { redactSecrets } from '../../models/internal/errors'
import type { Tool } from '../../tool-loop/agent-loop'
import { type ChatToolApprovalRow, chatToolApprovals } from '../tables/tool-approvals'

/** `sha256:<hex>` over the canonical JSON of a call's input: equal inputs, equal digests. */
export async function approvalInputDigest(input: unknown): Promise<string> {
  const canonical = stableStringify(JSON.parse(JSON.stringify(input ?? null)))
  return `sha256:${await hashToken(canonical)}`
}

/** What the person is asked: the tool's own question, else its words for the call, else its name. */
export function approvalMessageOf(tool: Pick<Tool, 'name' | 'approvalMessage' | 'label'>): string {
  return tool.approvalMessage?.trim() || tool.label?.trim() || `Run ${tool.name}?`
}

/** The model's result for a call that is waiting on a person. */
export function awaitingApprovalResult(toolName: string): string {
  return JSON.stringify({
    status: 'awaiting_approval',
    tool: toolName,
    hint: 'The person was asked to approve this call, with Approve and Cancel under your answer. It has not run. Tell them it is waiting for their approval, and do not call it again; their answer reaches you with their next message.',
  })
}

/** The card a gated call shows: in its unit's namespace, naming only the ask. */
export function approvalCard(unit: string, approvalId: string): UnitChatCard {
  const value: ChatApprovalCardValue = { approvalId }
  return { name: `${unit}.${CHAT_APPROVAL_CARD}`, value }
}

/**
 * Store a gated call as a pending ask, in the person's own conversation, for `ttlSeconds`. The
 * model's call id makes it idempotent: the same call asked twice is one row.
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
    ttlSeconds: number
  }
): Promise<ChatToolApprovalRow> {
  const values = {
    tenantId: ask.tenantId,
    conversationId: ask.conversationId,
    requestedByUserId: ask.requestedByUserId,
    toolCallId: ask.toolCallId,
    toolName: ask.tool.name,
    unit: ask.unit,
    reason: aguiReasonFor('approval', ask.toolCallId),
    message: approvalMessageOf(ask.tool),
    input: ask.input ?? {},
    inputDigest: await approvalInputDigest(ask.input ?? {}),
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
  return existing
}

/** The most input fields a card lists, and the characters of one value. */
export const APPROVAL_MAX_FIELDS = 12
export const APPROVAL_MAX_VALUE_CHARS = 280

/** A key whose value is never shown, whatever it holds. */
const SECRET_KEY =
  /pass(word)?|secret|token|api[-_]?key|authori[sz]ation|credential|cookie|private/i

/**
 * What the person reads of the input: each top-level field as text, capped, a secret-looking key
 * shown as hidden and a secret-looking value redacted. Pure.
 */
export function approvalFields(input: unknown): Pick<ChatApproval, 'fields' | 'moreFields'> {
  const entries =
    input && typeof input === 'object' && !Array.isArray(input)
      ? Object.entries(input as Record<string, unknown>)
      : [['input', input] as const]
  const fields = entries.slice(0, APPROVAL_MAX_FIELDS).map(([label, value]) => ({
    label: String(label),
    value: SECRET_KEY.test(String(label)) ? '(hidden)' : readable(value),
  }))
  return { fields, moreFields: Math.max(0, entries.length - APPROVAL_MAX_FIELDS) }
}

function readable(value: unknown): string {
  const text =
    typeof value === 'string' ? value : value === undefined ? '' : (JSON.stringify(value) ?? '')
  const safe = redactSecrets(text)
  return safe.length > APPROVAL_MAX_VALUE_CHARS
    ? `${safe.slice(0, APPROVAL_MAX_VALUE_CHARS)}…`
    : safe
}
