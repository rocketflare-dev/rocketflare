/**
 * Facts for a MODEL: what `lookup_facts` and `search_knowledge`'s `facts` block answer —
 * facts grouped by entity, each cited (document title and quote) and labelled with its state in
 * the reader's view, through the same visibility as every other fact read (`facts-read.ts`).
 *
 * - **Answerable only.** `accepted`, `unconfirmed` and `conflicting`; `rejected` never;
 *   `superseded` only when `asOf` falls inside its validity window (it WAS true then). With
 *   `asOf`, a fact whose window excludes that day is left out.
 * - **Both sides.** A conflicting fact's other sides are on the same entity and key, so they come
 *   back in the same group, each with its own source; `preferred` marks the side an answer leads
 *   with (`preferredFact` over the visible sides) — both are always to be cited.
 * - **What was settled is said too.** A rejected or replaced value is still in its document's text,
 *   and a passage saying it looks like a disagreement: `settled` lists those apart from the facts.
 * - **Backwards, one hop.** A lookup by name also answers the facts that NAME the entity
 *   (`value_ref`) in `referencedBy`, with its own cap.
 */
import {
  ANSWERABLE_FACT_STATES,
  type FactHit,
  type FactHitGroup,
  type LookupFactsResult,
  parseValueRef,
  preferredFact,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import { and, asc, desc, eq, inArray, isNull, lte, not, or, type SQL, sql } from 'drizzle-orm'
import { knowledgeFacts } from '../../../schema'
import type { AiKnowledgeDatabase } from '../../internal/database'
import { entitiesMentionedIn, type FoundEntity, findEntitiesByName } from '../entities'
import { stateInViewSql, validToSql } from '../facts-sql'
import { valueRefOf } from '../values'
import {
  countFacts,
  type EntityRef,
  entityNames,
  type ReadFact,
  refKey,
  selectFacts,
  setByOf,
  viewState,
} from './facts-read'
import { type EntityTypeUnit, knowledgeEntityType, openEntityTypes } from './registry'

/** Entities one lookup resolves a name to. */
export const LOOKUP_MAX_ENTITIES = 5
/** Facts one answer carries; the rest are counted in `omitted`. */
export const LOOKUP_MAX_FACTS = 60
/** Facts naming the entity that `referencedBy` carries, the other sides of a conflict not counted. */
export const LOOKUP_MAX_REFERENCES = 40
/** Entities and facts `search_knowledge` adds for the entities a query mentions. */
export const SEARCH_FACTS_MAX_ENTITIES = 3
export const SEARCH_FACTS_MAX_FACTS = 24
/** Settled values one answer carries, the newest. */
const MAX_SETTLED = 30

export const FACTS_NOTE =
  'Each fact has a `state`. accepted: state it, citing its document. unconfirmed: use it but say it is unconfirmed. conflicting: the sources disagree — give EVERY side for that key with its value and the document it came from, never just one; you may lead with the side marked `preferred`. superseded: it was true for the dates in its validity window, not now. `confirmed`: a person checked it. `setBy`: that person set the value by hand, so cite them and not `documentTitle`, which says something else. `settled` lists values that no longer stand though a document or a passage still says them (rejected: a person said it is not right; superseded: a later one replaced it): they are not a disagreement. Do not mention them, not even to say they were left out, unless the question is about them or the history.'

export interface LookupFactsInput {
  entity?: string
  type?: string
  key?: string
  /** ISO day: the facts that were true then. */
  asOf?: string
}

/** Answerable in the reader's view: a fact superseded only out of it is answerable for them. */
function stateWhere(scope: AccessScope, asOf: Date | null): SQL | undefined {
  if (!asOf) return stateInViewSql(scope, ANSWERABLE_FACT_STATES)
  const ended = validToSql(scope)
  return and(
    inArray(knowledgeFacts.state, [...ANSWERABLE_FACT_STATES, 'superseded']),
    or(isNull(knowledgeFacts.validFrom), lte(knowledgeFacts.validFrom, asOf)),
    sql`(${ended} is null or ${ended} >= ${asOf.toISOString()}::timestamptz)`
  )
}

function refWhere(refs: readonly EntityRef[]): SQL | undefined {
  return or(
    ...refs.map(r =>
      and(
        eq(knowledgeFacts.entityKind, r.kind),
        eq(knowledgeFacts.entityType, r.type),
        eq(knowledgeFacts.entityId, r.id)
      )
    )
  )
}

/** `{ names }` for a fact whose value names an entity, or nothing. */
function namedBy(
  valueRef: string | null,
  names: ReadonlyMap<string, string>
): Pick<FactHit, 'names'> {
  const v = parseValueRef(valueRef)
  if (!v) return {}
  return { names: { ...v, name: names.get(refKey(v)) ?? v.id } }
}

function entityOf(
  units: readonly EntityTypeUnit[],
  ref: EntityRef,
  names: ReadonlyMap<string, string>
): FactHitGroup['entity'] {
  const typeLabel = knowledgeEntityType(units, ref.type)?.label
  return { ...ref, name: names.get(refKey(ref)) ?? ref.id, ...(typeLabel && { typeLabel }) }
}

/**
 * Add what was `settled` about `about` to its groups; an entity left with nothing but settled
 * values gets a group of its own. A value a current fact also states is not listed.
 */
async function withSettled(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  groups: FactHitGroup[],
  about: ReadonlyMap<string, FactHitGroup['entity']>,
  key?: string
): Promise<FactHitGroup[]> {
  if (about.size === 0) return groups
  const found = await selectFacts(
    db,
    scope,
    and(
      refWhere([...about.values()]),
      inArray(knowledgeFacts.state, ['rejected', 'superseded']),
      key ? eq(knowledgeFacts.key, key) : undefined
    ),
    { orderBy: [desc(knowledgeFacts.observedAt), asc(knowledgeFacts.id)], limit: MAX_SETTLED }
  )
  const byEntity = new Map(groups.map(g => [refKey(g.entity), g]))
  for (const f of found) {
    const state = viewState(f)
    if (state !== 'rejected' && state !== 'superseded') continue
    const ref = refKey({ kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId })
    const entity = about.get(ref)
    if (!entity) continue
    const group = byEntity.get(ref) ?? { entity, facts: [] }
    byEntity.set(ref, group)
    if (group.facts.some(h => h.key === f.row.key && h.valueText === f.row.valueText)) continue
    group.settled = [
      ...(group.settled ?? []),
      {
        key: f.row.key,
        valueText: f.row.valueText,
        state,
        documentId: f.row.documentId,
        documentTitle: f.documentTitle,
      },
    ]
  }
  return [...byEntity.values()].filter(g => g.facts.length > 0 || g.settled)
}

/** Group read facts by entity (in first-seen order) as `factHitSchema`s. */
async function toGroups(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  facts: readonly ReadFact[],
  known: ReadonlyMap<string, string> = new Map()
): Promise<FactHitGroup[]> {
  const refs = new Map<string, EntityRef>()
  for (const f of facts) {
    const ref: EntityRef = { kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }
    refs.set(refKey(ref), ref)
  }
  // The entities `refs` keys name ("Marcus" → the person Marcus Bell), named the same way.
  const named = new Map<string, EntityRef>()
  for (const f of facts) {
    const v = parseValueRef(f.row.valueRef)
    if (v) named.set(refKey(v), v)
  }
  const unnamed = [...refs.values(), ...named.values()].filter(r => !known.has(refKey(r)))
  const names = new Map([...known, ...(await entityNames(db, units, scope, unnamed))])
  const byId = new Map(facts.map(f => [f.row.id, f]))
  const groups = new Map<string, FactHitGroup>()
  for (const f of facts) {
    const ref: EntityRef = { kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }
    const key = refKey(ref)
    const entity = entityOf(units, ref, names)
    const group = groups.get(key) ?? { entity, facts: [] }
    const state = viewState(f)
    const sides =
      state === 'conflicting'
        ? [f, ...f.visibleConflicts.map(id => byId.get(id)).filter((x): x is ReadFact => !!x)]
        : [f]
    // In one order whichever side asks: `preferredFact` breaks a tie by the order it is given, so
    // two facts of one moment would each name the other, and neither would lead.
    sides.sort((a, b) => (a.row.id < b.row.id ? -1 : 1))
    const preferred =
      sides.length < 2 ||
      preferredFact(
        sides.map(s => ({ ...s, observedAt: s.row.observedAt, sourceKind: s.row.sourceKind }))
      )?.row.id === f.row.id
    const setBy = setByOf(f)
    const hit: FactHit = {
      factId: f.row.id,
      entity,
      key: f.row.key,
      value: f.row.value,
      valueText: f.row.valueText,
      ...namedBy(f.row.valueRef, names),
      state,
      preferred,
      conflictsWith: f.visibleConflicts,
      sourceKind: f.row.sourceKind,
      documentId: f.row.documentId,
      documentTitle: f.documentTitle,
      quote: f.row.quote,
      ...(setBy !== null && { setBy }),
      validFrom: f.row.validFrom,
      validTo: f.row.validTo,
      observedAt: f.row.observedAt,
      ...(f.row.confirmedAt && { confirmed: true as const }),
    }
    group.facts.push(hit)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** Read the facts for these entities (and filters), capped, oldest first per entity and key. */
async function readFor(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  where: SQL | undefined,
  asOf: Date | null,
  max: number
): Promise<{ facts: ReadFact[]; omitted: number }> {
  const matching = and(where, stateWhere(scope, asOf))
  const found = await selectFacts(db, scope, matching, {
    orderBy: [
      asc(knowledgeFacts.entityType),
      asc(knowledgeFacts.entityId),
      asc(knowledgeFacts.key),
      asc(knowledgeFacts.observedAt),
    ],
    limit: max + 1,
  })
  if (found.length <= max) return { facts: found, omitted: 0 }
  return { facts: found.slice(0, max), omitted: (await countFacts(db, scope, matching)) - max }
}

/**
 * The facts about other entities that name one of `found`. A side of a disagreement that names
 * somebody else is read too: without it an answer would state one side as if nobody disputed it.
 */
async function readReferences(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  found: readonly FoundEntity[],
  key: string | undefined,
  asOf: Date | null
): Promise<{ facts: ReadFact[]; omitted: number }> {
  const about = refWhere(found)
  const where = and(
    inArray(knowledgeFacts.valueRef, found.map(valueRefOf)),
    about ? not(about) : undefined,
    key ? eq(knowledgeFacts.key, key) : undefined
  )
  const { facts, omitted } = await readFor(db, scope, where, asOf, LOOKUP_MAX_REFERENCES)
  const held = new Set(facts.map(f => f.row.id))
  const missing = [...new Set(facts.flatMap(f => f.visibleConflicts))].filter(id => !held.has(id))
  if (missing.length === 0) return { facts, omitted }
  const sides = await selectFacts(
    db,
    scope,
    and(inArray(knowledgeFacts.id, missing), stateWhere(scope, asOf))
  )
  return { facts: [...facts, ...sides], omitted }
}

function namesOf(found: readonly FoundEntity[]): Map<string, string> {
  return new Map(found.map(e => [refKey(e), e.name]))
}

const unknownEntityHint = (name: string) =>
  `No entity called "${name}" is known. Try another spelling, a shorter name, or search_knowledge.`

/** `lookup_facts`. */
export async function lookupFacts(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  input: LookupFactsInput
): Promise<LookupFactsResult> {
  const asOf = input.asOf ? new Date(`${input.asOf}T00:00:00Z`) : null
  if (!input.entity && !input.type && !input.key) {
    return {
      entities: [],
      hint: 'Name an `entity` (a customer, a supplier…), a `type`, or a `key` to look up.',
    }
  }
  let found: FoundEntity[] = []
  if (input.entity) {
    found = await findEntitiesByName(db, scope, input.entity, {
      types: input.type ? [input.type] : undefined,
      registrations: openEntityTypes(units, scope),
      limit: LOOKUP_MAX_ENTITIES,
    })
    if (found.length === 0) return { entities: [], hint: unknownEntityHint(input.entity) }
  }
  const where = and(
    found.length > 0 ? refWhere(found) : undefined,
    input.type ? eq(knowledgeFacts.entityType, input.type) : undefined,
    input.key ? eq(knowledgeFacts.key, input.key) : undefined
  )
  const [{ facts, omitted }, references] = await Promise.all([
    readFor(db, scope, where, asOf, LOOKUP_MAX_FACTS),
    found.length > 0
      ? readReferences(db, scope, found, input.key, asOf)
      : { facts: [], omitted: 0 },
  ])
  const [current, referencedBy] = await Promise.all([
    toGroups(db, units, scope, facts, namesOf(found)),
    toGroups(db, units, scope, references.facts, namesOf(found)),
  ])
  // `asOf` already answers a replaced value, where it was true.
  const about = found.length > 0 ? found.map(e => entityOf(units, e, namesOf(found))) : []
  const entities = asOf
    ? current
    : await withSettled(
        db,
        scope,
        current,
        new Map([...about, ...current.map(g => g.entity)].map(e => [refKey(e), e])),
        input.key
      )
  const result: LookupFactsResult = { entities }
  if (referencedBy.length > 0) result.referencedBy = referencedBy
  if (references.omitted > 0) result.referencedByOmitted = references.omitted
  if (entities.length === 0 && referencedBy.length === 0) {
    result.hint = input.key
      ? `No fact with key "${input.key}" is held${asOf ? ` for ${input.asOf}` : ''}. Try without the key, or search_knowledge.`
      : 'No facts are held for that. Try search_knowledge for the documents themselves.'
  } else {
    result.note = FACTS_NOTE
  }
  if (omitted > 0) {
    result.omitted = omitted
    result.hint = `${omitted} more fact(s) matched — narrow with \`key\` or \`type\`.`
  } else if (references.omitted > 0) {
    result.hint = `${references.omitted} more fact(s) name it: say the list is not complete, or narrow with \`key\`.`
  }
  return result
}

/**
 * `search_knowledge`'s `facts` block: the facts about the entities the query names — staging
 * entities and registered types' domain rows (`entitiesMentionedIn`). Candidates are read best
 * first and the cap applies to entities WITH a visible answerable fact, so a named row with
 * nothing to say for this reader never crowds out one that has.
 */
export async function factsForQuery(
  db: AiKnowledgeDatabase,
  units: readonly EntityTypeUnit[],
  scope: AccessScope,
  query: string
): Promise<FactHitGroup[]> {
  const found = await entitiesMentionedIn(
    db,
    scope,
    query,
    SEARCH_FACTS_MAX_ENTITIES * 2,
    openEntityTypes(units, scope)
  )
  if (found.length === 0) return []
  const { facts } = await readFor(db, scope, refWhere(found), null, SEARCH_FACTS_MAX_FACTS * 2)
  const order = new Map(found.map((e, i) => [refKey(e), i]))
  const ranked = [
    ...new Set(
      facts.map(f => refKey({ kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }))
    ),
  ]
    .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .slice(0, SEARCH_FACTS_MAX_ENTITIES)
  const keep = new Set(ranked)
  const kept = facts
    .filter(f =>
      keep.has(refKey({ kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }))
    )
    .slice(0, SEARCH_FACTS_MAX_FACTS)
  const current = await toGroups(db, units, scope, kept, namesOf(found))
  const about = new Map(current.map(g => [refKey(g.entity), g.entity]))
  for (const e of found) {
    if (about.size >= SEARCH_FACTS_MAX_ENTITIES) break
    if (!about.has(refKey(e))) about.set(refKey(e), entityOf(units, e, namesOf(found)))
  }
  const groups = await withSettled(db, scope, current, about)
  return groups.sort(
    (a, b) => (order.get(refKey(a.entity)) ?? 0) - (order.get(refKey(b.entity)) ?? 0)
  )
}
