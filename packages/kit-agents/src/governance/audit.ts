/**
 * The agent audit record (`audit_events`): the writers and the export reader. The prune is
 * `runPruneAuditEvents` in `./audit-retention.ts`, run nightly by the package's unit.
 *
 * **When a write may be lost, and when it may not.** Nothing here goes through `waitUntil`:
 *
 * - A **tool call** is recorded BEFORE its handler runs. A call whose record cannot be written does
 *   not run — the model gets an error result — so no side effect ever happens off the record. The
 *   result digest is filled in afterwards; if that update fails the row still says the call ran.
 * - A **run settle**, an **approval** and an **admin governance change** are written in the SAME
 *   transaction as the change they record: both commit or neither does.
 * - A **decision** is written after its row, and again (a no-op through `dedupe_key`) every time a
 *   resumed run replays it, so a write that failed once is made by the retry that follows.
 *
 * Every row is the tenant's: the writers take the `tenantId` the run or the route already proved,
 * and the export filters by the caller's tenant before anything else.
 */

import { redactSecrets } from '@rocketflare/kit-ai/models/internal/errors'
import { aiUsage } from '@rocketflare/kit-ai/schema'
import {
  InterruptRequested,
  type Tool,
  type ToolApproval,
  type ToolQuestionAnswer,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { ToolAsks, type ToolQuestion } from '@rocketflare/kit-ai/tool-loop/internal/question'
import { realTool } from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import {
  AUDIT_EXPORT_MAX_LIMIT,
  type AuditEvent,
  type AuditEventData,
  type AuditEventType,
  type AuditExportQuery,
} from '@rocketflare/kit-contracts/ai/audit'
import { unseenActors } from '@rocketflare/kit-core/activity/internal/activity-writer'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { stableStringify } from '@rocketflare/kit-core/crypto/internal/stable-stringify'
import { ForbiddenError, isApiError } from '@rocketflare/kit-core/http/errors'
import { holdsIn, type RoleView } from '@rocketflare/kit-core/http/middleware/internal/permissions'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import {
  type Actor,
  actorColumns,
  type PersonActor,
} from '@rocketflare/kit-core/permissions/internal/actor'
import { users } from '@rocketflare/kit-core/schema'
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, or, type SQL, sql } from 'drizzle-orm'
import type { AgentsDatabase } from '../internal/database'
import { runActor } from '../runs/run-actor'
import {
  type AgentRunDecisionRow,
  type AgentRunInterruptRow,
  type AgentRunRow,
  agentRuns,
  auditEvents,
} from '../schema'
import { leaveToolNotes, type ToolNotes, withToolAudit } from './internal/tool-notes'

/** A tool's arguments kept in the record under `AGENT_AUDIT_FULL_ARGS`, as JSON characters. */
const AUDIT_FULL_ARGS_CHARS = 8_000
/** A run's error message, clipped: the record says THAT it failed and roughly why. */
const AUDIT_ERROR_CHARS = 500

interface AuditInput {
  tenantId: string
  type: AuditEventType
  actorUserId?: string | null
  runId?: string | null
  agentKey?: string | null
  domain?: string | null
  data?: AuditEventData
  /** Makes a retried write of the SAME event a no-op. Omit for an event that is new every time. */
  dedupeKey?: string
  /**
   * Who it acted as (`actor_kind`, `actor_unit`, `actor_via`): a person and their credential, or a
   * unit's system actor. Required: name the actor at hand; `null` or `undefined` writes the three
   * columns null and is right only where none exists (a job enqueued before jobs carried one).
   */
  actor: Actor | null | undefined
}

/** Append one event. With a `dedupeKey`, a second write of the same event changes nothing. */
export async function recordAudit(db: AgentsDatabase, input: AuditInput): Promise<void> {
  const insert = db.insert(auditEvents).values({ ...toRow(input), tenantId: input.tenantId })
  await (input.dedupeKey ? insert.onConflictDoNothing() : insert)
}

function toRow(input: AuditInput) {
  return {
    tenantId: input.tenantId,
    type: input.type,
    actorUserId: input.actorUserId ?? null,
    runId: input.runId ?? null,
    agentKey: input.agentKey ?? null,
    domain: input.domain ?? null,
    data: input.data ?? {},
    dedupeKey: input.dedupeKey ?? null,
    ...actorColumns(input.actor),
  }
}

