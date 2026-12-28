/**
 * Settling knowledge review items: a person's `confirm` / `reject` / `prefer` on a fact, and
 * `merge` / `promote` / `keepSeparate` on a staging entity. `change` and `undo` are `change.ts`; what
 * `undo` reads is written here, on every fact an action decides about (`decisionSql`).
 *
 * **Who.** The item's reviewer (`reviewerUserId` — the document's owner, or the person who
 * connected the integration), or anyone with `manage KnowledgeFact` (admin+). Somebody else gets
 * 403 — but only once the item is visible to them: a fact whose document they cannot see, or an
 * entity they may not see, is the 404 an absent one is.
 *
 * **What a person decides survives re-extraction.** `reject` and `prefer` write `rejected`, and
 * `confirm` / `prefer` set `confirmed_by` / `confirmed_at`. Re-extraction of OTHER documents never
 * touches them (`removeDocumentFacts` deletes only the re-read document's facts); re-extracting
 * the fact's OWN document keeps a decided fact and matches the new reading to it by entity, key
 * and value (`extract.ts`, step 2) — only a fact the new text no longer states goes.
 *
 * **`replace` is the other way to settle a disagreement**: both were right, one after the other. The
 * chosen fact gets a start (`valid_from`, marked as a person's) and the others are `superseded` by
 * it. No end is written on them: it is worked out from the start of what replaced them
 * (`validToSql`), so rejecting or deleting the replacement restores them whole. They are marked
 * confirmed, which is what keeps them through a new reading of their documents.
 *
 * **Only what the reviewer can see is touched by choice.** `prefer` rejects the conflicts the
 * reviewer can see; one from a document hidden from them stays linked, so the preferred fact
 * stays `conflicting` for the admins who can see both sides. `reject` unlinks the rejected fact
 * from EVERY conflict, hidden ones included: a fact disagreeing with a rejected one is incoherent,
 * and restoring it reveals nothing to the reviewer (`affected` lists only facts they can see).
 *
 * **`prefer` never decides for somebody else.** Rejecting the other sides is settling them, so a
 * reader without `manage KnowledgeFact` may prefer only when every visible conflict is an item
 * they review and no other person confirmed; otherwise the whole action is a 403
 * `fact_conflict_needs_admin` and nothing changes — the conflict stays open for an admin, and the
 * reader can still `reject` their own side (`assertMaySettleConflicts`).
 *
 * **Merge and promote** move a staging entity's facts onto another entity, then decide again,
 * with `decideFactState`, every key BOTH held answerable facts for — the two may now agree
 * (corroboration) or disagree (a new conflict), reading the value verdicts a decision model gave
 * either side (`knowledge_value_judgements`, moved along). Keys only one side held keep their states. These
 * are person actions over HTTP, so there is no approval gate: `Tool.requiresApproval` is the gate
 * an AGENT tool would need, and none is exposed. Nothing here writes a domain column — promoting
 * records `promoted_type` / `promoted_id` on the staging row and re-points the facts.
 *
 * **Every action nudges** after its transaction commits (`realtime`, trailing; `notify.ts`):
 * `entity.changed { entity: 'knowledge', id }` tenant-wide, so the list and an open entity page
 * refetch, and `knowledge-review-count` to the reviewers of what moved, so their badge does. The payload is an id; what a reader then sees is what their own refetch returns.
 */
