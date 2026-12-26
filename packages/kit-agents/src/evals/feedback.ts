/**
 * Thumbs feedback on AI answers: `recordFeedback` upserts one person's vote on an assistant
 * message or an agent run, `withdrawFeedback` removes it, `listFeedback` is the admin promotion
 * queue and `myFeedback` answers "which of these did I already rate?" for the UI.
 *
 * **The rater must be able to read what they rate**, and that is checked here rather than trusted:
 * a message belongs to the rater's OWN conversation (another member's thread is 404, admins
 * included), a run is the rater's own unless they are admin-level. A foreign or unknown
 * id is a 404, never a 403, so an id cannot be probed.
 *
 * Every vote also lands in the rated answer's TRACE as a zero-length `feedback` span under the
 * trace's root, with `rocketflare.feedback.rating` on it — the CLI's `traces show <id>` prints
 * it, and a backend can join thumbs to the generation they judged. A span rather than an OTLP span
 * event because the local store has no events column and the recorder no events API; a finished
 * child span carries the same facts and every backend renders it. No root recorded (pruned, or
 * tracing produced nothing) → the vote is still stored, just not traced.
 *
 * A route calls the `…As` entries, handed the caller's `auth`: each asserts its own CASL action
 * first — `create Feedback` (every member) for a vote, a withdrawal and "my votes", `read
 * Feedback` (admin-level) for the queue — and derives the rater (`feedbackActorOf`) from the auth
 * context, never from the request.
 */