/** `sha256:<hex>` over the canonical JSON of `value` — equal inputs, equal digests. */
async function auditDigest(value: unknown): Promise<string> {
  const canonical = stableStringify(JSON.parse(JSON.stringify(value ?? null)))
  return `sha256:${await hashToken(canonical)}`
}

/** The arguments as the record keeps them: a digest, plus the redacted text when opted in. */
async function recordedArgs(input: unknown, fullArgs: boolean) {
  const argsDigest = await auditDigest(input)
  if (!fullArgs) return { argsDigest }
  const text = redactSecrets(JSON.stringify(input ?? null))
  return {
    argsDigest,
    args: text.length > AUDIT_FULL_ARGS_CHARS ? `${text.slice(0, AUDIT_FULL_ARGS_CHARS)}…` : text,
  }
}

// ---- Tool calls -----------------------------------------------------------------------------------

export interface ToolAuditDeps {
  db: AgentsDatabase
  tenantId: string
  runId: string
  agentKey: string
  domain: string
  /** The run's requester — on whose behalf the agent called the tool. */
  actorUserId: string | null
  /** Who the run acts as (`runActor`): the requester, or its unit's system actor. */
  actor: Actor | null | undefined
  /** The run's answered gates, by tool call id — who approved a gated call. */
  approvals: ReadonlyMap<string, ToolApproval>
  /** The answers to what tools' services asked, by tool call id — who let the call go on. */
  questions?: ReadonlyMap<string, ToolQuestionAnswer>
  /** `AGENT_AUDIT_FULL_ARGS`. */
  fullArgs: boolean
  logger: Logger
}

/** The error result a call gets when its audit row cannot be written. It did not run. */
export const UNRECORDED_TOOL_CALL =
  'This call could not be recorded in the audit log, so it did not run.'

/**
 * The tools this module already wrapped. A run's `ctx.tools` are wrapped when the run is built,
 * and the tool loop wraps its whole list again through `ctx.admission` (to reach the
 * agent's own tools): a tool in here is passed through, so no call is recorded twice.
 */
const AUDITED = new WeakSet<Tool>()

/**
 * Every tool with a handler, wrapped so each EXECUTION is recorded: a `tool.called` row before the
 * handler runs, its outcome after. A call the journal serves from an earlier attempt never reaches
 * the handler, so it is not recorded twice; a call that really runs again on a retry is recorded
 * again, because it ran again. The terminal tool (no handler) is passed through untouched.
 */
export function auditedTools(tools: readonly Tool[], deps: ToolAuditDeps): Tool[] {
  return tools.map(tool => {
    const handler = tool.handler
    if (!handler || AUDITED.has(tool)) return tool
    const audited: Tool = {
      ...tool,
      handler: async (input, call) => {
        const approval = call?.toolCallId ? deps.approvals.get(call.toolCallId) : undefined
        const answer = call?.toolCallId ? deps.questions?.get(call.toolCallId) : undefined
        let id: string
        try {
          const [row] = await deps.db
            .insert(auditEvents)
            .values(
              toRow({
                tenantId: deps.tenantId,
                type: 'tool.called',
                actorUserId: deps.actorUserId,
                actor: deps.actor,
                runId: deps.runId,
                agentKey: deps.agentKey,
                domain: deps.domain,
                data: {
                  tool: tool.name,
                  toolCallId: call?.toolCallId ?? null,
                  ...(await recordedArgs(input, deps.fullArgs)),
                  egress: realTool(tool).egress ?? null,
                  sideEffects: realTool(tool).sideEffects === true,
                  approval:
                    approval?.status === 'resolved'
                      ? {
                          interruptId: approval.interruptId,
                          approvedByUserId: approval.approvedByUserId ?? null,
                        }
                      : null,
                  ...(answer?.status === 'resolved' && {
                    answered: {
                      interruptId: answer.interruptId,
                      answeredByUserId: answer.answeredByUserId ?? null,
                    },
                  }),
                  outcome: 'started',
                },
              })
            )
            .returning({ id: auditEvents.id })
          if (!row) throw new Error('no row returned')
          id = row.id
        } catch (err) {
          deps.logger.error({ err, tool: tool.name }, 'audit: could not record a tool call')
          throw new Error(UNRECORDED_TOOL_CALL)
        }
        const startedAt = Date.now()
        // What the tool says about the call (an integration's connection and whom it acted as)
        // joins this row, never a second one, and the run's `tool.end` event.
        const notes: ToolNotes = {}
        const scope = {
          runId: deps.runId,
          toolCallId: call?.toolCallId,
          note(more: ToolNotes) {
            Object.assign(notes, more)
            if (call?.toolCallId) leaveToolNotes(call.toolCallId, more)
          },
        }
        try {
          const text = await withToolAudit(scope, () => handler.call(tool, input, call))
          await settleToolCall(deps, id, {
            ...notes,
            outcome: 'ok',
            resultDigest: await auditDigest(text),
            durationMs: Date.now() - startedAt,
          })
          return text
        } catch (err) {
          // An interrupt raised from inside a handler is an ask, not a failure: the resumed attempt
          // calls the handler again, which is recorded as its own call.
          const asked = err instanceof InterruptRequested || err instanceof ToolAsks
          await settleToolCall(deps, id, {
            ...notes,
            outcome: asked ? 'interrupted' : 'error',
            durationMs: Date.now() - startedAt,
          })
          throw err
        }
      },
    }
    AUDITED.add(audited)
    return audited
  })
}