import {
  type EntityActionResponse,
  type EntityTarget,
  type FactReviewAction,
  type FactReviewRequest,
  type FactReviewResponse,
  type FactState,
  factStart,
  PROMOTE_CANDIDATES_MAX,
  type PromoteCandidatesResponse,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { asAppDatabase } from '@rocketflare/kit-core/db/client'
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@rocketflare/kit-core/http/errors'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { and, asc, eq, getTableColumns, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import {
  type KnowledgeEntityRow,
  type KnowledgeFactRow,
  knowledgeEntities,
  knowledgeFacts,
} from '../../../schema'
import type { AiKnowledgeDatabase } from '../../internal/database'
import type { FactDecision } from '../../tables/knowledge-facts'
import { normaliseName } from '../entities'
import { restoredStateSql } from '../facts-sql'
import { loadJudged, moveJudgements } from '../judgements'
import { decideFactState, type HeldFact } from '../state'
import { factCompareKey, valueRefOf } from '../values'
import {
  type EntityRef,
  type ReviewReader,
  readVisibleEntity,
  readVisibleFact,
  refKey,
  selectFacts,
  toFact,
  toKnowledgeEntity,
  viewState,
} from './facts-read'
import { nudgeKnowledgeChange, reviewersOfEntity, reviewersOfFacts } from './notify'
import { type EntityTypeUnit, openEntityType } from './registry'
import { resolverFor, rowSearchFor } from './resolve'

export const ANSWERABLE: readonly FactState[] = ['accepted', 'unconfirmed', 'conflicting']

/**
 * The nudges every action sends (`notify.ts`): `knowledge` tenant-wide for the pages, and the
 * badge count to the reviewers of what moved.
 */
export async function nudgeAfter(
  db: AiKnowledgeDatabase,
  realtime: Realtime | undefined,
  tenantId: string,
  id: string,
  reviewers: {
    factIds?: readonly string[]
    entities?: readonly EntityRef[]
    users?: (string | null)[]
  }
) {
  // No hub, nobody to nudge: skip the reviewer reads too.
  if (!realtime?.hub) return
  const users = [...(reviewers.users ?? [])]
  if (reviewers.factIds) users.push(...(await reviewersOfFacts(db, tenantId, reviewers.factIds)))
  for (const entity of reviewers.entities ?? []) {
    users.push(...(await reviewersOfEntity(db, tenantId, entity)))
  }
  nudgeKnowledgeChange(realtime, tenantId, users, id)
}

export function assertMayReview(reader: ReviewReader, reviewerUserId: string | null) {
  if (reader.canManage || reviewerUserId === reader.userId) return
  throw new ForbiddenError('Only the reviewer of this item or an admin can settle it')
}

// ── Facts ─────────────────────────────────────────────────────────────────────────────────────

/**
 * `prefer` and `replace` set aside every visible conflict, so a reader who cannot manage may prefer only when
 * each of them is an item they could settle directly AND no other person has confirmed it. One
 * that fails is a 403 for the whole action (inside the transaction, so nothing is written): the
 * conflict stays for an admin, and the reader may still `reject` their own side.
 */
export async function assertMaySettleConflicts(
  tx: AiKnowledgeDatabase,
  reader: ReviewReader,
  ids: string[]
) {
  if (reader.canManage || ids.length === 0) return
  const others = await tx
    .select({
      reviewerUserId: knowledgeFacts.reviewerUserId,
      confirmedBy: knowledgeFacts.confirmedBy,
      confirmedAt: knowledgeFacts.confirmedAt,
    })
    .from(knowledgeFacts)
    .where(and(eq(knowledgeFacts.tenantId, reader.scope.tenantId), inArray(knowledgeFacts.id, ids)))
  const blocked = others.some(
    o =>
      o.reviewerUserId !== reader.userId ||
      (o.confirmedAt !== null && o.confirmedBy !== reader.userId)
  )
  if (blocked) {
    throw new ForbiddenError(
      'A fact this disagrees with is not yours to set aside, so an admin decides between them — you can still mark this one as not right',
      ERROR_CODES.factConflictNeedsAdmin
    )
  }
}

/** One person's decision, as every fact it touches records it. */
export interface Deciding {
  id: string
  by: string
  at: Date
}

export const deciding = (by: string): Deciding => ({ id: crypto.randomUUID(), by, at: new Date() })

