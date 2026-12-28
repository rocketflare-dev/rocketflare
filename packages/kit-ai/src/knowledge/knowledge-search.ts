/**
 * What the knowledge unit puts in the search box: the things facts are kept about, the facts
 * themselves, and documents. Each reads through the reader's own `AccessScope`, so a hidden document
 * leaves no name, value or passage here. Search with filters and every passage is
 * `documents/documents.ts`.
 */
import {
  documentPath,
  documentTypeLabel,
  SEARCH_MAX_LIMIT,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { ANSWERABLE_FACT_STATES, entityPath } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { SEARCH_KIND } from '@rocketflare/kit-contracts/search'
import { containsPattern } from '@rocketflare/kit-core/db/internal/like'
import { nameRank, namesMatch, wordsOf } from '@rocketflare/kit-core/search/match'
import type { SearchList } from '@rocketflare/kit-core/search/search'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { documents, knowledgeEntities, knowledgeFacts } from '../schema'
import { visibleDocuments } from './documents/document-visibility'
import { entitiesMentionedIn, findEntitiesByName } from './facts/entities'
import { stateInViewSql } from './facts/facts-sql'
import { entityNames, refKey, selectFacts, viewState } from './facts/internal/facts-read'
import { knowledgeEntityType, openEntityTypes } from './facts/internal/registry'
import { searchKnowledgeChunks } from './internal/retrieval'

const FACTS = {
  guard: { action: 'read', subject: 'KnowledgeFact' },
  feature: 'knowledge-facts',
} as const

const DETAIL_MAX = 240

/** By name as it is typed, and by being named somewhere in a question. */
const recordList: SearchList = {
  ...FACTS,
  kind: SEARCH_KIND.record,
  label: 'Records',
  order: 10,
  async find({ db, scope, units }, { q, limit }) {
    const registrations = openEntityTypes(units, scope)
    const [named, mentioned] = await Promise.all([
      findEntitiesByName(db, scope, q, { registrations, limit }),
      entitiesMentionedIn(db, scope, q, limit, registrations),
    ])
    const found = new Map([...mentioned, ...named].map(e => [refKey(e), e]))
    return [...found.values()]
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map(e => ({
        id: refKey(e),
        title: e.name,
        detail: null,
        label: knowledgeEntityType(units, e.type)?.label ?? e.type,
        href: entityPath(e.type, e.id),
      }))
  },
}

/** What is known, by the fact's own words: what it is about, which fact, and its value. */
const factList: SearchList = {
  ...FACTS,
  kind: SEARCH_KIND.fact,
  label: 'Facts',
  order: 20,
  async find({ db, scope, units }, { q, limit }) {
    // Each word is in the fact or in the name of what it is about. The names are looked up once a
    // word, never joined to every fact: this runs at each pause in typing.
    const said = sql`(replace(${knowledgeFacts.key}, '_', ' ') || ' ' || ${knowledgeFacts.valueText})`
    const words = wordsOf(q).map(word => {
      const named = sql`${knowledgeEntities.tenantId} = ${scope.tenantId} and ${knowledgeEntities.name} ilike ${containsPattern(word)}`
      return sql`(${said} ilike ${containsPattern(word)} or ${knowledgeFacts.entityId} in (select ${knowledgeEntities.id}::text from ${knowledgeEntities} where ${named} union select ${knowledgeEntities.promotedId} from ${knowledgeEntities} where ${named} and ${knowledgeEntities.promotedId} is not null))`
    })
    if (words.length === 0) return []
    const facts = await selectFacts(
      db,
      scope,
      and(stateInViewSql(scope, ANSWERABLE_FACT_STATES), ...words),
      { orderBy: [desc(knowledgeFacts.observedAt), desc(knowledgeFacts.id)], limit: limit * 3 }
    )
    const refs = facts.map(f => ({
      kind: f.row.entityKind,
      type: f.row.entityType,
      id: f.row.entityId,
    }))
    const names = await entityNames(db, units, scope, refs)
    // Several documents saying one thing are one line; two values are two.
    const lines = new Map<string, (typeof facts)[number]>()
    facts.forEach((f, i) => {
      const line = `${refKey(refs[i] as (typeof refs)[number])}|${f.row.key}|${f.row.valueText}`
      if (!lines.has(line)) lines.set(line, f)
    })
    return [...lines.values()].slice(0, limit).map(f => {
      const ref = { kind: f.row.entityKind, type: f.row.entityType, id: f.row.entityId }
      const key = f.row.key.replaceAll('_', ' ')
      return {
        id: f.row.id,
        title: `${key.charAt(0).toUpperCase()}${key.slice(1)}: ${f.row.valueText}`,
        detail: names.get(refKey(ref)) ?? null,
        ...(viewState(f) === 'conflicting' && { label: 'Sources disagree' }),
        date: f.row.observedAt,
        href: entityPath(ref.type, ref.id),
      }
    })
  },
}

/**
 * Documents by title, then by a word in them; one line each. Meaning is left to the results
 * page: it always has a nearest passage, so here nonsense would "find" five, and a palette that asks at
 * every pause in typing should wait on no model and pay for none.
 */
const documentList: SearchList = {
  kind: SEARCH_KIND.document,
  label: 'Documents',
  order: 30,
  guard: { action: 'read', subject: 'Document' },
  async find({ db, cfg, platform, scope, defer }, { q, limit }) {
    const mine = and(eq(documents.tenantId, scope.tenantId), visibleDocuments(scope))
    const [titled, { hits }] = await Promise.all([
      db
        .select({ id: documents.id })
        .from(documents)
        .where(and(mine, namesMatch(documents.title, q)))
        .orderBy(asc(nameRank(documents.title, q)), desc(documents.writtenAt), asc(documents.id))
        .limit(limit),
      searchKnowledgeChunks(db, cfg, platform, scope, {
        query: q,
        limit: Math.min(limit * 3, SEARCH_MAX_LIMIT),
        rerank: false,
        semantic: false,
        defer,
      }),
    ])
    const passage = new Map<string, (typeof hits)[number]>()
    for (const hit of hits) {
      if (!passage.has(hit.documentId)) passage.set(hit.documentId, hit)
    }
    const ids = [...new Set([...titled.map(d => d.id), ...passage.keys()])].slice(0, limit)
    if (ids.length === 0) return []
    const rows = await db
      .select({
        id: documents.id,
        title: documents.title,
        contentType: documents.contentType,
        writtenAt: documents.writtenAt,
      })
      .from(documents)
      .where(and(mine, inArray(documents.id, ids)))
    const byId = new Map(rows.map(d => [d.id, d]))
    return ids.flatMap(id => {
      const doc = byId.get(id)
      if (!doc) return []
      const hit = passage.get(id)
      const text = hit?.text.replace(/\s+/g, ' ').trim() ?? ''
      return [
        {
          id,
          title: doc.title,
          detail: text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text || null,
          label: documentTypeLabel(doc.contentType),
          ...(doc.writtenAt && { date: doc.writtenAt }),
          href: documentPath(id, hit ? { offset: hit.charOffset, q } : {}),
        },
      ]
    })
  },
}

export const knowledgeSearchLists: readonly SearchList[] = [recordList, factList, documentList]