async function settleToolCall(deps: ToolAuditDeps, id: string, outcome: AuditEventData) {
  try {
    await deps.db
      .update(auditEvents)
      .set({ data: sql`${auditEvents.data} || ${JSON.stringify(outcome)}::jsonb` })
      .where(and(eq(auditEvents.id, id), eq(auditEvents.tenantId, deps.tenantId)))
  } catch (err) {
    // The row already says the call ran; only its outcome is missing. Never fail the call for it.
    deps.logger.warn({ err, auditId: id }, 'audit: could not record a tool call outcome')
  }
}

/**
 * A tool call made where no run records it (chat, the MCP server, a job, or code that calls a tool
 * itself, which names its run in `runId`): the same `tool.called` row, `runId` null unless named,
 * written BEFORE the call so one whose record cannot be written does not run.
 * Returns what settles it. `data` is the tool's own (`integration`, `connectionId`…).
 */
export async function recordToolCall(
  db: AgentsDatabase,
  input: {
    tenantId: string
    tool: Pick<Tool, 'name' | 'egress' | 'sideEffects'>
    toolCallId: string | null
    input: unknown
    actorUserId: string | null
    actor: Actor | null | undefined
    domain: string | null
    fullArgs: boolean
    data: AuditEventData
    /** The run the call belongs to, when code in a run makes it itself (`ctx.integrations.mcp`). */
    runId?: string | null
  }
): Promise<{
  settle(
    outcome: 'ok' | 'error' | 'interrupted',
    result?: unknown,
    durationMs?: number
  ): Promise<void>
}> {
  const [row] = await db
    .insert(auditEvents)
    .values(
      toRow({
        tenantId: input.tenantId,
        type: 'tool.called',
        actorUserId: input.actorUserId,
        actor: input.actor,
        runId: input.runId ?? null,
        domain: input.domain,
        data: {
          tool: input.tool.name,
          toolCallId: input.toolCallId,
          ...(await recordedArgs(input.input, input.fullArgs)),
          egress: realTool(input.tool).egress ?? null,
          sideEffects: realTool(input.tool).sideEffects === true,
          approval: null,
          outcome: 'started',
          ...input.data,
        },
      })
    )
    .returning({ id: auditEvents.id })
  if (!row) throw new Error('no row returned')
  return {
    async settle(outcome, result, durationMs) {
      await db
        .update(auditEvents)
        .set({
          data: sql`${auditEvents.data} || ${JSON.stringify({
            outcome,
            ...(result === undefined ? {} : { resultDigest: await auditDigest(result) }),
            ...(durationMs === undefined ? {} : { durationMs }),
          })}::jsonb`,
        })
        .where(and(eq(auditEvents.id, row.id), eq(auditEvents.tenantId, input.tenantId)))
    },
  }
}

/** What an approved call came to: `question` when its service asks the person before it acts. */
type ApprovedResult = { text: string; isError: boolean; question?: ToolQuestion }

interface RecordedCall {
  tenantId: string
  tool: Pick<Tool, 'name' | 'egress' | 'sideEffects'>
  toolCallId: string | null
  input: unknown
  actorUserId: string
  actor: Actor | null | undefined
  domain: string | null
  fullArgs: boolean
}

/**
 * ONE `tool.called` row around `run`, `runId` null: written before it (a call whose row cannot be
 * written does not run, and {@link UNRECORDED_TOOL_CALL} says so), settled with the outcome, the
 * result digest and the duration. `run` is inside a tool-audit scope, so a tool that says whom it
 * acted as (an integration's) adds that to this row instead of writing its own.
 */