/** `decision` for a fact being decided about: what it was, for `undo`. Read before the update writes. */
export function decisionSql(d: Deciding): SQL<FactDecision> {
  const f = knowledgeFacts
  return sql<FactDecision>`jsonb_build_object('id', ${d.id}::text, 'by', ${d.by}::text, 'at', ${d.at.toISOString()}::text, 'before', jsonb_build_object('confirmedBy', ${f.confirmedBy}, 'confirmedAt', ${f.confirmedAt}, 'validFrom', ${f.validFrom}, 'validFromSet', ${f.validFromSet}, 'decision', ${f.decision}))`
}

/**
 * Take one fact out of its disagreements inside `tx`, as `rejected` or as `superseded` by a later
 * one: it leaves every conflict, and a fact left conflicting with nothing returns to `accepted` /
 * `unconfirmed`. Returns the ids whose state or links changed (the fact itself included).
 */
export async function setAside(
  tx: AiKnowledgeDatabase,
  tenantId: string,
  id: string,
  by: Deciding,
  as:
    | { state: 'rejected' }
    | { state: 'superseded'; supersededById: string; confirmedBy: string; confirmedAt: Date }
): Promise<Set<string>> {
  const touched = new Set<string>([id])
  await tx
    .update(knowledgeFacts)
    .set({ ...as, conflictsWith: [], decision: decisionSql(by), updatedAt: new Date() })
    .where(and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.id, id)))
  const unlinked = await tx
    .update(knowledgeFacts)
    .set({
      conflictsWith: sql`array_remove(${knowledgeFacts.conflictsWith}, ${id}::uuid)`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeFacts.tenantId, tenantId),
        sql`${id}::uuid = any(${knowledgeFacts.conflictsWith})`
      )
    )
    .returning({ id: knowledgeFacts.id })
  for (const r of unlinked) touched.add(r.id)
  if (unlinked.length > 0) {
    await tx
      .update(knowledgeFacts)
      .set({ state: restoredStateSql })
      .where(
        and(
          eq(knowledgeFacts.tenantId, tenantId),
          inArray(
            knowledgeFacts.id,
            unlinked.map(r => r.id)
          ),
          eq(knowledgeFacts.state, 'conflicting'),
          sql`cardinality(${knowledgeFacts.conflictsWith}) = 0`
        )
      )
  }
  return touched
}

/** Reject one fact inside `tx`; what it had superseded returns too. As {@link setAside}. */
export async function rejectFact(
  tx: AiKnowledgeDatabase,
  tenantId: string,
  id: string,
  by: Deciding
): Promise<Set<string>> {
  const touched = await setAside(tx, tenantId, id, by, { state: 'rejected' })
  const restored = await tx
    .update(knowledgeFacts)
    .set({ state: restoredStateSql, supersededById: null, updatedAt: new Date() })
    .where(
      and(
        eq(knowledgeFacts.tenantId, tenantId),
        eq(knowledgeFacts.supersededById, id),
        eq(knowledgeFacts.state, 'superseded')
      )
    )
    .returning({ id: knowledgeFacts.id })
  for (const r of restored) touched.add(r.id)
  return touched
}

/**
 * The first day of the fact that replaced `others`: the reviewer's, else its own. It must leave
 * each of them a day to have been true, and come before the fact's own end.
 */
export async function replacementStart(
  tx: AiKnowledgeDatabase,
  tenantId: string,
  fact: Pick<KnowledgeFactRow, 'validFrom' | 'validTo' | 'observedAt'>,
  others: string[],
  since: string | undefined
): Promise<Date> {
  const day = since ?? factStart(fact)
  const start = new Date(`${day}T00:00:00Z`)
  const starts = await tx
    .select({ validFrom: knowledgeFacts.validFrom })
    .from(knowledgeFacts)
    .where(and(eq(knowledgeFacts.tenantId, tenantId), inArray(knowledgeFacts.id, others)))
  if (
    starts.some(o => o.validFrom && o.validFrom >= start) ||
    (fact.validTo && fact.validTo < start)
  ) {
    throw new BadRequestError(
      'That date does not fit the dates these facts already have: choose a day after the earlier one began',
      ERROR_CODES.factSinceInvalid
    )
  }
  return start
}

