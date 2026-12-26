/**
 * `agent_run_interrupts` — the questions an agent run asks a person, and the answers.
 *
 * Four properties here are load-bearing, and every one of them is a database constraint rather
 * than a convention:
 *
 * - **`requestInterrupt` is create-or-read on `(run_id, key)`.** A retried or resumed `execute`
 *   step re-enters the agent's `run()` from the TOP and asks again; the unique index is what makes
 *   the second ask find the first ask's ANSWER instead of opening a question nobody will ever see.
 *   It is the same shape as `runOnce`, for the same reason.
 * - **`resolveInterrupt` is ONE compare-and-set on `status = 'pending'`.** That is what makes "two
 *   people answer at once → one 200, one 409, one side effect" true. A read-then-write would give
 *   two 200s and two answers.
 * - **A rejection is `status = 'cancelled'`, never an `approved` boolean** — AG-UI's own
 *   `ResumeEntry` vocabulary. What a rejection MEANS is `rejectionFor(spec)`, resolved in one place.
 * - **`reason` is only ever written by `aguiReasonFor`.** It is a stored column, and two call sites
 *   computing it is two call sites to disagree.
 *
 * `expireParkedRun` is not here but in `runs.ts`, beside `reconcileRun`: it settles a run, and a
 * module that both answers questions and settles runs would close an import cycle with the module
 * that owns the lifecycle.
 */

