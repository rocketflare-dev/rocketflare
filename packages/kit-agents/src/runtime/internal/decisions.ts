/**
 * `ctx.decide` — typed questions an agent asks about a state, answered with probabilities by
 * the tenant's decisions engine (Jev, Clef, or the chat-model fallback) and recorded in
 * `agent_run_decisions`.
 *
 * **Once per `(run_id, key)`, like `ctx.once` and `ctx.interrupt`.** A retried or resumed
 * `execute` re-enters `run()` from the top and reaches the same `ctx.decide(key, …)` again; the
 * recorded row is returned without a second call, so the run takes the same branch it took before
 * and the engine is billed once. The key is the agent's and must be stable across attempts.
 *
 * **A recorded key with DIFFERENT questions is a bug, and it throws.** Answers to one question set
 * returned for another would be silently wrong — the fingerprint (`questions_hash`) is compared on
 * every replay. A state that changed between attempts is allowed (a search may return different
 * hits); a question that changed is not.
 *
 * Two shapes on top of the raw call, because they are what an agent reaches for first:
 * - `sift` — the same yes/no of every item, one decision; keeps the items at or above `threshold`.
 * - `pick` — one `choice` over the items plus `none`; the item, or null.
 */

import { askEach } from '@rocketflare/kit-ai/decisions/internal/ask-each'
import type { ResolvedDecisions } from '@rocketflare/kit-ai/models/internal/resolve'
import type { ModelCallOptions } from '@rocketflare/kit-ai/models/types'
import { tightenModelCall } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import {
  type AgentRunDecision,
  type DecisionAnswer,
  type DecisionAnswers,
  type DecisionMethod,
  type DecisionQuestion,
  type DecisionRequest,
  decisionAnswerLabel,
  decisionRequestSchema,
} from '@rocketflare/kit-contracts/ai/internal/decisions'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { stableStringify } from '@rocketflare/kit-core/crypto/internal/stable-stringify'
import { traceStep } from '@rocketflare/kit-core/observability/internal/context'
import { decisionAttributes } from '@rocketflare/kit-core/observability/internal/genai-attributes'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, asc, eq } from 'drizzle-orm'
import type { RunMeter } from '../../budgets/internal/meter'
import { recordDecision } from '../../governance/audit'
import type { AgentsDatabase } from '../../internal/database'
import { type AgentRunDecisionRow, agentRunDecisions } from '../../schema'

/** Most items one `sift` asks about. */
export const SIFT_MAX_ITEMS = 100
/** Most items one `pick` chooses between (TypeSafe allows 255 options; one is `none`). */
export const PICK_MAX_ITEMS = 254
/** The option `pick` adds for "none of these". */
export const PICK_NONE = 'none'

/** What `ctx.decide(...)` resolves to. */
export interface Decision {
  decisionId: string
  answers: DecisionAnswers
  provider: string
  method: DecisionMethod
  model: string
  /** True when this attempt read a recorded answer rather than asking. */
  replayed: boolean
}

export interface SiftOptions<T> extends ModelCallOptions {
  items: readonly T[]
  /** The yes/no asked of EVERY item — complete in itself; the item is `` `items[i]` `` in the state. */
  instructions: string | string[]
  criteria?: { true: string; false: string }
  /** Shown to the engine instead of the raw item (keep it small: the state is billed per token). */
  describe?: (item: T) => unknown
  /** Shared context every item is judged against (the question being researched, the customer…). */
  context?: unknown
  /** Keep an item when P(yes) ≥ this. Default 0.5 — the threshold is policy, so it is yours. */
  threshold?: number
}

export interface SiftResult<T> {
  kept: T[]
  /** P(yes) per item, in input order. */
  p: number[]
  decision: Decision
}

export interface PickOptions<T> extends ModelCallOptions {
  items: readonly T[]
  instructions: string | string[]
  /** A stable id per item (an option id: `[A-Za-z0-9_.-]{1,64}`); defaults to the index. */
  idOf?: (item: T, index: number) => string
  /** The description the engine reads for each item — it never sees the id. */
  describe: (item: T) => string
  /** What `none` means, in your words. */
  none?: string
  context?: unknown
}

export interface PickResult<T> {
  item: T | null
  /** The chosen option's probability (of `none` when nothing was picked). */
  p: number
  confidence: number
  decision: Decision
}

/**
 * `ctx.decide` — callable, with the two shapes as properties. `options` (and the same fields on
 * `sift` / `pick`) are the call's `ModelCallOptions`, over the agent's `meta.modelCall`: they pick
 * the engine (`requireConfigured`, `privacy` — a strict decision is traced without its state or
 * answers) and reach the chat fallback's requests (`temperature`). A replayed answer asks nothing.
 */