/**
 * `POST /api/knowledge/facts/:id/review`. The order is the contract: visible (else 404) → may
 * review (else 403) → reviewable (409 `fact_not_reviewable` for `rejected` / `superseded`;
 * `confirm` on a fact conflicting in the reader's view is 409 `fact_conflicting`; `replace` on one
 * that is not, 409 `fact_not_conflicting`) → write.
 */
export async function reviewFact(
  db: AiKnowledgeDatabase,
  reader: ReviewReader,
  factId: string,
  {
    action,
    since,
  }: Pick<FactReviewRequest, 'since'> & {
    action: Exclude<FactReviewAction, 'change' | 'undo'>
  },
  realtime?: Realtime
): Promise<FactReviewResponse> {
  const { scope } = reader
  const before = await readVisibleFact(db, scope, factId)
  assertMayReview(reader, before.row.reviewerUserId)
  // In the reader's view: a fact superseded only by one they cannot see is reviewable for them.
  const viewed = viewState(before)
  if (!ANSWERABLE.includes(viewed)) {
    throw new ConflictError(
      `This fact is ${viewed} — there is nothing left to review`,
      ERROR_CODES.factNotReviewable
    )
  }
  if (action === 'confirm' && viewed === 'conflicting') {
    throw new ConflictError(
      'Another source disagrees with this fact: choose it with "prefer", or "reject" it',
      ERROR_CODES.factConflicting
    )
  }

  if (action === 'replace' && before.visibleConflicts.length === 0) {
    throw new ConflictError(
      'No other source disagrees with this fact, so it replaces nothing',
      ERROR_CODES.factNotConflicting
    )
  }

  const by = deciding(reader.userId)
  const touched = await db.transaction(async tx => {
    const ids = new Set<string>([factId])
    if (action === 'reject') {
      for (const id of await rejectFact(tx, scope.tenantId, factId, by)) ids.add(id)
      return ids
    }
    if (action === 'prefer') {
      await assertMaySettleConflicts(tx, reader, before.visibleConflicts)
      for (const other of before.visibleConflicts) {
        for (const id of await rejectFact(tx, scope.tenantId, other, by)) ids.add(id)
      }
    }
    let start: Date | undefined
    if (action === 'replace') {
      const others = before.visibleConflicts
      await assertMaySettleConflicts(tx, reader, others)
      start = await replacementStart(tx, scope.tenantId, before.row, others, since)
      const settled = { confirmedBy: by.by, confirmedAt: by.at }
      for (const other of others) {
        const as = { state: 'superseded' as const, supersededById: factId, ...settled }
        for (const id of await setAside(tx, scope.tenantId, other, by, as)) ids.add(id)
      }
    }
    // confirm, or the chosen side of a prefer or a replace: confirmed by this person; still `conflicting` only
    // while a conflict the reader could not see remains linked, and still `superseded` while the
    // later fact they could not see stands.
    await tx
      .update(knowledgeFacts)
      .set({
        state: sql`case when ${knowledgeFacts.state} = 'superseded' and ${knowledgeFacts.supersededById} is not null then 'superseded' when cardinality(${knowledgeFacts.conflictsWith}) > 0 then 'conflicting' else 'accepted' end`,
        ...(start && { validFrom: start, validFromSet: true }),
        decision: decisionSql(by),
        confirmedBy: by.by,
        confirmedAt: by.at,
        updatedAt: new Date(),
      })
      .where(and(eq(knowledgeFacts.tenantId, scope.tenantId), eq(knowledgeFacts.id, factId)))
    return ids
  })
  await nudgeAfter(db, realtime, scope.tenantId, factId, { factIds: [...touched] })

  const after = await selectFacts(db, scope, inArray(knowledgeFacts.id, [...touched]))
  const fact = after.find(f => f.row.id === factId)
  if (!fact) throw new NotFoundError('Fact not found')
  return {
    fact: toFact(fact),
    affected: after.filter(f => f.row.id !== factId).map(toFact),
  }
}