import { conversations, messages } from '@rocketflare/kit-ai/schema'
import {
  type CreateFeedbackRequest,
  type Feedback,
  type FeedbackListQuery,
  type FeedbackListResponse,
  type FeedbackTarget,
  feedbackListResponseSchema,
  feedbackSchema,
} from '@rocketflare/kit-contracts/ai/evals'
import { paginationMeta } from '@rocketflare/kit-contracts/pagination'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { newestFirst } from '@rocketflare/kit-core/db/internal/order'
import { NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { ATTR } from '@rocketflare/kit-core/observability/internal/genai-attributes'
import {
  rootSpanIdForRun,
  traceIdForRun,
} from '@rocketflare/kit-core/observability/internal/trace-ids'
import type { Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { aiSpans } from '@rocketflare/kit-core/schema'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, count, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm'
import type { AgentsDatabase } from '../internal/database'
import { adminUnitsOf, isTenantRunAdmin, type RunViewer } from '../runs/internal/visibility'
import { type AiFeedbackRow, agentRuns, aiFeedback } from '../schema'

interface FeedbackActor {
  tenantId: string
  userId: string
  /** Admin-level raters may rate any run in the tenant (they can read every run). */
  isAdmin: boolean
  /** The units a domain grant makes this rater admin of: they may rate those units' runs too. */
  adminUnits?: readonly string[]
}

function toFeedback(row: AiFeedbackRow): Feedback {
  return {
    id: row.id,
    target: row.target,
    targetId: row.targetId,
    rating: row.rating,
    comment: row.comment,
    userId: row.userId,
    traceId: row.traceId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

interface RatedTarget {
  traceId: string | null
  /** The span the feedback span hangs under, when it is known without a lookup (a run's root). */
  rootSpanId: string | null
  runId?: string
  conversationId?: string
}

/** The rated row, or a 404 when this actor cannot read it. */
async function readableTarget(
  db: AgentsDatabase,
  actor: FeedbackActor,
  target: FeedbackTarget,
  targetId: string
): Promise<RatedTarget> {
  if (target === 'message') {
    const [row] = await db
      .select({ traceId: messages.traceId, conversationId: messages.conversationId })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(messages.tenantId, actor.tenantId),
          eq(messages.id, targetId),
          eq(messages.role, 'assistant'),
          eq(conversations.tenantId, actor.tenantId),
          // A thread is its owner's — admins included — so only they can rate its answers.
          eq(conversations.userId, actor.userId)
        )
      )
      .limit(1)
    if (!row) throw new NotFoundError('Message not found', 'message_not_found')
    return { traceId: row.traceId, rootSpanId: null, conversationId: row.conversationId }
  }
  const run = await db.query.agentRuns.findFirst({
    columns: { id: true, traceId: true, requestedByUserId: true, domain: true },
    where: and(eq(agentRuns.tenantId, actor.tenantId), eq(agentRuns.id, targetId)),
  })
  const readable =
    run &&
    (actor.isAdmin ||
      run.requestedByUserId === actor.userId ||
      (actor.adminUnits ?? []).includes(run.domain))
  if (!run || !readable) {
    throw new NotFoundError('Agent run not found', 'agent_run_not_found')
  }
  return {
    traceId: run.traceId ?? traceIdForRun(run.id),
    rootSpanId: rootSpanIdForRun(run.id),
    runId: run.id,
  }
}

/** The recorded root of a trace, tenant-scoped; null when it was never stored or has been pruned. */
async function rootSpanOf(
  db: KitDatabase,
  tenantId: string,
  traceId: string
): Promise<string | null> {
  const [row] = await db
    .select({ spanId: aiSpans.spanId })
    .from(aiSpans)
    .where(
      and(
        eq(aiSpans.tenantId, tenantId),
        eq(aiSpans.traceId, traceId),
        isNull(aiSpans.parentSpanId)
      )
    )
    .limit(1)
  return row?.spanId ?? null
}

async function recordFeedback(
  db: AgentsDatabase,
  tracer: Tracer,
  actor: FeedbackActor,
  input: CreateFeedbackRequest
): Promise<Feedback> {
  const rated = await readableTarget(db, actor, input.target, input.targetId)
  const comment = input.comment ? input.comment : null
  const [row] = await db
    .insert(aiFeedback)
    .values({
      tenantId: actor.tenantId,
      target: input.target,
      targetId: input.targetId,
      rating: input.rating,
      comment,
      userId: actor.userId,
      traceId: rated.traceId,
    })
    .onConflictDoUpdate({
      target: [aiFeedback.tenantId, aiFeedback.target, aiFeedback.targetId, aiFeedback.userId],
      set: { rating: input.rating, comment, traceId: rated.traceId, updatedAt: new Date() },
    })
    .returning()
  if (!row) throw new Error('ai_feedback: upsert returned no row')

  if (tracer.enabled && rated.traceId) {
    const parentSpanId = rated.rootSpanId ?? (await rootSpanOf(db, actor.tenantId, rated.traceId))
    if (parentSpanId) {
      const span = tracer.startTrace({
        name: 'feedback',
        spanName: 'feedback',
        kind: 'span',
        traceId: rated.traceId,
        parentSpanId,
        tenantId: actor.tenantId,
        userId: actor.userId,
        runId: rated.runId,
        conversationId: rated.conversationId,
        // The comment is what a person wrote about somebody's answer: content, so it goes where
        // `OBSERVABILITY_CAPTURE_CONTENT` governs it rather than into the attributes.
        input: comment ?? undefined,
      })
      span.setAttributes({
        [ATTR.feedbackRating]: input.rating,
        [ATTR.feedbackTarget]: input.target,
      })
      span.end()
    }
  }
  return toFeedback(row)
}

/** Withdraw this actor's vote. Idempotent: nothing to withdraw is still a success. */
async function withdrawFeedback(
  db: AgentsDatabase,
  actor: FeedbackActor,
  target: FeedbackTarget,
  targetId: string
): Promise<void> {
  await db
    .delete(aiFeedback)
    .where(
      and(
        eq(aiFeedback.tenantId, actor.tenantId),
        eq(aiFeedback.target, target),
        eq(aiFeedback.targetId, targetId),
        eq(aiFeedback.userId, actor.userId)
      )
    )
}

/** This actor's own votes on the given targets — what the UI needs to draw the thumbs' state. */
async function myFeedback(
  db: AgentsDatabase,
  actor: FeedbackActor,
  target: FeedbackTarget,
  targetIds: string[]
): Promise<Feedback[]> {
  if (targetIds.length === 0) return []
  const rows = await db
    .select()
    .from(aiFeedback)
    .where(
      and(
        eq(aiFeedback.tenantId, actor.tenantId),
        eq(aiFeedback.userId, actor.userId),
        eq(aiFeedback.target, target),
        inArray(aiFeedback.targetId, targetIds)
      )
    )
  return rows.map(toFeedback)
}

/** Every vote in the tenant, newest first — the admin promotion queue. */
async function listFeedback(
  db: AgentsDatabase,
  tenantId: string,
  query: FeedbackListQuery
): Promise<FeedbackListResponse> {
  const filters: SQL[] = [eq(aiFeedback.tenantId, tenantId)]
  if (query.rating) filters.push(eq(aiFeedback.rating, query.rating === 'up' ? 1 : -1))
  if (query.target) filters.push(eq(aiFeedback.target, query.target))
  const where = and(...filters)
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(aiFeedback)
      .where(where)
      .orderBy(newestFirst(aiFeedback.createdAt), desc(aiFeedback.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ value: count() }).from(aiFeedback).where(where),
  ])
  return {
    items: rows.map(toFeedback),
    pagination: paginationMeta(query.page, query.pageSize, Number(total?.value ?? 0)),
  }
}