export interface AgentDecide {
  (key: string, request: DecisionRequest, options?: ModelCallOptions): Promise<Decision>
  sift<T>(key: string, options: SiftOptions<T>): Promise<SiftResult<T>>
  pick<T>(key: string, options: PickOptions<T>): Promise<PickResult<T>>
}

export interface DecideDeps {
  db: AgentsDatabase
  tenantId: string
  runId: string
  userId: string | null
  /** Who the run acts as: what each `decision.made` row records. */
  actor?: Actor
  agentKey: string
  /**
   * Resolved on first use, not per attempt — an agent that never decides never resolves; once per
   * distinct `requireConfigured` / `privacy` pair, because they choose the engine.
   */
  resolve: (options: ModelCallOptions) => Promise<ResolvedDecisions>
  /** The agent's `meta.modelCall`, under every call's own options. */
  modelCall?: ModelCallOptions
  /**
   * The run's meter: checked before every FRESH ask (a replayed answer costs nothing). A decision
   * model's ask is written after it — one `ai_usage` row, `agent:<key>:decide`, carrying the run id; the
   * chat fallback's client is metered per call by `resolve` instead, so it is not counted twice.
   */
  meter: RunMeter
  /** Thin `decision` event into the run's log. */
  emit: (data: unknown) => Promise<void>
}

export class DecisionKeyConflictError extends Error {
  constructor(key: string) {
    super(
      `ctx.decide("${key}") was called with different questions than the answer recorded for this run — a decision key must name ONE question set`
    )
    this.name = 'DecisionKeyConflictError'
  }
}

export function createDecide(deps: DecideDeps): AgentDecide {
  const engines = new Map<string, Promise<ResolvedDecisions>>()
  const engine = (options: ModelCallOptions) => {
    const key = `${options.privacy ?? 'standard'}|${options.requireConfigured === true}`
    let resolved = engines.get(key)
    if (!resolved) {
      resolved = deps.resolve({
        ...(options.privacy && { privacy: options.privacy }),
        ...(options.requireConfigured && { requireConfigured: true }),
      })
      engines.set(key, resolved)
    }
    return resolved
  }

  const auditRun = { agentKey: deps.agentKey, actorUserId: deps.userId, actor: deps.actor }
  return decideWithShapes(async (key, request, callOptions): Promise<Decision> => {
    const options = tightenModelCall(deps.modelCall, callOptions)
    const strict = options.privacy === 'strict'
    const parsed = decisionRequestSchema.parse(request)
    const hash = await questionsHash(parsed.questions)
    const questions = Object.keys(parsed.questions).length

    const recorded = await findDecision(deps.db, deps.tenantId, deps.runId, key)
    if (recorded) {
      if (recorded.questionsHash !== hash) throw new DecisionKeyConflictError(key)
      // A no-op once recorded; it writes the audit row an attempt that failed after the insert left.
      await recordDecision(deps.db, recorded, auditRun)
      return traceStep(
        {
          name: `decide ${key}`,
          kind: 'span',
          attributes: decisionAttributes({
            key,
            method: recorded.method,
            questions,
            questionsHash: hash,
            replayed: true,
          }),
        },
        async () => toDecision(recorded, true)
      )
    }

    const { client, model, provider, method } = await engine(options)
    await deps.meter.check()
    return traceStep(
      {
        name: `decide ${key}`,
        kind: 'llm',
        // A strict decision's state and answers are content: never on the span or below it.
        ...(strict ? { content: false as const } : { input: parsed }),
        attributes: decisionAttributes({
          key,
          method,
          provider,
          model,
          questions,
          questionsHash: hash,
        }),
      },
      async () => {
        const startedAt = Date.now()
        const parts = method === 'llm_self_report' ? null : siftParts(parsed)
        const result = parts
          ? await askEach(parts, part => client.ask(part, { model, ...options }))
          : await client.ask(parsed, { model, ...options })
        const latencyMs = Date.now() - startedAt
        const row = await insertDecision(deps.db, {
          tenantId: deps.tenantId,
          runId: deps.runId,
          key,
          provider,
          method,
          model: result.model,
          request: parsed,
          answers: result.answers,
          usage: result.usage,
          questionsHash: hash,
          latencyMs,
        })
        await recordDecision(deps.db, row, auditRun)
        // The chat fallback's calls are metered one by one inside the client (`resolve` wraps
        // it), failed answers included; a decision model is recorded here, once per ask.
        if (method !== 'llm_self_report') {
          await deps.meter.record({
            feature: `agent:${deps.agentKey}:decide`,
            provider,
            model: result.model,
            usage: result.usage,
          })
        }
        // The event lists answers in the order the questions were ASKED: jsonb keeps object keys in
        // its own order (shortest first), so the row cannot be the source for it.
        await deps.emit(eventData(row, Object.keys(parsed.questions), result.answers))
        return toDecision(row, false)
      },
      decision => ({
        output: summarise(decision.answers),
        attributes: { 'rocketflare.decision.min_confidence': minConfidence(decision.answers) },
      })
    )
  })
}

