/**
 * A person changing a fact by hand, and undoing a decision.
 *
 * **`change` never overwrites.** The value typed becomes a fact of its own (`source_kind` `person`,
 * `set_by`), confirmed by whoever typed it, and every current value of the key the person can see is
 * set aside by the same decision: `rejected` when it was never right, `superseded` when it was until
 * `since`. Their documents still say them, and reading those again matches the settled facts, so
 * nothing comes back.
 *
 * **It is read through a document it was changed from**, one the whole organisation may open when there
 * is one, so nobody learns a value who could not read what it replaced. A value the person cannot see,
 * in a document hidden from them, is never set aside: the key is decided again, and an admin gets the
 * disagreement. Deleting that document moves the fact to another it replaced (`remove.ts`).
 *
 * **`undo` reads what each fact was from its `decision`** and decides the key again, so a document
 * that arrived since still counts. It takes back the last decision only: the one before is inside it.
 */
import type {
  FactReviewRequest,
  FactReviewResponse,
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
import { and, eq, inArray, sql } from 'drizzle-orm'
import { documents, knowledgeFacts } from '../../schema'
import type { AiKnowledgeDatabase } from '../internal/database'
import { commitPlanned, findEntitiesByName, normaliseName } from './entities'
import { restoredState, stateInViewSql } from './facts-sql'
import { factKey } from './fields'
import {
  domainLabel,
  type EntityRef,
  type ReadFact,
  type ReviewReader,
  readVisibleEntity,
  readVisibleFact,
  selectFacts,
  toFact,
} from './internal/facts-read'
import { type EntityTypeUnit, openEntityType } from './internal/registry'
import { resolverFor } from './internal/resolve'
import {
  ANSWERABLE,
  assertMayReview,
  assertMaySettleConflicts,
  deciding,
  nudgeAfter,
  recomputeKey,
  rejectFact,
  replacementStart,
  setAside,
} from './internal/review'
import { openToAllSql, removeFacts } from './remove'
import { coerceFactValue, factCompareKey, valueRefOf, valueText } from './values'

type FactChange = Pick<FactReviewRequest, 'since' | 'valueEntity'> & {
  value: NonNullable<FactReviewRequest['value']> | null
}

const refOf = ({ row }: ReadFact): EntityRef => ({
  kind: row.entityKind,
  type: row.entityType,
  id: row.entityId,
})

const invalidValue = (message: string) => new BadRequestError(message, ERROR_CODES.factValueInvalid)

/** What the key's values are for this reader now: what a change sets aside. */
function currentOf(db: AiKnowledgeDatabase, scope: AccessScope, fact: ReadFact) {
  const { kind, type, id } = refOf(fact)
  return selectFacts(
    db,
    scope,
    and(
      eq(knowledgeFacts.entityKind, kind),
      eq(knowledgeFacts.entityType, type),
      eq(knowledgeFacts.entityId, id),
      eq(knowledgeFacts.key, fact.row.key),
      stateInViewSql(scope, ANSWERABLE)
    )
  )
}

/**
 * The entity a typed name means: the one chosen, else one with exactly that name the person may see,
 * else a new one. A hidden entity of the same name is not linked, which would tell them it exists.
 */
async function namedEntity(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  units: readonly EntityTypeUnit[],
  type: string,
  name: string,
  chosen: FactChange['valueEntity']
): Promise<{ ref: EntityRef; name: string } | { create: string }> {
  if (chosen) {
    if (chosen.type !== type) throw invalidValue('That is another kind of thing')
    if (chosen.kind === 'staging') {
      const row = await readVisibleEntity(db, scope, chosen.id)
      if (row && row.type === type && !row.mergedInto && !row.promotedId) {
        return { ref: chosen, name: row.name }
      }
    } else {
      const label = await domainLabel(db, units, scope, type, chosen.id)
      if (label !== null) return { ref: chosen, name: label }
    }
    throw invalidValue('That one no longer exists: choose another')
  }
  const same = (other: string) => normaliseName(other) === normaliseName(name)
  const found = await findEntitiesByName(db, scope, name, { types: [type], limit: 10 })
  const known = found.find(e => e.type === type && same(e.name))
  if (known) return { ref: { kind: known.kind, type, id: known.id }, name: known.name }
  const reg = openEntityType(units, scope, type)
  const rows = reg && resolverFor(reg)
  if (rows) {
    const options = { db: asAppDatabase(db), access: scope, limit: 5 }
    const row = (await rows(name, options)).find(c => same(c.label))
    if (row) return { ref: { kind: 'domain', type, id: row.id }, name: row.label }
  }
  return { create: name }
}

/**
 * `POST /facts/:id/review { action: 'change' }`. Visible (404), then the reader's to settle (403),
 * every other value it sets aside included; then the value (400).
 */
export async function changeFact(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  reader: ReviewReader,
  factId: string,
  { value: given, since, valueEntity }: FactChange,
  realtime?: Realtime
): Promise<FactReviewResponse> {
  const { scope } = reader
  const { tenantId } = scope
  const fact = await readVisibleFact(db, scope, factId)
  assertMayReview(reader, fact.row.reviewerUserId)
  const current = await currentOf(db, scope, fact)
  const others = current.map(f => f.row.id)
  await assertMaySettleConflicts(
    db,
    reader,
    others.filter(id => id !== factId)
  )
  if (given === null && others.length === 0) {
    throw new ConflictError('It has no value now', ERROR_CODES.factNotReviewable)
  }

  const { key } = fact.row
  const reg = openEntityType(units, scope, fact.row.entityType)
  const { schema, refType } = factKey(reg, fact.row)
  let value: unknown = null
  let named: Awaited<ReturnType<typeof namedEntity>> | null = null
  if (given !== null) {
    const read = coerceFactValue(schema, given, new Date())
    if (!read.ok) throw invalidValue('That value does not fit: check it and try again')
    value = read.value
    if (refType && typeof value === 'string') {
      named = await namedEntity(db, scope, units, refType, value, valueEntity)
      if ('ref' in named) value = named.name
    }
    const compare = factCompareKey({
      value,
      valueRef: named && 'ref' in named ? valueRefOf(named.ref) : null,
    })
    if (current.some(f => factCompareKey(f.row) === compare)) {
      throw new BadRequestError('That is what it says already', ERROR_CODES.factValueUnchanged)
    }
  }

  const by = deciding(reader.userId)
  const { touched, written } = await db.transaction(async tx => {
    const ids = new Set<string>([factId])
    let start: Date | null = null
    if (since) {
      const undated = { validFrom: null, validTo: null, observedAt: by.at }
      start = await replacementStart(tx, tenantId, undated, others, since)
    }
    let writtenId: string | null = null
    if (given !== null) {
      let valueRef = named && 'ref' in named ? valueRefOf(named.ref) : null
      if (named && 'create' in named) {
        const created = await commitPlanned(
          { db: tx, tenantId, documentVisibility: 'groups', reviewerUserId: null },
          {
            type: refType as string,
            names: [named.create],
            embedding: null,
            review: null,
            nearby: [],
          }
        )
        valueRef = valueRefOf({ kind: created.kind, type: refType as string, id: created.id })
      }
      // The document the most people may open, of those it is changed from; else the fact's own.
      const from = (current.length > 0 ? current : [fact]).map(f => f.row)
      const [open] = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.tenantId, tenantId),
            inArray(
              documents.id,
              from.map(r => r.documentId)
            ),
            openToAllSql
          )
        )
        .orderBy(documents.id)
        .limit(1)
      const { documentId, visibility, reviewerUserId } =
        from.find(r => r.documentId === open?.id) ?? from.find(r => r.id === factId) ?? fact.row
      const [row] = await tx
        .insert(knowledgeFacts)
        .values({
          tenantId,
          entityKind: fact.row.entityKind,
          entityType: fact.row.entityType,
          entityId: fact.row.entityId,
          key,
          value,
          valueText: valueText(value),
          valueRef,
          documentId,
          visibility,
          reviewerUserId,
          quote: '',
          sourceKind: 'person',
          setBy: by.by,
          confidence: 1,
          state: 'accepted',
          validFrom: start,
          validFromSet: start !== null,
          observedAt: by.at,
          confirmedBy: by.by,
          confirmedAt: by.at,
          decision: { id: by.id, by: by.by, at: by.at.toISOString(), before: null },
        })
        .returning({ id: knowledgeFacts.id })
      if (!row) throw new Error('knowledge_facts: insert returned no row')
      writtenId = row.id
      ids.add(row.id)
    }
    for (const id of others) {
      const aside =
        start && writtenId
          ? await setAside(tx, tenantId, id, by, {
              state: 'superseded',
              supersededById: writtenId,
              confirmedBy: by.by,
              confirmedAt: by.at,
            })
          : await rejectFact(tx, tenantId, id, by)
      for (const touchedId of aside) ids.add(touchedId)
    }
    // What the person could not see still stands beside the new value.
    await recomputeKey(tx, tenantId, refOf(fact), key)
    return { touched: ids, written: writtenId }
  })
  await nudgeAfter(db, realtime, tenantId, factId, { factIds: [...touched] })
  return answer(db, scope, [...touched], written ?? factId, fact)
}