// ── Recomputing a key after a merge ───────────────────────────────────────────────────────────

/**
 * Decide again every answerable fact of one entity and key, oldest first, exactly as extraction
 * would have had they arrived in that order: each against the ones before it (`decideFactState`).
 * A fact a person confirmed counts as fully confident. `rejected` and `superseded` facts are
 * history and keep their state.
 */
export async function recomputeKey(
  tx: AiKnowledgeDatabase,
  tenantId: string,
  ref: EntityRef,
  key: string
): Promise<void> {
  const facts = await tx
    .select()
    .from(knowledgeFacts)
    .where(
      and(
        eq(knowledgeFacts.tenantId, tenantId),
        eq(knowledgeFacts.entityKind, ref.kind),
        eq(knowledgeFacts.entityType, ref.type),
        eq(knowledgeFacts.entityId, ref.id),
        eq(knowledgeFacts.key, key),
        inArray(knowledgeFacts.state, [...ANSWERABLE])
      )
    )
    .orderBy(asc(knowledgeFacts.observedAt), asc(knowledgeFacts.createdAt))
  interface Next {
    state: FactState
    conflictsWith: Set<string>
    supersededById: string | null
  }
  const next = new Map<string, Next>()
  const held: HeldFact[] = []
  const { judged } = await loadJudged(tx, tenantId, ref, key)
  for (const f of facts) {
    const decision = decideFactState(
      {
        valueKey: factCompareKey(f),
        confidence: f.confirmedAt ? 1 : f.confidence,
        validFrom: f.validFrom,
        validTo: f.validTo,
      },
      held
        .filter(h => ANSWERABLE.includes(next.get(h.id)?.state ?? h.state))
        .map(h => ({ ...h, state: next.get(h.id)?.state ?? h.state })),
      judged
    )
    next.set(f.id, {
      state: decision.state,
      conflictsWith: new Set(decision.conflictsWith),
      supersededById: decision.supersededBy,
    })
    for (const id of decision.conflictsWith) {
      const n = next.get(id)
      if (n) {
        n.state = 'conflicting'
        n.conflictsWith.add(f.id)
      }
    }
    for (const id of decision.supersedes) {
      const n = next.get(id)
      if (n) {
        n.state = 'superseded'
        n.supersededById = f.id
        n.conflictsWith.clear()
      }
    }
    for (const id of decision.confirms) {
      const n = next.get(id)
      if (n?.state === 'unconfirmed') n.state = 'accepted'
    }
    held.push({
      id: f.id,
      state: decision.state,
      valueKey: factCompareKey(f),
      validFrom: f.validFrom,
      validTo: f.validTo,
    })
  }
  for (const [id, n] of next) {
    await tx
      .update(knowledgeFacts)
      .set({
        state: n.state,
        conflictsWith: [...n.conflictsWith],
        supersededById: n.supersededById,
        updatedAt: new Date(),
      })
      .where(and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.id, id)))
  }
}

/** Keys with answerable facts on this entity. */
async function answerableKeys(
  tx: AiKnowledgeDatabase,
  tenantId: string,
  ref: EntityRef
): Promise<Set<string>> {
  const rows = await tx
    .selectDistinct({ key: knowledgeFacts.key })
    .from(knowledgeFacts)
    .where(
      and(
        eq(knowledgeFacts.tenantId, tenantId),
        eq(knowledgeFacts.entityKind, ref.kind),
        eq(knowledgeFacts.entityType, ref.type),
        eq(knowledgeFacts.entityId, ref.id),
        inArray(knowledgeFacts.state, [...ANSWERABLE])
      )
    )
  return new Set(rows.map(r => r.key))
}

/**
 * Re-point the facts that NAME `from` (`value_ref`) at `to`. Only a key that already held a fact
 * naming `to` can change its answer, since those now agree: these are returned, to decide again.
 */