/**
 * `sift` and `pick` on top of any raw decide — the runtime's, or replay's, which serves
 * recorded answers. One implementation of the shapes is what lets a replay rebuild the SAME
 * request, and so the same `questions_hash`, that the run asked.
 */
export function decideWithShapes(
  raw: (key: string, request: DecisionRequest, options?: ModelCallOptions) => Promise<Decision>
): AgentDecide {
  const decide = raw as AgentDecide

  decide.sift = async <T>(key: string, options: SiftOptions<T>): Promise<SiftResult<T>> => {
    const request = siftRequest(options)
    const decision = await decide(key, request, callOptionsOf(options))
    const threshold = options.threshold ?? 0.5
    const p = options.items.map((_item, i) => decision.answers[siftId(i)]?.noul ?? 0)
    return { kept: options.items.filter((_item, i) => (p[i] ?? 0) >= threshold), p, decision }
  }

  decide.pick = async <T>(key: string, options: PickOptions<T>): Promise<PickResult<T>> => {
    const { request, ids } = pickRequest(options)
    const decision = await decide(key, request, callOptionsOf(options))
    const answer = decision.answers.pick as DecisionAnswer
    const chosen = answer.choice ?? PICK_NONE
    const index = ids.indexOf(chosen)
    return {
      item: index >= 0 ? (options.items[index] as T) : null,
      p: answer.probabilities?.[chosen] ?? 0,
      confidence: answer.confidence,
      decision,
    }
  }

  return decide
}

/** The `ModelCallOptions` fields of a `sift` / `pick` options object. */
function callOptionsOf(options: ModelCallOptions): ModelCallOptions {
  const { privacy, requireConfigured, temperature, reasoning } = options
  return {
    ...(privacy !== undefined && { privacy }),
    ...(requireConfigured !== undefined && { requireConfigured }),
    ...(temperature !== undefined && { temperature }),
    ...(reasoning !== undefined && { reasoning }),
  }
}

// ---- request builders (pure, exported for tests) ---------------------------------------------

const siftId = (i: number) => `item_${i}`

export function siftRequest<T>(options: SiftOptions<T>): DecisionRequest {
  if (options.items.length === 0) throw new Error('sift needs at least one item')
  if (options.items.length > SIFT_MAX_ITEMS) {
    throw new Error(`sift asks about at most ${SIFT_MAX_ITEMS} items per decision`)
  }
  const describe = options.describe ?? ((item: T) => item)
  const instructions = Array.isArray(options.instructions)
    ? options.instructions.join(' ')
    : options.instructions
  const questions: Record<string, DecisionQuestion> = {}
  options.items.forEach((_item, i) => {
    questions[siftId(i)] = {
      type: 'noul',
      instructions: `About \`items[${i}]\`: ${instructions}`,
      ...(options.criteria && { criteria: options.criteria }),
    }
  })
  return {
    state: {
      ...(options.context !== undefined && { context: options.context }),
      items: options.items.map(describe),
    },
    questions,
  }
}

/**
 * A `siftRequest` as one request per item, the same question ids; null for any other request. A
 * decision model asked about `items[7]` of a long list often answers about another item, and one
 * asked about its only item does not. The record keeps the whole request, so a replay is unchanged.
 */
export function siftParts(request: DecisionRequest): DecisionRequest[] | null {
  const state = request.state as { items?: unknown } | null
  const questions = Object.entries(request.questions)
  if (typeof state !== 'object' || !Array.isArray(state?.items)) return null
  const items: unknown[] = state.items
  if (items.length < 2 || questions.length !== items.length) return null
  const parts: DecisionRequest[] = []
  for (const [i, item] of items.entries()) {
    const question = request.questions[siftId(i)]
    const about = `About \`items[${i}]\`: `
    if (question?.type !== 'noul' || typeof question.instructions !== 'string') return null
    if (!question.instructions.startsWith(about)) return null
    const instructions = `About \`items[0]\`: ${question.instructions.slice(about.length)}`
    parts.push({
      state: { ...state, items: [item] },
      questions: { [siftId(i)]: { ...question, instructions } },
    })
  }
  return parts
}

