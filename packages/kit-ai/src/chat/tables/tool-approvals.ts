/**
 * `chat_tool_approvals` — one row per tool call chat asked a person to approve. A gated tool
 * (`Tool.requiresApproval`, or `requiresApprovalWhen` answering yes) never runs inside a chat turn:
 * the turn stores the call here, shows the person a card, and tells the model it is waiting. The
 * person's Approve runs it later, through `answerChatApproval` (`@rocketflare/kit-agents/interrupts/chat-approvals`).
 *
 * The agent runs' asks (`agent_run_interrupts`) are the model, in vocabulary and in rules: the
 * statuses are theirs, `reason` is `aguiReasonFor`'s, and every answer is ONE compare-and-set on
 * `pending`, so two answers at once are one 200 and one 409 and the call runs at most once. A
 * sibling table rather than a nullable column there, because chat's turn (kit-ai) writes the ask
 * and a lower package may not import kit-agents' table.
 *
 * - **The input is the one asked about.** `input` is stored with `inputDigest` (sha256 over its
 *   canonical JSON); the answer runs this input, never one a request carries, and refuses a row
 *   whose input no longer matches its digest.
 * - **Only the person asked may answer**, in their own conversation (`requestedByUserId`, and the
 *   conversation's owner, both checked), in this tenant, before `expiresAt` and before they wrote
 *   again (a later user message makes it `expired`).
 * - Approving never trusts what was offered then: the tool is rebuilt for the person and checked
 *   again as chat offers it now.
 * - Where the tool writes its own card, approving works it out again, and one that would now read
 *   differently (or was made from another `cardState`) runs nothing.
 * - Once answered, the assistant goes on from it once (`continuedAt`), reading the outcome the
 *   answer appended to the thread; it never runs the call again.
 */

import { CHAT_APPROVAL_STATUSES } from '@rocketflare/kit-contracts/ai/chat'
import type {
  ApprovalQuestion,
  ShownApprovalCard,
} from '@rocketflare/kit-contracts/ai/internal/approval-card'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { conversations } from './conversations'

export const chatToolApprovals = pgTable(
  'chat_tool_approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** The person chatting, who was asked: the only one who may answer. */
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The model's id for the call. With the conversation, the idempotency of the ask. */
    toolCallId: text('tool_call_id').notNull(),
    toolName: text('tool_name').notNull(),
    /** The unit that contributed the tool (`core` for an app's own): the card's namespace. */
    unit: text('unit').notNull(),
    /** The AG-UI reason, from `aguiReasonFor('approval', toolCallId)`: `tool_call`. */
    reason: text('reason').notNull(),
    /** What the person is asked: the tool's `approvalMessage`, else its `label`. */
    message: text('message').notNull(),
    /**
     * The call's input as the tool's schema parsed it, in its stored JSON form: what the card
     * shows, field for field, and exactly what runs once approved.
     */
    input: jsonb('input').notNull(),
    /** `sha256:<hex>` over `input`'s canonical JSON, checked before the call runs. */
    inputDigest: text('input_digest').notNull(),
    /** The card the tool wrote (`Tool.approvalCard`), as the person was shown it; null for none. */
    card: jsonb('card').$type<ShownApprovalCard>(),
    /** The digest of its state and of the card before its text was made plain. Approving compares both. */
    cardState: text('card_state'),
    /**
     * What the tool's service asks before it acts (MCP elicitation), as the person is shown it. Set
     * when the ask is made, or when the approved call came back with it: the row is then `pending` again.
     */
    question: jsonb('question').$type<ApprovalQuestion>(),
    /** What the tool needs to send the call again with the answer. The server's only: never shown. */
    questionResume: jsonb('question_resume'),
    /** `pending` → `resolved` | `cancelled` | `expired`. Only `pending` is writable. */
    status: text('status', { enum: CHAT_APPROVAL_STATUSES }).notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    answeredByUserId: uuid('answered_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** Set once the approved call ran: did it answer an error. */
    failed: boolean('failed'),
    /**
     * Set once the approved call ran: the result's own short summary (a JSON result's `summary`,
     * else its first line), or what went wrong, capped. What the card says happened.
     */
    outcome: text('outcome'),
    /**
     * When the assistant went on from the answer by itself (`prepareChatTurn`'s `afterApprovalId`).
     * Claimed by ONE compare-and-set on null, so an answer is continued at most once.
     */
    continuedAt: timestamp('continued_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('chat_tool_approvals_conversation_call_idx').on(
      table.conversationId,
      table.toolCallId
    ),
    index('chat_tool_approvals_tenant_conversation_idx').on(
      table.tenantId,
      table.conversationId,
      table.status
    ),
    tenantIsolation('chat_tool_approvals'),
  ]
)

export type ChatToolApprovalRow = typeof chatToolApprovals.$inferSelect
export type NewChatToolApprovalRow = typeof chatToolApprovals.$inferInsert