async function recordedCall<T>(
  db: AgentsDatabase,
  input: RecordedCall,
  data: AuditEventData,
  run: () => Promise<T>,
  read: (result: T) => ApprovedResult
): Promise<T> {
  let id: string
  try {
    const [row] = await db
      .insert(auditEvents)
      .values(
        toRow({
          tenantId: input.tenantId,
          type: 'tool.called',
          actorUserId: input.actorUserId,
          actor: input.actor,
          runId: null,
          domain: input.domain,
          data: {
            tool: input.tool.name,
            toolCallId: input.toolCallId,
            ...(await recordedArgs(input.input, input.fullArgs)),
            egress: realTool(input.tool).egress ?? null,
            sideEffects: realTool(input.tool).sideEffects === true,
            ...data,
            outcome: 'started',
          },
        })
      )
      .returning({ id: auditEvents.id })
    if (!row) throw new Error('no row returned')
    id = row.id
  } catch (err) {
    throw new Error(UNRECORDED_TOOL_CALL, { cause: err })
  }
  const notes: ToolNotes = {}
  const startedAt = Date.now()
  const settle = async (outcome: AuditEventData) =>
    db
      .update(auditEvents)
      .set({
        data: sql`${auditEvents.data} || ${JSON.stringify({
          ...notes,
          ...outcome,
          durationMs: Date.now() - startedAt,
        })}::jsonb`,
      })
      .where(and(eq(auditEvents.id, id), eq(auditEvents.tenantId, input.tenantId)))
      .catch(() => {})
  const scope = {
    runId: null,
    toolCallId: input.toolCallId ?? undefined,
    note(more: ToolNotes) {
      Object.assign(notes, more)
    },
  }
  let result: T
  try {
    result = await withToolAudit(scope, run)
  } catch (err) {
    await settle({ outcome: 'error', ...(isApiError(err) && err.code && { code: err.code }) })
    throw err
  }
  const { text, isError, question } = read(result)
  // A question of the service's is an ask, as an interrupt is: the answered call is its own row.
  if (question) {
    await settle({ outcome: 'interrupted' })
    return result
  }
  await settle({ outcome: isError ? 'error' : 'ok', resultDigest: await auditDigest(text) })
  return result
}

/**
 * A chat tool call a person approved (`answerChatApproval`): the {@link recordedCall} row, naming
 * the person it ran as (`actorUserId`, `actor`) and the approval (`approval.approvalId`,
 * `approval.approvedByUserId`, `approval.surface: 'chat'`).
 */
export function recordApprovedToolCall(
  db: AgentsDatabase,
  input: RecordedCall & {
    toolCallId: string
    approval: { approvalId: string; approvedByUserId: string }
  },
  run: () => Promise<ApprovedResult>
): Promise<ApprovedResult> {
  const approval = { ...input.approval, surface: 'chat' }
  return recordedCall(db, input, { approval }, run, result => result)
}

/**
 * A connected app's call of a tool offered on MCP without the approval it asks for elsewhere
 * (`mcp.withoutApproval`): the {@link recordedCall} row, saying `surface: 'mcp'`, the connection
 * (`grantId`, `clientId`) and the author's reason, and `approval: null`, for nobody here approved it.
 */
export function recordMcpToolCall(
  db: AgentsDatabase,
  input: Omit<RecordedCall, 'toolCallId'> & {
    grantId: string
    clientId: string
    withoutApproval: string
    /** Is this answer the tool's own dead end (`{ error }`)? */
    failed: (text: string) => boolean
  },
  run: () => Promise<string>
): Promise<string> {
  const { grantId, clientId, withoutApproval } = input
  return recordedCall(
    db,
    { ...input, toolCallId: null },
    { approval: null, surface: 'mcp', grantId, clientId, withoutApproval },
    run,
    text => ({ text, isError: input.failed(text) })
  )
}

// ---- Runs, decisions, approvals --------------------------------------------------------------------

/**
 * `run.settled`: the run row as it settled, and what it spent (every `ai_usage` row billed to it).
 * Called inside the settle's transaction; once per run (`dedupe_key`).
 */
