/**
 * How what we know hangs together, at two sizes: `GET /api/knowledge/map` counts kinds and the
 * links between kinds, and `GET /api/knowledge/entities/:type/:id/connections` is one entity with
 * what it names and what names it. Never every entity at once: that is a picture nobody can read.
 *
 * Every read goes through the document's visibility, like the list: a link or an entity known only
 * from a hidden document is not here, and neither is it counted.
 */
import {
  CONNECTIONS_PER_GROUP,
  type ConnectionGroup,
  type EntityConnections,
  type KnowledgeMap,
  type KnowledgeMapQuery,
  parseValueRef,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import { and, asc, eq, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm'
import { documents, knowledgeFacts } from '../../schema'
import type { AiKnowledgeDatabase } from '../internal/database'
import { stateInViewSql } from './facts-sql'
import {
  CURRENT_FACT_STATES,
  type EntityRef,
  entityNamedSql,
  entityNames,
  getEntityCard,
  keyFactsOf,
  openForReader,
  refKey,
  typeLabelOf,
  visibleFactsWhere,
} from './internal/facts-read'
import type { EntityTypeUnit } from './internal/registry'
import { valueRefOf } from './values'

/** Rows read for one entity's connections: past it a group's `total` is a floor. */
const MAX_LINKS = 2000

const currentFacts = (scope: AccessScope): SQL | undefined =>
  and(visibleFactsWhere(scope), stateInViewSql(scope, CURRENT_FACT_STATES))

const joinDocuments = (scope: AccessScope) =>
  and(eq(documents.id, knowledgeFacts.documentId), eq(documents.tenantId, scope.tenantId))

export async function readKnowledgeMap(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  query: KnowledgeMapQuery
): Promise<KnowledgeMap> {
  const where = and(
    currentFacts(scope),
    query.sourceKind?.length ? inArray(knowledgeFacts.sourceKind, query.sourceKind) : undefined,
    query.q ? entityNamedSql(scope, query.q) : undefined
  )
  const matching = db
    .select({
      kind: knowledgeFacts.entityKind,
      type: knowledgeFacts.entityType,
      id: knowledgeFacts.entityId,
    })
    .from(knowledgeFacts)
    .innerJoin(documents, joinDocuments(scope))
    .where(and(eq(knowledgeFacts.tenantId, scope.tenantId), where))
    .groupBy(knowledgeFacts.entityKind, knowledgeFacts.entityType, knowledgeFacts.entityId)
    .having(query.needsLook ? sql`count(*) filter (where ${openForReader(scope)}) > 0` : undefined)
  const listed = matching.as('listed')
  const count = sql<number>`(count(*))::int`.mapWith(Number)
  // `<kind>:<type>:<id>`, and a type holds no colon.
  const namedType = sql<string>`split_part(${knowledgeFacts.valueRef}, ':', 2)`
  const pairs = sql<number>`(count(distinct (${knowledgeFacts.entityId}, ${knowledgeFacts.valueRef})))::int`
  const [types, links] = await Promise.all([
    db.select({ type: listed.type, total: count }).from(listed).groupBy(listed.type),
    db
      .select({
        from: knowledgeFacts.entityType,
        to: namedType.as('named_type'),
        key: knowledgeFacts.key,
        count: pairs.mapWith(Number),
      })
      .from(knowledgeFacts)
      .innerJoin(documents, joinDocuments(scope))
      .where(
        and(
          eq(knowledgeFacts.tenantId, scope.tenantId),
          where,
          isNotNull(knowledgeFacts.valueRef),
          query.needsLook
            ? sql`(${knowledgeFacts.entityKind}, ${knowledgeFacts.entityType}, ${knowledgeFacts.entityId}) in (${matching})`
            : undefined
        )
      )
      .groupBy(knowledgeFacts.entityType, namedType, knowledgeFacts.key),
  ])
  const shown = new Set(types.map(t => t.type))
  return {
    types: types
      .map(t => ({ type: t.type, label: typeLabelOf(units, t.type), total: t.total }))
      .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)),
    links: links
      .filter(l => shown.has(l.from) && shown.has(l.to))
      .sort((a, b) => b.count - a.count || `${a.from}${a.key}`.localeCompare(`${b.from}${b.key}`)),
  }
}