async function moveReferences(
  tx: AiKnowledgeDatabase,
  tenantId: string,
  from: EntityRef,
  to: EntityRef
): Promise<{ ref: EntityRef; key: string }[]> {
  const columns = {
    kind: knowledgeFacts.entityKind,
    type: knowledgeFacts.entityType,
    id: knowledgeFacts.entityId,
    key: knowledgeFacts.key,
  }
  const naming = (ref: EntityRef) =>
    and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.valueRef, valueRefOf(ref)))
  const named = await tx.selectDistinct(columns).from(knowledgeFacts).where(naming(to))
  const moved = await tx
    .update(knowledgeFacts)
    .set({ valueRef: valueRefOf(to), updatedAt: new Date() })
    .where(naming(from))
    .returning(columns)
  const slot = (r: (typeof moved)[number]) => JSON.stringify([r.kind, r.type, r.id, r.key])
  const movedSlots = new Set(moved.map(slot))
  return named
    .filter(r => movedSlots.has(slot(r)))
    .map(({ key, ...ref }) => ({ ref, key }))
    .sort((a, b) => (refKey(a.ref) + a.key < refKey(b.ref) + b.key ? -1 : 1))
}

/**
 * Re-point every fact of `from`, and every fact that names it, at `to`; then recompute the keys
 * both held and the keys whose sides now name one entity. `affected` holds the other entities
 * whose facts were decided again.
 */
async function moveFacts(
  tx: AiKnowledgeDatabase,
  tenantId: string,
  from: EntityRef,
  to: EntityRef
): Promise<{ moved: number; recomputedKeys: string[]; affected: EntityRef[] }> {
  const fromKeys = await answerableKeys(tx, tenantId, from)
  const toKeys = await answerableKeys(tx, tenantId, to)
  const moved = await tx
    .update(knowledgeFacts)
    .set({ entityKind: to.kind, entityType: to.type, entityId: to.id, updatedAt: new Date() })
    .where(
      and(
        eq(knowledgeFacts.tenantId, tenantId),
        eq(knowledgeFacts.entityKind, from.kind),
        eq(knowledgeFacts.entityType, from.type),
        eq(knowledgeFacts.entityId, from.id)
      )
    )
    .returning({ id: knowledgeFacts.id })
  await moveJudgements(tx, tenantId, from, to)
  const renamed = await moveReferences(tx, tenantId, from, to)
  const both = [...fromKeys].filter(k => toKeys.has(k)).sort()
  for (const key of both) await recomputeKey(tx, tenantId, to, key)
  const affected = new Map<string, EntityRef>()
  for (const { ref, key } of renamed) {
    if (refKey(ref) === refKey(to) && both.includes(key)) continue
    await recomputeKey(tx, tenantId, ref, key)
    affected.set(refKey(ref), ref)
  }
  return { moved: moved.length, recomputedKeys: both, affected: [...affected.values()] }
}

// ── Entities ──────────────────────────────────────────────────────────────────────────────────

/** The source of a merge / promote / keep-separate: visible (404), the reader's to settle (403). */
async function settleableEntity(
  db: AiKnowledgeDatabase,
  reader: ReviewReader,
  id: string
): Promise<KnowledgeEntityRow> {
  const row = await readVisibleEntity(db, reader.scope, id)
  if (!row) throw new NotFoundError('Entity not found')
  assertMayReview(reader, row.reviewerUserId)
  if (row.mergedInto || row.promotedId) {
    throw new ConflictError('This entity was already merged or promoted', ERROR_CODES.entitySettled)
  }
  return row
}

const targetNotFound = () =>
  new BadRequestError(
    'The target entity does not exist in this workspace (or is of another type)',
    ERROR_CODES.entityTargetNotFound
  )

/**
 * Does `id` name a row of `type` in this tenant? Through the registration's table (by its id
 * column), else its `resolve` over the entity's own names. A type with neither cannot be
 * promoted to.
 */