/** Who rates, in which tenant. `tenantId` is the auth context's, never the request's. */
interface FeedbackScope {
  db: AgentsDatabase
  tenantId: string
  /** Its `ability` (asserted) and the role views that decide which runs the rater may read. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & RunViewer
  /** The app's units (`unitsOf(c)`): without the chat unit a message target is a 404. */
  units?: readonly CoreUnit[]
}

/**
 * Whether the app registers the chat unit (`kit:chat`), whose `messages` a message target reads.
 * Without it the table is gone, so a message id is as unknown as a made-up one. `undefined` (a
 * caller that passes no units) keeps the behaviour from before chat was a unit of its own.
 */
function hasChat(units: readonly CoreUnit[] | undefined): boolean {
  return units === undefined || units.some(unit => unit.id === KIT_UNIT_IDS.chat)
}

/** The rater as the target rules read them: admin-level, and the units a grant makes them admin of. */
function feedbackActorOf(tenantId: string, auth: RunViewer): FeedbackActor {
  return {
    tenantId,
    userId: auth.user.id,
    isAdmin: isTenantRunAdmin(auth),
    adminUnits: adminUnitsOf(auth),
  }
}

/** `POST /api/feedback`: `create Feedback` (403), then a target the rater can read (404). */
export async function recordFeedbackAs(
  deps: FeedbackScope & { tracer: Tracer },
  input: CreateFeedbackRequest
): Promise<Feedback> {
  assertCan(deps.auth.ability, 'create', 'Feedback')
  if (input.target === 'message' && !hasChat(deps.units)) {
    throw new NotFoundError('Message not found', 'message_not_found')
  }
  const actor = feedbackActorOf(deps.tenantId, deps.auth)
  return feedbackSchema.parse(await recordFeedback(deps.db, deps.tracer, actor, input))
}

/** `DELETE /api/feedback/:target/:targetId`: `create Feedback` (403); the caller's own vote only. */
export async function withdrawFeedbackAs(
  deps: FeedbackScope,
  target: FeedbackTarget,
  targetId: string
): Promise<void> {
  assertCan(deps.auth.ability, 'create', 'Feedback')
  await withdrawFeedback(deps.db, feedbackActorOf(deps.tenantId, deps.auth), target, targetId)
}

/** `GET /api/feedback/mine`: `create Feedback` (403); the caller's own votes on those targets. */
export async function myFeedbackAs(
  deps: FeedbackScope,
  target: FeedbackTarget,
  targetIds: string[]
): Promise<Feedback[]> {
  assertCan(deps.auth.ability, 'create', 'Feedback')
  return myFeedback(deps.db, feedbackActorOf(deps.tenantId, deps.auth), target, targetIds)
}

/** `GET /api/feedback`: `read Feedback` (admin-level, 403); every vote in the tenant. */
export async function listFeedbackAs(
  deps: Pick<FeedbackScope, 'db' | 'tenantId'> & { auth: Pick<AuthContext, 'ability' | 'actor'> },
  query: FeedbackListQuery
): Promise<FeedbackListResponse> {
  assertCan(deps.auth.ability, 'read', 'Feedback')
  return feedbackListResponseSchema.parse(await listFeedback(deps.db, deps.tenantId, query))
}