/**
 * `{ action: 'undo' }`: put back every fact the last decision about this one changed. For whoever
 * decided it, or a manager.
 */
export async function undoFactDecision(
  db: AiKnowledgeDatabase,
  reader: ReviewReader,
  factId: string,
  realtime?: Realtime
): Promise<FactReviewResponse> {
  const { scope } = reader
  const { tenantId } = scope
  const fact = await readVisibleFact(db, scope, factId)
  const { decision } = fact.row
  if (!reader.canManage && decision?.by !== reader.userId) {
    throw new ForbiddenError('Only the person who decided this or an admin can undo it')
  }
  if (!decision) {
    throw new ConflictError('Nobody has decided about this fact', ERROR_CODES.factNothingToUndo)
  }
  const { touched, reviewers } = await db.transaction(async tx => {
    const rows = await tx
      .select()
      .from(knowledgeFacts)
      .where(
        and(
          eq(knowledgeFacts.tenantId, tenantId),
          eq(knowledgeFacts.entityId, fact.row.entityId),
          eq(knowledgeFacts.key, fact.row.key),
          sql`${knowledgeFacts.decision}->>'id' = ${decision.id}`
        )
      )
      .for('update')
    if (rows.length === 0) {
      throw new ConflictError('This was already undone', ERROR_CODES.factNothingToUndo)
    }
    const written = rows.filter(r => !r.decision?.before).map(r => r.id)
    for (const row of rows) {
      const before = row.decision?.before
      if (!before) continue
      const confirmedAt = before.confirmedAt ? new Date(before.confirmedAt) : null
      await tx
        .update(knowledgeFacts)
        .set({
          state: restoredState({ confirmedAt, confidence: row.confidence }),
          supersededById: null,
          conflictsWith: [],
          confirmedBy: before.confirmedBy,
          confirmedAt,
          // A start the decision gave goes; one read again from the document since stays.
          ...(row.validFromSet && {
            validFrom: before.validFrom ? new Date(before.validFrom) : null,
            validFromSet: before.validFromSet,
          }),
          decision: before.decision,
          updatedAt: new Date(),
        })
        .where(and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.id, row.id)))
    }
    if (written.length > 0) await removeFacts(tx, tenantId, inArray(knowledgeFacts.id, written))
    await recomputeKey(tx, tenantId, refOf(fact), fact.row.key)
    const back = rows.map(r => r.id).filter(id => !written.includes(id))
    return { touched: back, reviewers: rows.map(r => r.reviewerUserId) }
  })
  await nudgeAfter(db, realtime, tenantId, factId, { factIds: touched, users: reviewers })
  return answer(db, scope, touched, factId, fact)
}

/** The answer of an action: `lead` as it now stands, else another fact it touched, else what it was. */
async function answer(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  ids: string[],
  lead: string,
  was: ReadFact
): Promise<FactReviewResponse> {
  const after = await selectFacts(db, scope, inArray(knowledgeFacts.id, ids))
  const fact = after.find(f => f.row.id === lead) ?? after[0] ?? was
  if (!fact) throw new NotFoundError('Fact not found')
  return { fact: toFact(fact), affected: after.filter(f => f !== fact).map(toFact) }
}