async function domainRowExists(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  entity: KnowledgeEntityRow,
  id: string
): Promise<boolean> {
  const reg = openEntityType(units, scope, entity.type)
  if (reg?.table) {
    const columns = getTableColumns(reg.table)
    const idColumn = (reg.idColumn ?? columns.id) as AnyPgColumn
    const tenantColumn = columns.tenantId as AnyPgColumn
    const [row] = await db
      .select({ id: sql<string>`${idColumn}::text` })
      .from(reg.table)
      .where(and(eq(tenantColumn, scope.tenantId), sql`${idColumn}::text = ${id}`))
      .limit(1)
    return Boolean(row)
  }
  const resolver = reg ? resolverFor(reg) : null
  if (!resolver) {
    throw new BadRequestError(
      `Entity type ${entity.type} has no table or resolver to promote to`,
      ERROR_CODES.entityTypeNotPromotable
    )
  }
  for (const name of [entity.name, ...entity.aliases]) {
    const found = await resolver(name, {
      db: asAppDatabase(db),
      access: { ...scope, bypass: true },
      limit: 20,
    })
    if (found.some(c => c.id === id)) return true
  }
  return false
}

/**
 * `GET /api/knowledge/entities/:id/promote-candidates?q=` — the Promote picker: the type's rows
 * matching `q`, or the entity's own name when `q` is empty, best first. Same gate as promoting
 * (`settleableEntity`: visible, open, and the reader's item or a manager's). The search runs in
 * the READER's scope, so a resolver that honours visibility shows a row only to who may see it.
 */
export async function promoteCandidates(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  reader: ReviewReader,
  entityId: string,
  q: string | undefined
): Promise<PromoteCandidatesResponse> {
  const entity = await settleableEntity(db, reader, entityId)
  const reg = openEntityType(units, reader.scope, entity.type)
  const search = reg ? rowSearchFor(reg) : null
  if (!search) {
    throw new BadRequestError(
      `Entity type ${entity.type} has no table or resolver to promote to`,
      ERROR_CODES.entityTypeNotPromotable
    )
  }
  const query = q?.trim() || entity.name
  const candidates = await search(query, {
    db: asAppDatabase(db),
    access: reader.scope,
    limit: PROMOTE_CANDIDATES_MAX,
  })
  return { query, candidates: candidates.slice(0, PROMOTE_CANDIDATES_MAX) }
}

/** `POST /api/knowledge/entities/:id/promote`. */
export async function promoteEntity(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  reader: ReviewReader,
  entityId: string,
  domainId: string,
  realtime?: Realtime
): Promise<EntityActionResponse> {
  const entity = await settleableEntity(db, reader, entityId)
  if (!openEntityType(units, reader.scope, entity.type)) {
    throw new BadRequestError(
      `Entity type ${entity.type} is not registered`,
      ERROR_CODES.entityTypeNotPromotable
    )
  }
  if (!(await domainRowExists(db, units, reader.scope, entity, domainId))) throw targetNotFound()
  const tenantId = reader.scope.tenantId
  const to: EntityRef = { kind: 'domain', type: entity.type, id: domainId }
  const { response, affected } = await db.transaction(async tx => {
    const [row] = await tx
      .update(knowledgeEntities)
      .set({
        promotedType: entity.type,
        promotedId: domainId,
        possibleMatches: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(knowledgeEntities.tenantId, tenantId),
          eq(knowledgeEntities.id, entity.id),
          isNull(knowledgeEntities.promotedId),
          isNull(knowledgeEntities.mergedInto)
        )
      )
      .returning()
    if (!row)
      throw new ConflictError(
        'This entity was already merged or promoted',
        ERROR_CODES.entitySettled
      )
    const { moved, recomputedKeys, affected } = await moveFacts(
      tx,
      tenantId,
      { kind: 'staging', type: entity.type, id: entity.id },
      to
    )
    return {
      response: { entity: toKnowledgeEntity(row), into: to, movedFacts: moved, recomputedKeys },
      affected,
    }
  })
  await nudgeAfter(db, realtime, tenantId, entity.id, {
    entities: [to, ...affected],
    users: [entity.reviewerUserId],
  })
  return response
}