export async function recordRunSettled(
  db: AgentsDatabase,
  run: AgentRunRow,
  /** Who settled it: the run's own actor, or the sweep's or a canceller's. */
  actor: Actor | null | undefined
): Promise<void> {
  const [spend] = await db
    .select({
      calls: sql<number>`count(*)::int`,
      inputTokens: sql<number>`coalesce(sum(${aiUsage.inputTokens}), 0)::int`,
      outputTokens: sql<number>`coalesce(sum(${aiUsage.outputTokens}), 0)::int`,
      cacheReadTokens: sql<number>`coalesce(sum(${aiUsage.cacheReadTokens}), 0)::int`,
      cacheWriteTokens: sql<number>`coalesce(sum(${aiUsage.cacheWriteTokens}), 0)::int`,
      costMicrocents: sql<string | null>`sum(${aiUsage.costMicrocents})::text`,
    })
    .from(aiUsage)
    .where(and(eq(aiUsage.tenantId, run.tenantId), eq(aiUsage.agentRunId, run.id)))
  const micro = spend?.costMicrocents == null ? null : Number(spend.costMicrocents)
  await recordAudit(db, {
    tenantId: run.tenantId,
    type: 'run.settled',
    actorUserId: run.requestedByUserId,
    actor,
    runId: run.id,
    agentKey: run.agentKey,
    domain: run.domain,
    dedupeKey: `run:${run.id}`,
    data: {
      status: run.status,
      ...(run.error ? { error: redactSecrets(run.error).slice(0, AUDIT_ERROR_CHARS) } : {}),
      inputDigest: await auditDigest(run.input),
      attempt: run.attempt,
      agentVersion: run.agentVersion,
      parentRunId: run.parentRunId,
      triggerEvent: run.triggerEvent,
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      finishedAt: run.finishedAt?.toISOString() ?? null,
      usage: {
        calls: spend?.calls ?? 0,
        inputTokens: spend?.inputTokens ?? 0,
        outputTokens: spend?.outputTokens ?? 0,
        cacheReadTokens: spend?.cacheReadTokens ?? 0,
        cacheWriteTokens: spend?.cacheWriteTokens ?? 0,
        // 1 USD = 100 cents = 100 000 000 microcents. Null when no row carried a price.
        costUsd: micro === null ? null : micro / 100_000_000,
      },
    },
  })
}

/** `decision.made`: what was asked (as hashes), what came back, and which engine answered. */
export async function recordDecision(
  db: AgentsDatabase,
  row: AgentRunDecisionRow,
  run: { agentKey: string; actorUserId: string | null; actor: Actor | null | undefined }
): Promise<void> {
  await recordAudit(db, {
    tenantId: row.tenantId,
    type: 'decision.made',
    actorUserId: run.actorUserId,
    actor: run.actor,
    runId: row.runId,
    agentKey: run.agentKey,
    dedupeKey: `decision:${row.runId}:${row.key}`,
    data: {
      key: row.key,
      provider: row.provider,
      method: row.method,
      model: row.model,
      inputsHash: await auditDigest(row.request.state),
      questionsHash: row.questionsHash,
      answers: row.answers,
      usage: row.usage,
      latencyMs: row.latencyMs,
    },
  })
}

/**
 * `approval.settled` for each ask that was answered, declined or expired: written as the person who
 * answered, or — `null`, the run engine settling it — as each ask's run (`runActor`: its unit, on
 * behalf of its requester).
 */
export async function recordApprovals(
  db: AgentsDatabase,
  rows: readonly AgentRunInterruptRow[],
  settledBy: PersonActor | null
): Promise<void> {
  if (rows.length === 0) return
  const runIds = [...new Set(rows.map(row => row.runId))]
  const owners = settledBy
    ? []
    : await db
        .select({
          id: agentRuns.id,
          domain: agentRuns.domain,
          requestedByUserId: agentRuns.requestedByUserId,
        })
        .from(agentRuns)
        .where(and(eq(agentRuns.tenantId, rows[0].tenantId), inArray(agentRuns.id, runIds)))
  const runOf = new Map(owners.map(run => [run.id, run]))
  const actorOf = (runId: string): Actor | null => {
    if (settledBy) return settledBy
    const run = runOf.get(runId)
    return run ? runActor(run, undefined) : null
  }
  await db
    .insert(auditEvents)
    .values(
      rows.map(row => {
        const payload = (row.payload ?? {}) as { editedInput?: unknown }
        return toRow({
          tenantId: row.tenantId,
          type: 'approval.settled',
          actorUserId: row.resolvedByUserId,
          actor: actorOf(row.runId),
          runId: row.runId,
          dedupeKey: `approval:${row.id}`,
          data: {
            interruptId: row.id,
            key: row.key,
            kind: row.kind,
            status: row.status,
            toolCallId: row.toolCallId,
            tool: row.spec.kind === 'approval' ? (row.spec.tool?.name ?? null) : null,
            edited: payload.editedInput !== undefined,
          },
        })
      })
    )
    .onConflictDoNothing()
}

