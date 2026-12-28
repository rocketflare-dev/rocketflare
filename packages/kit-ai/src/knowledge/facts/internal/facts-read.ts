/**
 * Reading knowledge facts as a PERSON or a model sees them: every fact through its
 * document's visibility, with its conflicts narrowed to the ones the reader may see.
 *
 * **The reader's view of a state.** A fact `conflicting` only with facts from documents the
 * reader cannot open is, for them, a fact nobody disagrees with: it reads as the state it would
 * return to if those were gone (`restoredState` — `accepted` or `unconfirmed`), and its
 * `conflictsWith` names only visible facts. Otherwise a hidden document would leak one bit — "a
 * source you cannot see says otherwise". A fact `superseded` by a fact from such a document reads
 * the same way — its restored state, `supersededById` null — and is answerable and current for
 * them (`stateInViewSql`). Admin-level readers see every fact, so their view IS the stored state.
 *
 * Here: `selectFacts` (the one query), `toFact` / `viewState`, entity names (`entityNames`),
 * `getEntityCard`, `listReviewItems` (`GET /api/knowledge/review`), and the browse reads —
 * `readDocumentFacts` (a document's facts) and `listKnowledgeEntities` (the Facts view).
 */
import type { DocumentFactsStatus } from '@rocketflare/kit-contracts/ai/embeddings'
import {
  type DocumentFactGroup,
  type DocumentFactsResponse,
  ENTITY_KEY_FACTS,
  ENTITY_TYPE_COLUMNS,
  type EntityCard,
  type EntityKind,
  type Fact,
  type FactState,
  type KnowledgeEntity,
  type KnowledgeEntityList,
  type KnowledgeEntityListQuery,
  type KnowledgeEntitySummary,
  type KnowledgeReviewItem,
  type KnowledgeReviewQuery,
  leadingFact,
  OPEN_REVIEW_FACT_STATES,
  type PossibleMatchCandidate,
  parseValueRef,
  SOURCE_KIND_LABELS,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { containsPattern } from '@rocketflare/kit-core/db/internal/like'
import { NotFoundError } from '@rocketflare/kit-core/http/errors'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  ne,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { unionAll } from 'drizzle-orm/pg-core'
import {
  documents,
  type KnowledgeEntityRow,
  type KnowledgeFactRow,
  knowledgeEntities,
  knowledgeFacts,
} from '../../../schema'
import { visibleDocuments } from '../../documents/document-visibility'
import type { AiKnowledgeDatabase } from '../../internal/database'
import {
  entityVisibleSql,
  restoredState,
  stateInViewSql,
  supersededOutOfViewSql,
  validToSql,
  visibleConflictsSql,
} from '../facts-sql'
import { factField, factFields } from '../fields'
import { ACCEPT_CONFIDENCE } from '../state'
import { askedAgain, isRead, waitingSql } from '../unread'
import {
  type EntityTypeUnit,
  knowledgeEntityType,
  knowledgeEntityTypes,
  openEntityType,
} from './registry'
import { resolverFor } from './resolve'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One fact as read: the row, its document's title, and the conflict ids the reader may see. */
export interface ReadFact {
  /** As stored, but `validTo`, which is when it ended in the reader's view (`validToSql`). */
  row: KnowledgeFactRow
  documentTitle: string
  visibleConflicts: string[]
  /** Superseded only by a fact the reader may not see (`supersededOutOfViewSql`). */
  supersededOutOfView: boolean
  /** Names of who typed the value, and of who last decided about it; null once they are gone. */
  setByName: string | null
  decidedByName: string | null
}

/** A fact read FROM its document, not a value a person set beside it. */
export const readFromDocument = ne(knowledgeFacts.sourceKind, 'person')

const personName = (id: SQL) =>
  sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${id})`

/** The tenant predicate AND the document's visibility — the base of every fact read. */
export function visibleFactsWhere(scope: AccessScope): SQL | undefined {
  return and(eq(knowledgeFacts.tenantId, scope.tenantId), visibleDocuments(scope))
}

/** The facts matching `where` that the reader may see, with what `toFact` needs. */
export async function selectFacts(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  where: SQL | undefined,
  options: { orderBy?: SQL[]; limit?: number } = {}
): Promise<ReadFact[]> {
  const query = db
    .select({
      row: getTableColumns(knowledgeFacts),
      validTo: validToSql(scope).mapWith(knowledgeFacts.validTo),
      documentTitle: documents.title,
      visibleConflicts: visibleConflictsSql(scope),
      supersededOutOfView: sql<boolean>`${supersededOutOfViewSql(scope)}`,
      setByName: personName(sql`${knowledgeFacts.setBy}`),
      decidedByName: personName(sql`(${knowledgeFacts.decision}->>'by')::uuid`),
    })
    .from(knowledgeFacts)
    .innerJoin(
      documents,
      and(eq(documents.id, knowledgeFacts.documentId), eq(documents.tenantId, scope.tenantId))
    )
    .where(and(visibleFactsWhere(scope), where))
    .orderBy(
      ...(options.orderBy ?? [asc(knowledgeFacts.observedAt), asc(knowledgeFacts.createdAt)])
    )
  const found = await (options.limit ? query.limit(options.limit) : query)
  return found.map(r => ({
    row: { ...(r.row as KnowledgeFactRow), validTo: r.validTo },
    documentTitle: r.documentTitle,
    visibleConflicts: parseIds(r.visibleConflicts),
    supersededOutOfView: r.supersededOutOfView === true,
    setByName: r.setByName,
    decidedByName: r.decidedByName,
  }))
}

/** How many facts {@link selectFacts} would answer without a limit. */
export async function countFacts(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  where: SQL | undefined
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(knowledgeFacts)
    .innerJoin(
      documents,
      and(eq(documents.id, knowledgeFacts.documentId), eq(documents.tenantId, scope.tenantId))
    )
    .where(and(visibleFactsWhere(scope), where))
  return Number(row?.n ?? 0)
}

function parseIds(value: unknown): string[] {
  const list = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  return Array.isArray(list) ? list.map(String) : []
}

/** The state the reader sees (see the header). */
export function viewState(fact: ReadFact): FactState {
  const { row } = fact
  if (row.state === 'conflicting' && fact.visibleConflicts.length === 0) return restoredState(row)
  if (row.state === 'superseded' && fact.supersededOutOfView) return restoredState(row)
  return row.state
}

const GONE = 'someone who has left'

/** Who typed the value, by name; null for one read from its document. */
export const setByOf = (fact: ReadFact): string | null =>
  fact.row.sourceKind === 'person' ? (fact.setByName ?? GONE) : null

/** A row as `factSchema`, in the reader's view. */
export function toFact(fact: ReadFact): Fact {
  const { row } = fact
  const setBy = setByOf(fact)
  return {
    id: row.id,
    entityKind: row.entityKind,
    entityType: row.entityType,
    entityId: row.entityId,
    key: row.key,
    value: row.value,
    valueText: row.valueText,
    valueEntity: parseValueRef(row.valueRef),
    source: {
      kind: row.sourceKind,
      documentId: row.documentId,
      documentTitle: fact.documentTitle,
      chunkId: row.chunkId,
      charStart: row.charStart,
      charEnd: row.charEnd,
      quote: row.quote,
      setBy: setBy === null ? null : { name: setBy },
    },
    confidence: row.confidence,
    state: viewState(fact),
    supersededById: fact.supersededOutOfView ? null : row.supersededById,
    conflictsWith: fact.visibleConflicts,
    validFrom: row.validFrom,
    validTo: row.validTo,
    observedAt: row.observedAt,
    confirmedBy: row.confirmedBy,
    confirmedAt: row.confirmedAt,
    reviewerUserId: row.reviewerUserId,
    visibility: row.visibility,
    decision: row.decision && {
      id: row.decision.id,
      by: { id: row.decision.by, name: fact.decidedByName ?? GONE },
      at: new Date(row.decision.at),
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** One visible fact by id, or the 404 an invisible one and an absent one share. */
export async function readVisibleFact(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  id: string
): Promise<ReadFact> {
  const [found] = await selectFacts(db, scope, eq(knowledgeFacts.id, id))
  if (!found) throw new NotFoundError('Fact not found')
  return found
}

// ── Entities ──────────────────────────────────────────────────────────────────────────────────

export interface EntityRef {
  kind: EntityKind
  type: string
  id: string
}

export const refKey = (r: EntityRef) => `${r.kind}:${r.type}:${r.id}`

export function toKnowledgeEntity(row: KnowledgeEntityRow): KnowledgeEntity {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    aliases: row.aliases,
    promotedTo:
      row.promotedType && row.promotedId ? { type: row.promotedType, id: row.promotedId } : null,
    mergedInto: row.mergedInto,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** A staging entity of the tenant the reader may see, or null. */
export async function readVisibleEntity(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  id: string
): Promise<KnowledgeEntityRow | null> {
  if (!UUID_RE.test(id)) return null
  const [row] = await db
    .select()
    .from(knowledgeEntities)
    .where(
      and(
        eq(knowledgeEntities.id, id),
        eq(knowledgeEntities.tenantId, scope.tenantId),
        entityVisibleSql(scope)
      )
    )
  return row ?? null
}

/**
 * The label of a domain row of a registered type: its `labelColumn`, tenant-scoped. Null when
 * the type has no table (or no such row), or its unit is closed to the reader (`openEntityType`).
 */
export async function domainLabel(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  type: string,
  id: string
): Promise<string | null> {
  const reg = openEntityType(units, scope, type)
  if (!reg?.table || !reg.labelColumn) return null
  const columns = getTableColumns(reg.table)
  const idColumn = (reg.idColumn ?? columns.id) as AnyPgColumn | undefined
  const tenantColumn = columns.tenantId as AnyPgColumn | undefined
  if (!idColumn || !tenantColumn) return null
  const [row] = await db
    .select({ label: sql<string>`${reg.labelColumn}::text` })
    .from(reg.table)
    .where(and(eq(tenantColumn, scope.tenantId), sql`${idColumn}::text = ${id}`))
    .limit(1)
  return row?.label ?? null
}

/**
 * {@link domainLabel} for many rows of one registered type: one read, `id IN (…)`, answering the
 * label of each id found (an id with none is absent, as `domainLabel`'s `null`).
 */
export async function domainLabels(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  type: string,
  ids: readonly string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const reg = openEntityType(units, scope, type)
  if (ids.length === 0 || !reg?.table || !reg.labelColumn) return out
  const columns = getTableColumns(reg.table)
  const idColumn = (reg.idColumn ?? columns.id) as AnyPgColumn | undefined
  const tenantColumn = columns.tenantId as AnyPgColumn | undefined
  if (!idColumn || !tenantColumn) return out
  const rows = await db
    .select({ id: sql<string>`${idColumn}::text`, label: sql<string>`${reg.labelColumn}::text` })
    .from(reg.table)
    .where(and(eq(tenantColumn, scope.tenantId), inArray(sql<string>`${idColumn}::text`, [...ids])))
  for (const row of rows) if (!out.has(row.id) && row.label !== null) out.set(row.id, row.label)
  return out
}

/**
 * Display names for entity refs: a staging entity's `name`; a domain row's label, else the name
 * of a staging entity promoted to it, else its id.
 */
export async function entityNames(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  refs: readonly EntityRef[]
): Promise<Map<string, string>> {
  const { tenantId } = scope
  const out = new Map<string, string>()
  const staging = [...new Set(refs.filter(r => r.kind === 'staging').map(r => r.id))].filter(id =>
    UUID_RE.test(id)
  )
  const domain = refs.filter(r => r.kind === 'domain')
  const domainIds = [...new Set(domain.map(r => r.id))]
  const byType = new Map<string, string[]>()
  for (const ref of domain) {
    const ids = byType.get(ref.type) ?? []
    if (!ids.includes(ref.id)) ids.push(ref.id)
    byType.set(ref.type, ids)
  }
  // The staging names, the promoted names and one label read per domain type, all at once.
  const [stagingRows, promoted, labels] = await Promise.all([
    staging.length > 0
      ? db
          .select({
            id: knowledgeEntities.id,
            type: knowledgeEntities.type,
            name: knowledgeEntities.name,
          })
          .from(knowledgeEntities)
          .where(
            and(eq(knowledgeEntities.tenantId, tenantId), inArray(knowledgeEntities.id, staging))
          )
      : [],
    domainIds.length > 0
      ? db
          .select({
            type: knowledgeEntities.promotedType,
            id: knowledgeEntities.promotedId,
            name: knowledgeEntities.name,
          })
          .from(knowledgeEntities)
          .where(
            and(
              eq(knowledgeEntities.tenantId, tenantId),
              isNotNull(knowledgeEntities.promotedId),
              inArray(knowledgeEntities.promotedId, domainIds)
            )
          )
          .orderBy(asc(knowledgeEntities.createdAt))
      : [],
    Promise.all(
      [...byType].map(async ([type, ids]) => ({
        type,
        labels: await domainLabels(db, units, scope, type, ids),
      }))
    ),
  ])
  for (const r of stagingRows) out.set(refKey({ kind: 'staging', type: r.type, id: r.id }), r.name)
  const labelOf = new Map(labels.map(l => [l.type, l.labels]))
  for (const ref of domain) {
    const key = refKey(ref)
    if (out.has(key)) continue
    const label =
      labelOf.get(ref.type)?.get(ref.id) ??
      promoted.find(p => p.type === ref.type && p.id === ref.id)?.name ??
      ref.id
    out.set(key, label)
  }
  for (const ref of refs) if (!out.has(refKey(ref))) out.set(refKey(ref), ref.id)
  return out
}

/** Facts about one entity, every state, oldest first. */
function factsAbout(ref: EntityRef): SQL | undefined {
  return and(
    eq(knowledgeFacts.entityKind, ref.kind),
    eq(knowledgeFacts.entityType, ref.type),
    eq(knowledgeFacts.entityId, ref.id)
  )
}

/**
 * `GET /api/knowledge/entities/:type/:id`: a staging entity (by its uuid) or a domain row of a
 * registered type, and every fact about it the reader may see — every state, so the card is the
 * whole record (`rejected` and `superseded` included, labelled).
 *
 * 404 for: an entity in another tenant, a staging entity the reader may not see
 * (`entityVisibleSql`), an unregistered domain type, and a domain row the reader sees no fact
 * about (admins: a row that does not exist in its table and has no fact).
 */
export async function getEntityCard(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  type: string,
  id: string
): Promise<EntityCard> {
  const staging = await readVisibleEntity(db, scope, id)
  if (staging && staging.type === type) {
    const ref: EntityRef = { kind: 'staging', type, id: staging.id }
    const facts = await selectFacts(db, scope, factsAbout(ref))
    return {
      entity: {
        kind: 'staging',
        type,
        typeLabel: typeLabelOf(units, type),
        id: staging.id,
        name: staging.name,
        aliases: staging.aliases,
        promotedTo:
          staging.promotedType && staging.promotedId
            ? { type: staging.promotedType, id: staging.promotedId }
            : null,
        mergedInto: staging.mergedInto,
        promotable: isPromotable(units, scope, staging),
        reviewerUserId: staging.reviewerUserId,
      },
      facts: facts.map(toFact),
      fields: factFields(
        openEntityType(units, scope, type),
        facts.map(f => f.row)
      ),
    }
  }
  const reg = openEntityType(units, scope, type)
  if (!reg) throw new NotFoundError('Entity not found')
  const ref: EntityRef = { kind: 'domain', type, id }
  const facts = await selectFacts(db, scope, factsAbout(ref))
  const label = await domainLabel(db, units, scope, type, id)
  if (facts.length === 0 && !(scope.bypass && label !== null)) {
    throw new NotFoundError('Entity not found')
  }
  // The names of the staging entities promoted to this row are its aliases here.
  const promoted = await db
    .select({ name: knowledgeEntities.name, aliases: knowledgeEntities.aliases })
    .from(knowledgeEntities)
    .where(
      and(
        eq(knowledgeEntities.tenantId, scope.tenantId),
        eq(knowledgeEntities.promotedType, type),
        eq(knowledgeEntities.promotedId, id),
        entityVisibleSql(scope)
      )
    )
  const name = label ?? promoted[0]?.name ?? id
  const aliases = [
    ...new Set(promoted.flatMap(p => [p.name, ...p.aliases]).filter(n => n !== name)),
  ]
  return {
    entity: {
      kind: 'domain',
      type,
      typeLabel: reg.label,
      id,
      name,
      aliases,
      promotedTo: null,
      mergedInto: null,
      promotable: false,
      reviewerUserId: null,
    },
    facts: facts.map(toFact),
    fields: factFields(
      reg,
      facts.map(f => f.row)
    ),
  }
}

/** Could `promoteEntity` find a row for it: unsettled, of a type with a table or a resolver. */
function isPromotable(
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  row: KnowledgeEntityRow
): boolean {
  if (row.mergedInto || row.promotedId) return false
  const reg = openEntityType(units, scope, row.type)
  return Boolean(reg && (reg.table || resolverFor(reg)))
}

/**
 * Does the outer possible-match entity have a candidate the reader may see — a domain row, or a
 * staging entity visible to them? The inner `knowledge_entities` is UNALIASED, so it shadows the
 * outer one inside the subquery and `entityVisibleSql` binds to the candidate (`facts-sql.ts`).
 * Without it the item is dropped from the page but would still be counted in the total.
 */
function hasVisibleCandidateSql(scope: AccessScope): SQL {
  return sql`exists (select 1 from jsonb_array_elements(${knowledgeEntities.possibleMatches}) as pm(c) where pm.c->>'kind' = 'domain' or exists (select 1 from ${knowledgeEntities} where ${knowledgeEntities.tenantId} = ${scope.tenantId} and ${knowledgeEntities.id}::text = pm.c->>'id' and ${entityVisibleSql(scope)}))`
}

// ── The review list ───────────────────────────────────────────────────────────────────────────

const OPEN_STATES = sql.raw(OPEN_REVIEW_FACT_STATES.map(s => `'${s}'`).join(', '))

/**
 * Is the outer fact an open item IN THE READER'S VIEW? Stored `unconfirmed` always is; stored
 * `conflicting` is when a conflict is visible, or when it would read `unconfirmed` without them;
 * superseded out of their view is when it reads `unconfirmed`.
 */
export function openForReader(scope: AccessScope): SQL {
  if (scope.bypass) return sql`${knowledgeFacts.state} in (${OPEN_STATES})`
  return sql`(${stateInViewSql(scope, ['unconfirmed'])} or (${knowledgeFacts.state} = 'conflicting' and (json_array_length(${visibleConflictsSql(scope)}) > 0 or (${knowledgeFacts.confirmedAt} is null and ${knowledgeFacts.confidence} < ${ACCEPT_CONFIDENCE}))))`
}

/**
 * Where reading facts from each of these documents stands, by id: the visible, indexed ones with
 * text. `using` is what would read them now (`currentReader`), null when no chat model answers.
 */
export async function readDocumentsFactsStatus(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  using: string | null,
  ids: readonly string[]
): Promise<Map<string, DocumentFactsStatus>> {
  if (ids.length === 0) return new Map()
  const facts = (which: SQL) =>
    sql<number>`count(${knowledgeFacts.id}) filter (where ${which})`.mapWith(Number)
  const rows = await db
    .select({
      id: documents.id,
      contentHash: documents.contentHash,
      factsReadHash: documents.factsReadHash,
      factsReadWith: documents.factsReadWith,
      waiting: waitingSql,
      count: facts(stateInViewSql(scope, ['accepted', ...OPEN_REVIEW_FACT_STATES])),
      review: facts(openForReader(scope)),
    })
    .from(documents)
    .leftJoin(
      knowledgeFacts,
      and(
        eq(knowledgeFacts.documentId, documents.id),
        eq(knowledgeFacts.tenantId, scope.tenantId),
        readFromDocument
      )
    )
    .where(
      and(
        eq(documents.tenantId, scope.tenantId),
        visibleDocuments(scope),
        inArray(documents.id, [...ids]),
        eq(documents.status, 'indexed'),
        isNotNull(documents.content)
      )
    )
    .groupBy(documents.id)
  return new Map(
    rows.map(({ id, count, review, waiting, ...doc }) => {
      const settled = isRead(doc, using)
        ? 'read'
        : askedAgain(doc)
          ? 'unfinished'
          : doc.factsReadHash
            ? 'outdated'
            : 'unread'
      return [id, { state: waiting ? 'waiting' : settled, count, review }]
    })
  )
}

/** The outer document has a fact a person still has to check, as `review` above counts them. */
export function documentHasOpenFact(scope: AccessScope): SQL {
  return sql`(${documents.status} = 'indexed' and ${documents.content} is not null and exists (select 1 from ${knowledgeFacts} where ${knowledgeFacts.documentId} = ${documents.id} and ${knowledgeFacts.tenantId} = ${scope.tenantId} and ${readFromDocument} and ${openForReader(scope)}))`
}

export interface ReviewReader {
  scope: AccessScope
  userId: string
  /** `manage KnowledgeFact` — sees (and settles) everyone's items. */
  canManage: boolean
}

/**
 * `GET /api/knowledge/review`: the open items addressed to the reader (all of them for a
 * manager, unless `mine`), newest first, paginated across both kinds with one UNION.
 *
 * - a FACT is open in the reader's view (`openForReader`) and its document is visible;
 * - a POSSIBLE MATCH is a staging entity with `possible_matches`, not merged or promoted, that
 *   the reader may see (`entityVisibleSql`); a staging candidate the reader may not see is left
 *   out of `candidates`, and an item with none left is neither listed nor counted.
 */
export async function listReviewItems(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  reader: ReviewReader,
  query: KnowledgeReviewQuery
): Promise<{ items: KnowledgeReviewItem[]; total: number }> {
  const { scope } = reader
  const onlyMine = !reader.canManage || query.mine === true
  const factWhere = and(
    visibleFactsWhere(scope),
    openForReader(scope),
    onlyMine ? eq(knowledgeFacts.reviewerUserId, reader.userId) : undefined,
    query.entityType ? eq(knowledgeFacts.entityType, query.entityType) : undefined,
    query.entityId ? eq(knowledgeFacts.entityId, query.entityId) : undefined
  )
  const entityWhere = and(
    eq(knowledgeEntities.tenantId, scope.tenantId),
    isNotNull(knowledgeEntities.possibleMatches),
    sql`jsonb_array_length(${knowledgeEntities.possibleMatches}) > 0`,
    isNull(knowledgeEntities.mergedInto),
    isNull(knowledgeEntities.promotedId),
    entityVisibleSql(scope),
    hasVisibleCandidateSql(scope),
    onlyMine ? eq(knowledgeEntities.reviewerUserId, reader.userId) : undefined,
    query.entityType ? eq(knowledgeEntities.type, query.entityType) : undefined,
    query.entityId ? sql`${knowledgeEntities.id}::text = ${query.entityId}` : undefined
  )
  const wantFacts = query.kind !== 'possibleMatch'
  const wantEntities = query.kind !== 'fact'

  const factsQ = db
    .select({
      kind: sql<string>`'fact'`.as('kind'),
      id: sql<string>`${knowledgeFacts.id}::text`.as('id'),
      at: sql<Date>`${knowledgeFacts.createdAt}`.as('at'),
    })
    .from(knowledgeFacts)
    .innerJoin(
      documents,
      and(eq(documents.id, knowledgeFacts.documentId), eq(documents.tenantId, scope.tenantId))
    )
    .where(factWhere)
  const entitiesQ = db
    .select({
      kind: sql<string>`'possibleMatch'`.as('kind'),
      id: sql<string>`${knowledgeEntities.id}::text`.as('id'),
      at: sql<Date>`${knowledgeEntities.updatedAt}`.as('at'),
    })
    .from(knowledgeEntities)
    .where(entityWhere)

  const [factCount] = wantFacts
    ? await db
        .select({ n: sql<number>`count(*)::int` })
        .from(knowledgeFacts)
        .innerJoin(
          documents,
          and(eq(documents.id, knowledgeFacts.documentId), eq(documents.tenantId, scope.tenantId))
        )
        .where(factWhere)
    : [{ n: 0 }]
  const [entityCount] = wantEntities
    ? await db.select({ n: sql<number>`count(*)::int` }).from(knowledgeEntities).where(entityWhere)
    : [{ n: 0 }]
  const total = Number(factCount?.n ?? 0) + Number(entityCount?.n ?? 0)

  const offset = (query.page - 1) * query.pageSize
  const ordered = sql`at desc, id`
  const page =
    wantFacts && wantEntities
      ? await unionAll(factsQ, entitiesQ).orderBy(ordered).limit(query.pageSize).offset(offset)
      : wantFacts
        ? await factsQ
            .orderBy(desc(knowledgeFacts.createdAt), knowledgeFacts.id)
            .limit(query.pageSize)
            .offset(offset)
        : await entitiesQ
            .orderBy(desc(knowledgeEntities.updatedAt), knowledgeEntities.id)
            .limit(query.pageSize)
            .offset(offset)

  const factIds = page.filter(p => p.kind === 'fact').map(p => p.id)
  const entityIds = page.filter(p => p.kind === 'possibleMatch').map(p => p.id)
  const facts = factIds.length
    ? await selectFacts(db, scope, inArray(knowledgeFacts.id, factIds))
    : []
  const partnerIds = [...new Set(facts.flatMap(f => f.visibleConflicts))]
  const partners = partnerIds.length
    ? await selectFacts(db, scope, inArray(knowledgeFacts.id, partnerIds))
    : []
  const factById = new Map(facts.map(f => [f.row.id, f]))
  const names = await entityNames(
    db,
    units,
    scope,
    facts.map(f => ({ kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }))
  )
  const partnerById = new Map(partners.map(f => [f.row.id, f]))

  const entities = entityIds.length
    ? await db
        .select()
        .from(knowledgeEntities)
        .where(
          and(
            eq(knowledgeEntities.tenantId, scope.tenantId),
            inArray(knowledgeEntities.id, entityIds)
          )
        )
    : []
  const entityById = new Map(entities.map(e => [e.id, e]))
  const visibleCandidates = await visibleStagingIds(
    db,
    scope,
    entities.flatMap(e =>
      (e.possibleMatches ?? []).filter(c => c.kind === 'staging').map(c => c.id)
    )
  )

  const items: KnowledgeReviewItem[] = []
  for (const p of page) {
    if (p.kind === 'fact') {
      const f = factById.get(p.id)
      if (!f) continue
      const ref: EntityRef = { kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }
      items.push({
        kind: 'fact',
        fact: toFact(f),
        entity: { ...ref, name: names.get(refKey(ref)) ?? ref.id },
        conflicts: f.visibleConflicts
          .map(id => partnerById.get(id))
          .filter((x): x is ReadFact => Boolean(x))
          .map(toFact),
        field: factField(openEntityType(units, scope, f.row.entityType), f.row),
      })
    } else {
      const e = entityById.get(p.id)
      if (!e) continue
      const candidates = (e.possibleMatches ?? []).filter(
        (c: PossibleMatchCandidate) => c.kind === 'domain' || visibleCandidates.has(c.id)
      )
      if (candidates.length === 0) continue
      items.push({
        kind: 'possibleMatch',
        entity: toKnowledgeEntity(e),
        candidates,
        reviewerUserId: e.reviewerUserId,
      })
    }
  }
  return { items, total }
}

/** Which of these staging entity ids the reader may see. */
export async function visibleStagingIds(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  ids: readonly string[]
): Promise<Set<string>> {
  const wanted = [...new Set(ids)].filter(id => UUID_RE.test(id))
  if (wanted.length === 0) return new Set()
  const rows = await db
    .select({ id: knowledgeEntities.id })
    .from(knowledgeEntities)
    .where(
      and(
        eq(knowledgeEntities.tenantId, scope.tenantId),
        inArray(knowledgeEntities.id, wanted),
        entityVisibleSql(scope)
      )
    )
  return new Set(rows.map(r => r.id))
}

// ── Browsing ──────────────────────────────────────────────────────────────────────────────────

/** The states a browse view counts: what is current, not the history. */
export const CURRENT_FACT_STATES = ['accepted', 'unconfirmed', 'conflicting'] as const

/** A type nobody registers any more (its plugin was removed, its facts were not) reads as its own name. */
export function typeLabelOf(units: readonly EntityTypeUnit[], type: string): string {
  const words = (type.split('.').at(-1) ?? type).replace(/_/g, ' ')
  return knowledgeEntityType(units, type)?.label ?? words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * `GET /api/knowledge/documents/:id/facts`: every fact read from one document, grouped by entity
 * (by name), each group in the order the facts appear in the text. The document must be one the
 * reader may see — else the 404 an absent one gets — and every fact goes through `selectFacts`,
 * so its conflicts are narrowed to the visible ones like everywhere else.
 */
export async function readDocumentFacts(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  documentId: string,
  /** May this person edit the document? */
  mayEdit: (doc: { ownerUserId: string | null; tenantId: string | null }) => boolean
): Promise<DocumentFactsResponse> {
  const [doc] = await db
    .select({
      ownerUserId: documents.ownerUserId,
      tenantId: documents.tenantId,
      indexed: sql<boolean>`${documents.status} = 'indexed' and ${documents.content} is not null`,
      waiting: waitingSql,
    })
    .from(documents)
    .where(
      and(
        eq(documents.tenantId, scope.tenantId),
        eq(documents.id, documentId),
        visibleDocuments(scope)
      )
    )
  if (!doc) throw new NotFoundError('Document not found')
  const read = and(eq(knowledgeFacts.documentId, documentId), readFromDocument)
  const facts = await selectFacts(db, scope, read, {
    orderBy: [sql`${knowledgeFacts.charStart} asc nulls last`, asc(knowledgeFacts.createdAt)],
  })
  const refs = new Map<string, EntityRef>()
  for (const f of facts) {
    const ref: EntityRef = { kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }
    refs.set(refKey(ref), ref)
  }
  const names = await entityNames(db, units, scope, [...refs.values()])
  const groups = new Map<string, DocumentFactGroup>()
  for (const f of facts) {
    const ref: EntityRef = { kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }
    const key = refKey(ref)
    const group = groups.get(key) ?? {
      entity: { ...ref, name: names.get(key) ?? ref.id, typeLabel: typeLabelOf(units, ref.type) },
      facts: [],
    }
    group.facts.push(toFact(f))
    groups.set(key, group)
  }
  const entityTypesRegistered = knowledgeEntityTypes(units).length
  return {
    documentId,
    entityTypesRegistered,
    reading: {
      waiting: doc.waiting,
      mayAsk: entityTypesRegistered > 0 && doc.indexed && mayEdit(doc),
    },
    groups: [...groups.values()].sort((a, b) => a.entity.name.localeCompare(b.entity.name)),
  }
}

/**
 * The outer fact's entity is named `q`: a staging entity's name or alias, or — for a domain row —
 * those of a staging entity promoted to it. A domain row's own label (its table's column) is not
 * searched: it lives in an app table this query cannot reach generically.
 */
export function entityNamedSql(scope: AccessScope, q: string): SQL {
  const pattern = containsPattern(q)
  return sql`exists (select 1 from ${sql.raw('knowledge_entities ke')} where ke.tenant_id = ${scope.tenantId} and ((${knowledgeFacts.entityKind} = 'staging' and ke.id::text = ${knowledgeFacts.entityId}) or (${knowledgeFacts.entityKind} = 'domain' and ke.promoted_type = ${knowledgeFacts.entityType} and ke.promoted_id = ${knowledgeFacts.entityId})) and (ke.name ilike ${pattern} or exists (select 1 from unnest(ke.aliases) as al(a) where al.a ilike ${pattern})))`
}

/** The keys entities of `type` carry, the commonest few, in the order the type declares them. */
async function columnsOf(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  type: string,
  where: SQL | undefined
): Promise<KnowledgeEntityList['columns']> {
  const count = sql<number>`(count(distinct (${knowledgeFacts.entityKind}, ${knowledgeFacts.entityId})))::int`
  const found = await db
    .select({ key: knowledgeFacts.key, count: count.mapWith(Number) })
    .from(knowledgeFacts)
    .innerJoin(
      documents,
      and(eq(documents.id, knowledgeFacts.documentId), eq(documents.tenantId, scope.tenantId))
    )
    .where(and(eq(knowledgeFacts.tenantId, scope.tenantId), where))
    .groupBy(knowledgeFacts.key)
    .orderBy(desc(count), asc(knowledgeFacts.key))
    .limit(ENTITY_TYPE_COLUMNS)
  const declared = Object.keys(knowledgeEntityType(units, type)?.facts.shape ?? {})
  const rank = (key: string) => (declared.includes(key) ? declared.indexOf(key) : declared.length)
  return found.sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key))
}

/** Each entity's first keys with the value that leads, over the facts `where` leaves. */
export async function keyFactsOf(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  refs: readonly EntityRef[],
  where: SQL | undefined,
  /** The keys to show; without them, each entity's first few. */
  columns: readonly string[] = []
): Promise<Map<string, KnowledgeEntitySummary['keyFacts']>> {
  if (refs.length === 0) return new Map()
  const about = sql`(${knowledgeFacts.entityKind}, ${knowledgeFacts.entityType}, ${knowledgeFacts.entityId}) in (${sql.join(
    refs.map(r => sql`(${r.kind}, ${r.type}, ${r.id})`),
    sql`, `
  )})`
  const byEntity = new Map<string, Map<string, Fact[]>>()
  for (const found of await selectFacts(db, scope, and(where, about))) {
    const fact = toFact(found)
    const entity = refKey({ kind: fact.entityKind, type: fact.entityType, id: fact.entityId })
    const keys = byEntity.get(entity) ?? new Map<string, Fact[]>()
    keys.set(fact.key, [...(keys.get(fact.key) ?? []), fact])
    byEntity.set(entity, keys)
  }
  return new Map(
    refs.map(ref => {
      const declared = Object.keys(knowledgeEntityType(units, ref.type)?.facts.shape ?? {})
      // A key the type no longer declares comes last.
      const rank = (key: string) =>
        declared.includes(key) ? declared.indexOf(key) : declared.length
      const keys = [...(byEntity.get(refKey(ref)) ?? [])].sort(
        ([a], [b]) => rank(a) - rank(b) || a.localeCompare(b)
      )
      const shown =
        columns.length > 0
          ? keys.filter(([key]) => columns.includes(key))
          : keys.slice(0, ENTITY_KEY_FACTS)
      const lead = shown.flatMap(([, facts]) => {
        const fact = leadingFact(facts.map(f => ({ ...f, sourceKind: f.source.kind })))
        return fact
          ? [{ key: fact.key, value: fact.value, valueText: fact.valueText, state: fact.state }]
          : []
      })
      return [refKey(ref), lead]
    })
  )
}

/**
 * `GET /api/knowledge/entities`: the entities the reader may see a current fact about, with how
 * many such facts and how many need a look IN THE READER'S VIEW (`openForReader`) — one GROUP BY
 * over `knowledge_facts` joined to visible documents, so a fact from a hidden document is never
 * counted and an entity known only from hidden documents is never listed. Entities needing a look
 * first, then the most recently observed. The facets count entities over every visible current
 * fact, unfiltered, so a filter never hides its own alternatives.
 */
export async function listKnowledgeEntities(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  query: KnowledgeEntityListQuery,
  window: { limit: number; offset: number }
): Promise<{
  items: KnowledgeEntitySummary[]
  total: number
  columns: KnowledgeEntityList['columns']
  facets: KnowledgeEntityList['facets']
}> {
  const current = and(visibleFactsWhere(scope), stateInViewSql(scope, CURRENT_FACT_STATES))
  const where = and(
    current,
    query.type?.length ? inArray(knowledgeFacts.entityType, query.type) : undefined,
    query.sourceKind?.length ? inArray(knowledgeFacts.sourceKind, query.sourceKind) : undefined,
    query.q ? entityNamedSql(scope, query.q) : undefined
  )
  const open = sql<number>`(count(*) filter (where ${openForReader(scope)}))::int`
  const last = sql`max(${knowledgeFacts.observedAt})`
  const joinDocuments = and(
    eq(documents.id, knowledgeFacts.documentId),
    eq(documents.tenantId, scope.tenantId)
  )
  // A factory: drizzle builders are mutable, so the page's `.limit()` must not reach the count.
  const grouped = () =>
    db
      .select({
        kind: knowledgeFacts.entityKind,
        type: knowledgeFacts.entityType,
        id: knowledgeFacts.entityId,
        facts: sql<number>`(count(*))::int`.mapWith(Number).as('facts'),
        needsLook: open.mapWith(Number).as('needs_look'),
        lastObservedAt: last.mapWith(knowledgeFacts.observedAt).as('last_observed_at'),
      })
      .from(knowledgeFacts)
      .innerJoin(documents, joinDocuments)
      // The tenant spelled out here too (it is also in `where`), so this closure reads as
      // tenant-scoped on its own — what `packages/kit-testkit/checks/config/unscoped-allowlist.test.ts` checks.
      .where(and(eq(knowledgeFacts.tenantId, scope.tenantId), where))
      .groupBy(knowledgeFacts.entityKind, knowledgeFacts.entityType, knowledgeFacts.entityId)
      .having(query.needsLook ? sql`${open} > 0` : undefined)
  const distinctEntities = sql<number>`(count(distinct (${knowledgeFacts.entityKind}, ${knowledgeFacts.entityType}, ${knowledgeFacts.entityId})))::int`
  const [page, [total], types, sourceKinds] = await Promise.all([
    grouped()
      .orderBy(desc(sql`${open} > 0`), desc(last), asc(knowledgeFacts.entityId))
      .limit(window.limit)
      .offset(window.offset),
    db.select({ n: sql<number>`(count(*))::int`.mapWith(Number) }).from(grouped().as('g')),
    db
      .select({ value: knowledgeFacts.entityType, count: distinctEntities.mapWith(Number) })
      .from(knowledgeFacts)
      .innerJoin(documents, joinDocuments)
      .where(current)
      .groupBy(knowledgeFacts.entityType)
      .orderBy(knowledgeFacts.entityType),
    db
      .select({ value: knowledgeFacts.sourceKind, count: distinctEntities.mapWith(Number) })
      .from(knowledgeFacts)
      .innerJoin(documents, joinDocuments)
      .where(current)
      .groupBy(knowledgeFacts.sourceKind)
      .orderBy(knowledgeFacts.sourceKind),
  ])
  const refs: EntityRef[] = page.map(r => ({ kind: r.kind, type: r.type, id: r.id }))
  const only = query.type?.length === 1 ? query.type[0] : undefined
  const [names, columns] = await Promise.all([
    entityNames(db, units, scope, refs),
    only ? columnsOf(db, units, scope, only, where) : [],
  ])
  const keyFacts = await keyFactsOf(
    db,
    units,
    scope,
    refs,
    where,
    columns.map(c => c.key)
  )
  return {
    items: page.map(r => {
      const ref: EntityRef = { kind: r.kind, type: r.type, id: r.id }
      return {
        entity: {
          ...ref,
          name: names.get(refKey(ref)) ?? ref.id,
          typeLabel: typeLabelOf(units, r.type),
        },
        facts: r.facts,
        needsLook: r.needsLook,
        lastObservedAt: r.lastObservedAt,
        keyFacts: keyFacts.get(refKey(ref)) ?? [],
      }
    }),
    total: total?.n ?? 0,
    columns,
    facets: {
      types: types
        .map(t => ({ value: t.value, label: typeLabelOf(units, t.value), count: t.count }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      sourceKinds: sourceKinds.map(k => ({
        value: k.value,
        label: SOURCE_KIND_LABELS[k.value],
        count: k.count,
      })),
    },
  }
}