/**
 * `POST /api/knowledge/entities/:id/merge`. Into a staging entity: same type, not itself, not
 * merged, visible to the reader. Its names become the target's aliases; the facts move to the
 * target — or, when the target was promoted, to the row it was promoted to. Into a domain row:
 * `promoteEntity`.
 */
export async function mergeEntity(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  reader: ReviewReader,
  entityId: string,
  into: EntityTarget,
  realtime?: Realtime
): Promise<EntityActionResponse> {
  if (into.kind === 'domain') return promoteEntity(db, units, reader, entityId, into.id, realtime)
  const entity = await settleableEntity(db, reader, entityId)
  if (into.id === entity.id) {
    throw new BadRequestError(
      'An entity cannot be merged into itself',
      ERROR_CODES.entityTargetNotFound
    )
  }
  const target = await readVisibleEntity(db, reader.scope, into.id)
  if (!target || target.type !== entity.type || target.mergedInto) throw targetNotFound()
  const tenantId = reader.scope.tenantId
  const to: EntityRef =
    target.promotedType && target.promotedId
      ? { kind: 'domain', type: target.promotedType, id: target.promotedId }
      : { kind: 'staging', type: target.type, id: target.id }
  const { response, affected } = await db.transaction(async tx => {
    const [row] = await tx
      .update(knowledgeEntities)
      .set({ mergedInto: target.id, possibleMatches: null, updatedAt: new Date() })
      .where(
        and(
          eq(knowledgeEntities.tenantId, tenantId),
          eq(knowledgeEntities.id, entity.id),
          isNull(knowledgeEntities.promotedId),
          isNull(knowledgeEntities.mergedInto)
        )
      )
      .returning()
    if (!row)
      throw new ConflictError(
        'This entity was already merged or promoted',
        ERROR_CODES.entitySettled
      )
    const known = new Set([target.name, ...target.aliases].map(normaliseName))
    const fresh = [entity.name, ...entity.aliases].filter(n => {
      const k = normaliseName(n)
      if (known.has(k)) return false
      known.add(k)
      return true
    })
    if (fresh.length > 0) {
      await tx
        .update(knowledgeEntities)
        .set({ aliases: [...target.aliases, ...fresh], updatedAt: new Date() })
        .where(and(eq(knowledgeEntities.tenantId, tenantId), eq(knowledgeEntities.id, target.id)))
    }
    const { moved, recomputedKeys, affected } = await moveFacts(
      tx,
      tenantId,
      { kind: 'staging', type: entity.type, id: entity.id },
      to
    )
    return {
      response: { entity: toKnowledgeEntity(row), into: to, movedFacts: moved, recomputedKeys },
      affected,
    }
  })
  await nudgeAfter(db, realtime, tenantId, entity.id, {
    entities: [to, ...affected],
    users: [entity.reviewerUserId],
  })
  return response
}

/** `POST /api/knowledge/entities/:id/keep-separate` — "not the same": the possible match is closed. */
export async function keepEntitySeparate(
  db: AiKnowledgeDatabase,
  reader: ReviewReader,
  entityId: string,
  realtime?: Realtime
): Promise<EntityActionResponse> {
  const entity = await settleableEntity(db, reader, entityId)
  const [row] = await db
    .update(knowledgeEntities)
    .set({ possibleMatches: null, updatedAt: new Date() })
    .where(
      and(
        eq(knowledgeEntities.tenantId, reader.scope.tenantId),
        eq(knowledgeEntities.id, entity.id)
      )
    )
    .returning()
  if (!row) throw new NotFoundError('Entity not found')
  await nudgeAfter(db, realtime, reader.scope.tenantId, entity.id, {
    users: [entity.reviewerUserId],
  })
  return { entity: toKnowledgeEntity(row), into: null, movedFacts: 0, recomputedKeys: [] }
}