/** One entity's connections, grouped by the key that joins them and the kind at the other end. */
export async function readEntityConnections(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  type: string,
  id: string
): Promise<EntityConnections> {
  // The card's own rule for who may open it, and the 404.
  const { entity } = await getEntityCard(db, units, scope, type, id)
  const self: EntityRef = { kind: entity.kind, type: entity.type, id: entity.id }
  const selfRef = valueRefOf(self)
  const rows = await db
    .select({
      kind: knowledgeFacts.entityKind,
      type: knowledgeFacts.entityType,
      id: knowledgeFacts.entityId,
      key: knowledgeFacts.key,
      valueRef: knowledgeFacts.valueRef,
      needsLook: sql<boolean>`bool_or(${openForReader(scope)})`,
    })
    .from(knowledgeFacts)
    .innerJoin(documents, joinDocuments(scope))
    .where(
      and(
        eq(knowledgeFacts.tenantId, scope.tenantId),
        currentFacts(scope),
        or(
          eq(knowledgeFacts.valueRef, selfRef),
          and(
            isNotNull(knowledgeFacts.valueRef),
            eq(knowledgeFacts.entityKind, self.kind),
            eq(knowledgeFacts.entityType, self.type),
            eq(knowledgeFacts.entityId, self.id)
          )
        )
      )
    )
    .groupBy(
      knowledgeFacts.entityKind,
      knowledgeFacts.entityType,
      knowledgeFacts.entityId,
      knowledgeFacts.key,
      knowledgeFacts.valueRef
    )
    .orderBy(asc(knowledgeFacts.key), asc(knowledgeFacts.entityId), asc(knowledgeFacts.valueRef))
    .limit(MAX_LINKS)

  const joined = rows.flatMap(row => {
    const about: EntityRef = { kind: row.kind, type: row.type, id: row.id }
    const direction = refKey(about) === refKey(self) ? ('out' as const) : ('in' as const)
    const other = direction === 'out' ? parseValueRef(row.valueRef) : about
    return other && refKey(other) !== refKey(self)
      ? [{ direction, key: row.key, other, needsLook: row.needsLook === true }]
      : []
  })
  const names = await entityNames(
    db,
    units,
    scope,
    joined.map(j => j.other)
  )
  const byGroup = new Map<string, { of: (typeof joined)[number]; items: typeof joined }>()
  for (const link of joined) {
    // A row since deleted has no name to show.
    if (!names.has(refKey(link.other))) continue
    const at = `${link.direction}:${link.key}:${link.other.type}`
    const group = byGroup.get(at) ?? { of: link, items: [] }
    group.items.push(link)
    byGroup.set(at, group)
  }
  const nameOf = (ref: EntityRef) => names.get(refKey(ref)) ?? ref.id
  const groups = [...byGroup.values()].map(({ of, items }) => ({
    of,
    total: items.length,
    items: items
      .sort((a, b) => nameOf(a.other).localeCompare(nameOf(b.other)))
      .slice(0, CONNECTIONS_PER_GROUP),
  }))
  const others = new Map(groups.flatMap(g => g.items.map(i => [refKey(i.other), i.other] as const)))
  // What it names is a connection of its own; the rest tells one from another.
  const facts = await keyFactsOf(
    db,
    units,
    scope,
    [...others.values()],
    and(stateInViewSql(scope, CURRENT_FACT_STATES), isNull(knowledgeFacts.valueRef))
  )
  return {
    groups: groups
      .map(({ of, total, items }): ConnectionGroup => {
        const held = new Map<string, number>()
        for (const item of items) {
          for (const { key } of facts.get(refKey(item.other)) ?? []) {
            held.set(key, (held.get(key) ?? 0) + 1)
          }
        }
        const [column = null] = [...held].sort((a, b) => b[1] - a[1]).map(([key]) => key)
        const typeLabel = typeLabelOf(units, of.other.type)
        return {
          direction: of.direction,
          key: of.key,
          type: of.other.type,
          typeLabel,
          total,
          column,
          items: items.map(({ other, needsLook }) => ({
            entity: { ...other, name: nameOf(other), typeLabel },
            fact: facts.get(refKey(other))?.find(f => f.key === column) ?? null,
            needsLook,
          })),
        }
      })
      .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key)),
  }
}