import {
  type ToolApproval,
  type ToolQuestionAnswer,
  toolInputSchema,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type {
  AgentInterruptSpec,
  AgentInterruptStatus,
} from '@rocketflare/kit-contracts/ai/interrupts'
import {
  type AgentRunInterrupt,
  aguiReasonFor,
  interruptPayloadSchema,
  interruptRejectionPayloadSchema,
  rejectionFor,
} from '@rocketflare/kit-contracts/ai/interrupts'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { ValidationError } from '@rocketflare/kit-core/http/errors'
import { markNotificationsReadByData } from '@rocketflare/kit-core/notifications/notifications'
import type { PersonActor } from '@rocketflare/kit-core/permissions/internal/actor'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { recordApprovals } from '../../governance/audit'
import type { AgentsDatabase } from '../../internal/database'
import { type AgentRunInterruptRow, agentRunInterrupts } from '../../schema'

/** The notification type `notifyApprovers` writes for an ask. */
export const ASK_NOTIFICATION_TYPE = 'agent_run_awaiting_input'

/**
 * An ask that is no longer pending (answered, declined, expired) clears its notifications — the
 * first one and the reminder, for every recipient — so the bell never counts a question that is
 * over. Marked read rather than deleted: the list still shows that it was asked.
 */
function clearAskNotifications(
  db: KitDatabase,
  tenantId: string,
  interruptIds: string[],
  realtime?: Realtime
) {
  return markNotificationsReadByData(
    db,
    tenantId,
    ASK_NOTIFICATION_TYPE,
    'interruptId',
    interruptIds,
    realtime
  )
}

/** What an agent hands `ctx.interrupt`, and what the runtime turns into a row. */
export interface RequestInterruptInput {
  tenantId: string
  runId: string
  /** Stable across attempts — half of `UNIQUE (run_id, key)`, which IS the idempotency. */
  key: string
  spec: AgentInterruptSpec
  toolCallId?: string | null
  /** A service's question ({@link AgentRunInterruptRow.questionResume}): what its handler left. */
  question?: { readonly resume: unknown }
  expiresAt?: Date | null
  /** When the sweeper reminds whoever can answer (`meta.hitl.remindAfter`); null = never. */
  remindAt?: Date | null
}

export function toAgentRunInterrupt(row: AgentRunInterruptRow): AgentRunInterrupt {
  return {
    id: row.id,
    tenantId: row.tenantId,
    runId: row.runId,
    key: row.key,
    kind: row.kind,
    reason: row.reason,
    message: row.message,
    toolCallId: row.toolCallId,
    responseSchema: row.responseSchema ?? null,
    spec: row.spec,
    status: row.status,
    payload: row.payload ?? null,
    expiresAt: row.expiresAt,
    resolvedAt: row.resolvedAt,
    resolvedByUserId: row.resolvedByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * The JSON Schema a client with no app code validates its answer against. Derived from the same
 * `interruptPayloadSchema(spec)` the route enforces, so the published contract and the 400 cannot
 * disagree — and derived rather than stored by hand, because a hand-written copy of a validator is
 * a second validator.
 */
function responseSchemaFor(spec: AgentInterruptSpec): Record<string, unknown> | null {
  try {
    return toolInputSchema(interruptPayloadSchema(spec))
  } catch {
    // A schema shape `z.toJSONSchema` cannot render is a missing convenience, never a failed
    // ask: the app's own UI validates with the zod schema, and the column is nullable for this.
    return null
  }
}

/**
 * Create the ask, or return the one this run already made under that key — the idempotency.
 * Never updates an existing row: a re-entered attempt must find the ANSWER, not overwrite the
 * question somebody is in the middle of reading.
 */
export async function requestInterrupt(
  db: AgentsDatabase,
  input: RequestInterruptInput
): Promise<AgentRunInterruptRow> {
  const toolCallId = input.toolCallId ?? null
  const [inserted] = await db
    .insert(agentRunInterrupts)
    .values({
      tenantId: input.tenantId,
      runId: input.runId,
      key: input.key,
      kind: input.spec.kind,
      reason: aguiReasonFor(input.spec.kind, toolCallId),
      message: input.spec.message,
      toolCallId,
      responseSchema: responseSchemaFor(input.spec),
      spec: input.spec,
      questionResume: input.question ? { resume: input.question.resume ?? null } : null,
      status: 'pending',
      expiresAt: input.expiresAt ?? null,
      remindAt: input.remindAt ?? null,
      assigneeUserIds: input.spec.assignees?.userIds ?? [],
      assigneeGroupIds: input.spec.assignees?.groupIds ?? [],
    })
    .onConflictDoNothing({ target: [agentRunInterrupts.runId, agentRunInterrupts.key] })
    .returning()
  if (inserted) return inserted
  const existing = await findInterruptByKey(db, input.tenantId, input.runId, input.key)
  if (!existing) throw new Error(`agent_run_interrupts: ${input.key} neither inserted nor found`)
  return existing
}

export async function findInterruptByKey(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  key: string
): Promise<AgentRunInterruptRow | null> {
  const row = await db.query.agentRunInterrupts.findFirst({
    where: and(
      eq(agentRunInterrupts.tenantId, tenantId),
      eq(agentRunInterrupts.runId, runId),
      eq(agentRunInterrupts.key, key)
    ),
  })
  return row ?? null
}

export async function getInterrupt(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  interruptId: string
): Promise<AgentRunInterruptRow | null> {
  const row = await db.query.agentRunInterrupts.findFirst({
    where: and(
      eq(agentRunInterrupts.tenantId, tenantId),
      eq(agentRunInterrupts.runId, runId),
      eq(agentRunInterrupts.id, interruptId)
    ),
  })
  return row ?? null
}

/** Every ask this run has made, oldest first; narrowed to one status when asked. */
export function listInterrupts(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  status?: AgentInterruptStatus
): Promise<AgentRunInterruptRow[]> {
  return db
    .select()
    .from(agentRunInterrupts)
    .where(
      and(
        eq(agentRunInterrupts.tenantId, tenantId),
        eq(agentRunInterrupts.runId, runId),
        status ? eq(agentRunInterrupts.status, status) : undefined
      )
    )
    .orderBy(asc(agentRunInterrupts.createdAt))
}

export interface ResolveInterruptInput {
  tenantId: string
  runId: string
  interruptId: string
  /** AG-UI's `ResumeEntry.status`: `resolved` = answered, `cancelled` = declined. */
  status: 'resolved' | 'cancelled'
  payload?: unknown
  resolvedByUserId: string | null
  /**
   * The person answering (`auth.actor`), what `approval.settled` is written as; `null` when the run
   * engine settles it (a timeout's rejection) — then the run's unit, on behalf of its requester.
   */
  resolvedBy: PersonActor | null
  /** Nudges the bells of the people the ask notified (their notifications are marked read). */
  realtime?: Realtime
}

/**
 * Answer an ask — ONE statement, compare-and-set on `pending`. `null` means somebody else got
 * there first (or it expired), which the route turns into 409 `interrupt_not_pending`.
 */
export async function resolveInterrupt(
  db: AgentsDatabase,
  input: ResolveInterruptInput
): Promise<AgentRunInterruptRow | null> {
  // The answer and its audit row commit together.
  const row = await db.transaction(async tx => {
    const [settled] = await tx
      .update(agentRunInterrupts)
      .set({
        status: input.status,
        payload: input.payload ?? null,
        resolvedAt: new Date(),
        resolvedByUserId: input.resolvedByUserId,
      })
      .where(
        and(
          eq(agentRunInterrupts.id, input.interruptId),
          eq(agentRunInterrupts.tenantId, input.tenantId),
          eq(agentRunInterrupts.runId, input.runId),
          eq(agentRunInterrupts.status, 'pending')
        )
      )
      .returning()
    if (settled) await recordApprovals(tx, [settled], input.resolvedBy)
    return settled
  })
  if (row) await clearAskNotifications(db, input.tenantId, [row.id], input.realtime)
  return row ?? null
}

/**
 * Every still-pending ask of a run → `expired`. Called when the run settles underneath them (a
 * cancel, a timeout): a question whose run is over must never sit in somebody's inbox.
 */
export async function expireInterrupts(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  realtime?: Realtime
): Promise<AgentRunInterruptRow[]> {
  const rows = await db.transaction(async tx => {
    const expired = await tx
      .update(agentRunInterrupts)
      .set({ status: 'expired' })
      .where(
        and(
          eq(agentRunInterrupts.tenantId, tenantId),
          eq(agentRunInterrupts.runId, runId),
          eq(agentRunInterrupts.status, 'pending')
        )
      )
      .returning()
    await recordApprovals(tx, expired, null)
    return expired
  })
  await clearAskNotifications(
    db,
    tenantId,
    rows.map(row => row.id),
    realtime
  )
  return rows
}

/** What a run's settled asks answer: its gated tool calls, and what tools' services asked. */
export interface RunAnswers {
  approvals: Map<string, ToolApproval>
  questions: Map<string, ToolQuestionAnswer>
}

/**
 * The answers to this run's gated TOOL calls, keyed by the model's `toolCallId` — what
 * `runToolLoop` consumes as `approvals`. Only settled rows appear: a pending ask is not an answer,
 * and a run whose gate is still open parks again rather than guessing.
 *
 * `expired` is read as a decline, deliberately. The alternative — ignoring it — parks the run on a
 * question that can never be answered, which is the one outcome worse than a refusal.
 */
export async function approvalsForRun(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<Map<string, ToolApproval>> {
  return (await answersForRun(db, tenantId, runId)).approvals
}

/**
 * {@link approvalsForRun}, and beside it the latest answer to what each call's service asked
 * (`ctx.journal.questions`). One call may have both: approved by a person, then asked about.
 */
export async function answersForRun(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<RunAnswers> {
  const rows = await db
    .select()
    .from(agentRunInterrupts)
    .where(
      and(
        eq(agentRunInterrupts.tenantId, tenantId),
        eq(agentRunInterrupts.runId, runId),
        inArray(agentRunInterrupts.status, ['resolved', 'cancelled', 'expired'])
      )
    )
    .orderBy(asc(agentRunInterrupts.createdAt))
  const approvals = new Map<string, ToolApproval>()
  const questions = new Map<string, ToolQuestionAnswer>()
  for (const row of rows) {
    if (!row.toolCallId) continue
    if (row.questionResume) {
      const answer = (row.payload ?? {}) as { note?: string; value?: string }
      const asked = row.spec.kind === 'choice' ? row.spec.tool : undefined
      const answered = row.status === 'resolved' && answer.value !== undefined
      questions.set(row.toolCallId, {
        interruptId: row.id,
        status: answered ? 'resolved' : 'cancelled',
        ...(answered && { choice: answer.value }),
        ...(answer.note ? { note: answer.note } : {}),
        resume: row.questionResume.resume,
        askedCall: asked ? { name: asked.name, input: asked.input } : null,
        round: (questions.get(row.toolCallId)?.round ?? 0) + 1,
        answeredByUserId: row.resolvedByUserId,
      })
      continue
    }
    const payload = (row.payload ?? {}) as { note?: string; editedInput?: unknown }
    const shown = row.spec.kind === 'approval' ? row.spec.tool : undefined
    approvals.set(row.toolCallId, {
      interruptId: row.id,
      approvedCall: shown ? { name: shown.name, input: shown.input } : null,
      status: row.status === 'resolved' ? 'resolved' : 'cancelled',
      ...(payload.editedInput !== undefined ? { input: payload.editedInput } : {}),
      ...(payload.note ? { note: payload.note } : {}),
      onReject: rejectionFor(row.spec),
      approvedByUserId: row.resolvedByUserId,
    })
  }
  return { approvals, questions }
}

// ---- Expiry -------------------------------------------------------------------------------------

const DURATION_UNITS: Record<string, number> = {
  ms: 1,
  millisecond: 1,
  second: 1_000,
  sec: 1_000,
  minute: 60_000,
  min: 60_000,
  hour: 3_600_000,
  hr: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
}

/**
 * A Cloudflare Workflows duration (`"168 hours"`, `"3 days"`, or plain milliseconds) in
 * milliseconds, or **null when it does not parse**.
 *
 * Null is a real answer, not a failure: the same string is handed to `step.waitForEvent`, which is
 * the authority on it, and a value this parser does not recognise must not stop a run parking. It
 * only costs the row its `expiresAt`, and `expireParkedRun` then leaves that park to the Workflow
 * timeout — the exact behaviour before expiry existed.
 */
export function parseDurationMs(value: string): number | null {
  const trimmed = value.trim().toLowerCase()
  if (/^\d+$/.test(trimmed)) return Number(trimmed)
  const match = /^(\d+(?:\.\d+)?)\s*([a-z]+)$/.exec(trimmed)
  if (!match?.[1] || !match[2]) return null
  const unit = match[2].replace(/s$/, '')
  const factor = DURATION_UNITS[unit]
  return factor ? Math.round(Number(match[1]) * factor) : null
}

/** When an ask raised now would expire, from `AGENT_INTERRUPT_TIMEOUT`. Null = no deadline. */
export function interruptExpiryFrom(timeout: string, now = new Date()): Date | null {
  const ms = parseDurationMs(timeout)
  return ms === null ? null : new Date(now.getTime() + ms)
}

// ---- Edited tool input ---------------------------------------------------------------------------

/** One complaint about an edited tool input, shaped like a zod issue so `details` reads the same. */
export interface EditedInputIssue {
  path: string[]
  message: string
}

const JSON_TYPE_OF = (value: unknown): string => {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value
}

/**
 * Re-check an approver's EDITED tool arguments against the tool's stored JSON Schema.
 *
 * *A client that can edit tool arguments is a client that can call anything*, so an edit is never
 * taken on trust — but this is **defence in depth, not a JSON Schema implementation**: the real
 * gate is `runHandler` (`@rocketflare/kit-ai/tool-loop/agent-loop`), which re-parses the input with
 * the tool's own zod schema immediately before the handler runs, on both the fresh and the resumed
 * path. What this catches is the class of edit worth a 400 rather than a wasted model turn — a
 * wrong shape, a missing required argument, an unexpected key, a value outside an enum.
 *
 * An ask with no stored schema returns no issues: there is nothing to check against, and the zod
 * pass still stands between the edit and the tool.
 */
export function checkEditedToolInput(spec: AgentInterruptSpec, value: unknown): EditedInputIssue[] {
  if (spec.kind !== 'approval') return []
  const schema = spec.tool?.inputSchema
  if (!schema) return []
  const issues: EditedInputIssue[] = []
  if (JSON_TYPE_OF(value) !== 'object') {
    return [{ path: ['editedInput'], message: 'must be an object' }]
  }
  const object = value as Record<string, unknown>
  const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>
  const required = Array.isArray(schema.required) ? (schema.required as string[]) : []
  for (const name of required) {
    if (object[name] === undefined) {
      issues.push({ path: ['editedInput', name], message: 'is required' })
    }
  }
  if (schema.additionalProperties === false) {
    for (const name of Object.keys(object)) {
      if (!properties[name]) {
        issues.push({ path: ['editedInput', name], message: 'is not an argument of this tool' })
      }
    }
  }
  for (const [name, property] of Object.entries(properties)) {
    const given = object[name]
    if (given === undefined) continue
    const expected = property.type
    if (typeof expected === 'string') {
      const actual = JSON_TYPE_OF(given)
      // `integer` is a number, and a JSON Schema `number` accepts an integer.
      const ok =
        actual === expected ||
        (expected === 'number' && actual === 'integer') ||
        (expected === 'integer' && actual === 'integer')
      if (!ok) issues.push({ path: ['editedInput', name], message: `must be a ${expected}` })
    }
    if (Array.isArray(property.enum) && !property.enum.includes(given as never)) {
      issues.push({
        path: ['editedInput', name],
        message: `must be one of ${property.enum.map(v => JSON.stringify(v)).join(', ')}`,
      })
    }
  }
  return issues
}

// ---- Validating an answer ------------------------------------------------------------------------

/**
 * Validate a person's answer to an ask before it is stored; returns the parsed payload. A
 * `resolved` answer validates against `interruptPayloadSchema(spec)` — the SAME function the UI
 * validates its draft with, so a 400 here is never a surprise — and a `cancelled` one carries a
 * note and nothing else (400 `validation_failed`, `Invalid answer`).
 *
 * The `editedInput` branch is the sharp one: `interruptPayloadSchema` already refuses an edit the
 * ask did not offer (`tool.allowEdits`), and this then re-checks the edited arguments against the
 * tool's STORED schema ({@link checkEditedToolInput}, 400 `Invalid edited tool input`). *A client
 * that can edit tool arguments is a client that can call anything*, so the check is not optional —
 * and `runHandler` validates once more with the tool's real zod schema before the handler runs,
 * which is the layer this one is defence in depth for.
 */
export function validateAnswer(
  spec: AgentInterruptSpec,
  status: 'resolved' | 'cancelled',
  raw: unknown
): unknown {
  const schema =
    status === 'resolved' ? interruptPayloadSchema(spec) : interruptRejectionPayloadSchema
  const parsed = schema.safeParse(raw ?? {})
  if (!parsed.success) throw new ValidationError(parsed.error.issues, 'Invalid answer')
  const payload = parsed.data as { editedInput?: unknown }
  if (status === 'resolved' && payload.editedInput !== undefined) {
    const issues = checkEditedToolInput(spec, payload.editedInput)
    if (issues.length > 0) throw new ValidationError(issues, 'Invalid edited tool input')
  }
  return parsed.data
}