// ---- Export ---------------------------------------------------------------------------------------

/** Rows read per round trip while an export streams. */
const AUDIT_EXPORT_BATCH = 500

/**
 * The tenant's audit events matching `query`, a batch at a time, through `write`. Without a
 * `limit`: oldest first and complete, by keyset `(at, id)` — no OFFSET, so a six-month export
 * costs the same per row at the end as at the start. With one: the newest `limit` events, newest
 * first. Returns the number of events written.
 */
export async function exportAudit(
  db: AgentsDatabase,
  tenantId: string,
  query: AuditExportQuery,
  write: (event: AuditEvent) => Promise<void>,
  shouldStop: () => boolean = () => false
): Promise<number> {
  const filters: (SQL | undefined)[] = [
    eq(auditEvents.tenantId, tenantId),
    query.from ? gte(auditEvents.at, query.from) : undefined,
    query.to ? lte(auditEvents.at, query.to) : undefined,
    query.type ? eq(auditEvents.type, query.type) : undefined,
    query.runId ? eq(auditEvents.runId, query.runId) : undefined,
  ]
  const newestFirst = query.limit !== undefined
  const cap = query.limit ?? Number.POSITIVE_INFINITY
  let count = 0
  let cursor: { at: Date; id: string } | null = null
  while (count < cap && !shouldStop()) {
    const after: SQL | undefined = cursor
      ? newestFirst
        ? or(
            lt(auditEvents.at, cursor.at),
            and(eq(auditEvents.at, cursor.at), lt(auditEvents.id, cursor.id))
          )
        : or(
            gt(auditEvents.at, cursor.at),
            and(eq(auditEvents.at, cursor.at), gt(auditEvents.id, cursor.id))
          )
      : undefined
    const rows = await db
      .select({ event: auditEvents, actorEmail: users.email })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .where(and(...filters, after))
      .orderBy(
        ...(newestFirst
          ? [desc(auditEvents.at), desc(auditEvents.id)]
          : [asc(auditEvents.at), asc(auditEvents.id)])
      )
      .limit(Math.min(AUDIT_EXPORT_BATCH, cap - count, AUDIT_EXPORT_MAX_LIMIT))
    const unseen = await unseenActors(
      db,
      rows.map(r => (r.actorEmail ? null : r.event.actorUserId))
    )
    for (const { event, actorEmail } of rows) {
      await write({
        id: event.id,
        type: event.type,
        at: event.at,
        actorUserId: event.actorUserId,
        actorEmail: actorEmail ?? unseen.get(event.actorUserId ?? '')?.email ?? null,
        runId: event.runId,
        agentKey: event.agentKey,
        domain: event.domain,
        data: event.data,
        actorKind: event.actorKind,
        actorUnit: event.actorUnit,
        actorVia: event.actorVia,
      })
      count += 1
    }
    const last = rows.at(-1)
    if (!last || rows.length < AUDIT_EXPORT_BATCH) break
    cursor = { at: last.event.at, id: last.event.id }
  }
  return count
}

/** One export, its caller already admitted: reads `db` and writes each event through `write`. */
type AuditExportRun = (
  db: AgentsDatabase,
  write: (event: AuditEvent) => Promise<void>,
  shouldStop?: () => boolean
) => Promise<number>

/**
 * `GET /api/agents/audit/export`: the tenant role holds `read ActivityEvent` in the matrix (owner,
 * admin, support in the kit's) or a global admin, else 403. A unit's own admin is not enough,
 * because the record spans every unit. Asserted HERE, when the export is asked for, so the caller
 * learns of a refusal before it opens a stream; the run handed back reads only `tenantId`'s
 * events. Asked of the core matrix (`holdsIn`), not the ability: a unit's grants may add to any
 * subject and must not open the record.
 */
export function exportAuditAs(
  scope: { tenantId: string; auth: RoleView },
  query: AuditExportQuery
): AuditExportRun {
  if (!holdsIn(scope.auth, undefined, 'read', 'ActivityEvent')) {
    throw new ForbiddenError('Only admins can export the audit record')
  }
  const { tenantId } = scope
  return (db, write, shouldStop) => exportAudit(db, tenantId, query, write, shouldStop)
}