export function pickRequest<T>(options: PickOptions<T>): {
  request: DecisionRequest
  ids: string[]
} {
  if (options.items.length === 0) throw new Error('pick needs at least one item')
  if (options.items.length > PICK_MAX_ITEMS) {
    throw new Error(`pick chooses between at most ${PICK_MAX_ITEMS} items`)
  }
  const ids = options.items.map((item, i) => options.idOf?.(item, i) ?? `item_${i}`)
  if (ids.includes(PICK_NONE) || new Set(ids).size !== ids.length) {
    throw new Error(`pick ids must be unique and must not be "${PICK_NONE}"`)
  }
  const criteria: Record<string, string> = {}
  options.items.forEach((item, i) => {
    criteria[ids[i] as string] = options.describe(item)
  })
  criteria[PICK_NONE] = options.none ?? 'None of the other options fits'
  return {
    ids,
    request: {
      state: options.context ?? {},
      questions: { pick: { type: 'choice', instructions: options.instructions, criteria } },
    },
  }
}

// ---- persistence -----------------------------------------------------------------------------

export async function findDecision(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  key: string
): Promise<AgentRunDecisionRow | undefined> {
  const [row] = await db
    .select()
    .from(agentRunDecisions)
    .where(
      and(
        eq(agentRunDecisions.tenantId, tenantId),
        eq(agentRunDecisions.runId, runId),
        eq(agentRunDecisions.key, key)
      )
    )
    .limit(1)
  return row
}

/** Insert, or — when a concurrent attempt won the race — the row that won. */
async function insertDecision(
  db: AgentsDatabase,
  values: typeof agentRunDecisions.$inferInsert
): Promise<AgentRunDecisionRow> {
  const [inserted] = await db
    .insert(agentRunDecisions)
    .values(values)
    .onConflictDoNothing({ target: [agentRunDecisions.runId, agentRunDecisions.key] })
    .returning()
  if (inserted) return inserted
  const winner = await findDecision(db, values.tenantId, values.runId, values.key)
  if (!winner) throw new Error(`agent_run_decisions: lost a race on "${values.key}" to nobody`)
  return winner
}

export async function listDecisions(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<AgentRunDecision[]> {
  const rows = await db
    .select()
    .from(agentRunDecisions)
    .where(and(eq(agentRunDecisions.tenantId, tenantId), eq(agentRunDecisions.runId, runId)))
    .orderBy(asc(agentRunDecisions.createdAt))
  return rows.map(toAgentRunDecision)
}

export function toAgentRunDecision(row: AgentRunDecisionRow): AgentRunDecision {
  return {
    id: row.id,
    runId: row.runId,
    key: row.key,
    provider: row.provider,
    method: row.method,
    model: row.model,
    request: row.request,
    answers: row.answers,
    questionsHash: row.questionsHash,
    latencyMs: row.latencyMs,
    createdAt: row.createdAt,
  }
}

/**
 * The policy fingerprint: sha256 over the questions with object keys sorted, 12 hex chars (the
 * eval kit's prompt-hash convention). The state is deliberately excluded — every case judged under
 * one rubric shares a hash.
 */
export async function questionsHash(questions: DecisionRequest['questions']): Promise<string> {
  return (await hashToken(stableStringify(questions))).slice(0, 12)
}

export function toDecision(row: AgentRunDecisionRow, replayed: boolean): Decision {
  return {
    decisionId: row.id,
    answers: row.answers,
    provider: row.provider,
    method: row.method,
    model: row.model,
    replayed,
  }
}

function eventData(row: AgentRunDecisionRow, order: string[], answers: DecisionAnswers) {
  return {
    decisionId: row.id,
    key: row.key,
    provider: row.provider,
    method: row.method,
    answers: order.flatMap(id => {
      const answer = answers[id]
      return answer
        ? [
            {
              id,
              type: answer.type,
              answer: decisionAnswerLabel(answer),
              confidence: answer.confidence,
            },
          ]
        : []
    }),
  }
}

function minConfidence(answers: DecisionAnswers): number {
  return Math.min(...Object.values(answers).map(a => a.confidence))
}

function summarise(answers: DecisionAnswers): Record<string, string> {
  return Object.fromEntries(
    Object.entries(answers).map(([id, a]) => [
      id,
      `${decisionAnswerLabel(a)} (${a.confidence.toFixed(2)})`,
    ])
  )
}
