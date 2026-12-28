/**
 * Entity resolution for extraction: which entity a mention ("Harbour View Dental", "HVD")
 * is about. Per mention, in order — the registered `resolve` for a type with a domain table (or
 * the default trigram resolver over its label and alias columns), then the tenant's STAGING
 * entities of that type (trigram on name and aliases, plus the name embedding when an embedder
 * resolves), then a new staging entity.
 *
 * The decision, over every candidate scored in [0, 1]:
 *
 * - exactly one candidate at or above `LINK_THRESHOLD` (or exactly one exact name/alias match
 *   among several) → link to it, adding the mention's names to a staging entity's aliases when
 *   the document is tenant-visible (see `ResolveContext.documentVisibility`);
 * - several at or above it, or the best in the review band [`REVIEW_THRESHOLD`, `LINK_THRESHOLD`)
 *   → a NEW staging entity carrying `possibleMatches` and `reviewerUserId` — the "is this the same
 *   as …?" review item. Never a guess, so two similar names never silently share facts;
 * - nothing in the band → a new staging entity, no review.
 *
 * The thresholds were read off `pg_trgm` `similarity()` over the kit fixture's names: a fuller form
 * of the same name scores ≥ 0.6 ("Riverside Lodge" / "Riverside Lodge Care Home" 0.62, "Harbour
 * View Dental" / "… Practice Ltd" 0.61), the planted confusable twin sits in the band ("Harbourside
 * Dental Lab" / "Harbour View Dental" 0.48), and unrelated names of one kind sit below it
 * ("Ashcombe Plant Hire" / "Ashcombe Business Park" 0.30). An embedding alone never LINKS — two
 * different companies in one trade embed close together — it can only raise a candidate into the
 * review band (cosine ≥ `EMBED_REVIEW_COSINE`).
 *
 * Every query names `scope.tenantId`, so a mention can only ever resolve inside its own tenant.
 */
import type {
  EntityKind,
  PossibleMatchCandidate,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { asAppDatabase } from '@rocketflare/kit-core/db/client'
import {
  type AccessScope,
  fullAccessScope,
} from '@rocketflare/kit-core/permissions/internal/access'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { knowledgeEntities } from '../../schema'
import type { AiKnowledgeDatabase } from '../internal/database'
import { entityVisibleSql } from './facts-sql'
import { mentionFinderFor, resolverFor } from './internal/resolve'
import type { EntityTypeRegistration } from './types'

/** At or above: one candidate links. */
export const LINK_THRESHOLD = 0.6
/** At or above (and below `LINK_THRESHOLD`): a possible match for a person to settle. */
export const REVIEW_THRESHOLD = 0.45
/** A name embedding this close puts a candidate in the review band, never above it. */
export const EMBED_REVIEW_COSINE = 0.9
/** Candidates kept per mention. */
const CANDIDATE_LIMIT = 5

export interface Mention {
  /** The name the model used for the entity. */
  name: string
  /** Other names the same passage uses for it. */
  aliases: readonly string[]
}

export interface ResolvedEntity {
  kind: EntityKind
  id: string
  /** The entity's own name (the domain row's label, or the staging entity's name). */
  name: string
  /** A new staging entity was written for this mention. */
  created: boolean
  /** The new entity carries a possible-match review item. */
  possibleMatch: boolean
}

export interface ResolveContext {
  db: AiKnowledgeDatabase
  tenantId: string
  /**
   * The visibility of the document the mention was read from: `tenant` only when every member may
   * open it (tenant visibility in the core collection), `groups` for a group-restricted document
   * or one in a unit's collection. Only a `tenant` document adds names to an entity — as aliases
   * of the one it links to, or of the one it creates. An entity is shared by every document that
   * names it, and its aliases are shown (and searched) wherever the entity is visible, so a name
   * read from a document some members cannot open would reach them. The mention still links by
   * every name it has.
   */
  documentVisibility: 'tenant' | 'groups'
  /** Who is asked about a possible match. */
  reviewerUserId: string | null
  /** Embeds a name, or null without an embedder. */
  embedName?: ((name: string) => Promise<{ vector: number[]; model: string } | null>) | null
}

export const normaliseName = (name: string) =>
  name.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()

function namesOf(mention: Mention): string[] {
  const out: string[] = []
  for (const n of [mention.name, ...mention.aliases]) {
    const clean = n.trim().replace(/\s+/g, ' ')
    if (clean && !out.some(o => normaliseName(o) === normaliseName(clean))) out.push(clean)
  }
  return out
}

const vectorLiteral = (vector: readonly number[]) => `[${vector.join(',')}]`

type Candidate = PossibleMatchCandidate & { exact: boolean }

function merge(into: Map<string, Candidate>, c: Candidate) {
  const key = `${c.kind}:${c.id}`
  const existing = into.get(key)
  if (!existing || c.score > existing.score || (c.exact && !existing.exact)) {
    into.set(key, { ...c, exact: c.exact || (existing?.exact ?? false) })
  }
}

/** Staging candidates by trigram over name + aliases, for every name of the mention. */
async function stagingCandidates(
  ctx: ResolveContext,
  type: string,
  names: readonly string[]
): Promise<Candidate[]> {
  const out: Candidate[] = []
  for (const name of names) {
    const score = sql<number>`greatest(similarity(${knowledgeEntities.name}, ${name}), coalesce((select max(similarity(a, ${name})) from unnest(${knowledgeEntities.aliases}) as a), 0))`
    const exact = sql<boolean>`(lower(${knowledgeEntities.name}) = lower(${name}) or exists (select 1 from unnest(${knowledgeEntities.aliases}) as a where lower(a) = lower(${name})))`
    const rows = await ctx.db
      .select({
        id: knowledgeEntities.id,
        name: knowledgeEntities.name,
        promotedType: knowledgeEntities.promotedType,
        promotedId: knowledgeEntities.promotedId,
        score: sql<number>`(${score})::float8`,
        exact,
      })
      .from(knowledgeEntities)
      .where(
        and(
          eq(knowledgeEntities.tenantId, ctx.tenantId),
          eq(knowledgeEntities.type, type),
          isNull(knowledgeEntities.mergedInto),
          sql`(${score} >= ${REVIEW_THRESHOLD} or ${exact})`
        )
      )
      .orderBy(sql`${score} desc`)
      .limit(CANDIDATE_LIMIT)
    for (const row of rows) {
      const promoted = row.promotedType === type && row.promotedId
      out.push({
        kind: promoted ? 'domain' : 'staging',
        id: promoted ? (row.promotedId as string) : row.id,
        label: row.name,
        score: row.exact ? 1 : Math.min(1, Math.max(0, Number(row.score))),
        exact: Boolean(row.exact),
      })
    }
  }
  return out
}

/** Staging candidates whose name embedding is close: scored into the review band at most. */
async function embeddingCandidates(
  ctx: ResolveContext,
  type: string,
  embedding: { vector: number[]; model: string },
  minCosine = EMBED_REVIEW_COSINE
): Promise<Candidate[]> {
  const literal = vectorLiteral(embedding.vector)
  const cosine = sql<number>`(1 - (${knowledgeEntities.embedding} <=> ${literal}::vector))::float8`
  const rows = await ctx.db
    .select({ id: knowledgeEntities.id, name: knowledgeEntities.name, cosine })
    .from(knowledgeEntities)
    .where(
      and(
        eq(knowledgeEntities.tenantId, ctx.tenantId),
        eq(knowledgeEntities.type, type),
        eq(knowledgeEntities.embeddingModel, embedding.model),
        isNull(knowledgeEntities.mergedInto),
        isNull(knowledgeEntities.promotedId)
      )
    )
    .orderBy(sql`${knowledgeEntities.embedding} <=> ${literal}::vector`)
    .limit(3)
  return rows
    .filter(r => Number(r.cosine) >= minCosine)
    .map(r => ({
      kind: 'staging' as const,
      id: r.id,
      label: r.name,
      // A review-band cosine sits in the band; a merely nearby one below it (a judge's pool).
      score:
        Number(r.cosine) >= EMBED_REVIEW_COSINE
          ? Math.min(Number(r.cosine), LINK_THRESHOLD - 0.01)
          : REVIEW_THRESHOLD - 0.01,
      exact: false,
    }))
}

async function addAliases(ctx: ResolveContext, id: string, names: readonly string[]) {
  if (ctx.documentVisibility !== 'tenant') return
  const row = await ctx.db.query.knowledgeEntities.findFirst({
    columns: { name: true, aliases: true },
    where: and(eq(knowledgeEntities.id, id), eq(knowledgeEntities.tenantId, ctx.tenantId)),
  })
  if (!row) return
  const known = new Set([row.name, ...row.aliases].map(normaliseName))
  const fresh = names.filter(n => !known.has(normaliseName(n)))
  if (fresh.length === 0) return
  await ctx.db
    .update(knowledgeEntities)
    .set({ aliases: [...row.aliases, ...fresh] })
    .where(and(eq(knowledgeEntities.id, id), eq(knowledgeEntities.tenantId, ctx.tenantId)))
}

/** Pick from scored candidates — pure, the tests' seam. */
export function chooseCandidate(
  candidates: readonly Candidate[]
): { link: Candidate } | { review: Candidate[] } | { none: true } {
  const ranked = [...candidates].sort((a, b) => b.score - a.score)
  const above = ranked.filter(c => c.score >= LINK_THRESHOLD)
  const exact = above.filter(c => c.exact)
  if (exact.length === 1) return { link: exact[0] as Candidate }
  if (above.length === 1) return { link: above[0] as Candidate }
  const band = ranked.filter(c => c.score >= REVIEW_THRESHOLD)
  if (band.length > 0) return { review: band.slice(0, CANDIDATE_LIMIT) }
  return { none: true }
}

/** At or above it a candidate is NEARBY: not enough to link or review, enough to ask about. */
export const NEARBY_SCORE = 0.3
/** A name embedding this close makes a candidate nearby. */
export const EMBED_NEARBY_COSINE = 0.75
/** Nearby candidates a judge is shown, best first. */
const NEARBY_LIMIT = 5

/** A candidate as extraction and the judge see it. */
export type MentionCandidate = PossibleMatchCandidate

/** A mention nothing links to yet: the staging entity it WOULD become. */
export interface PlannedEntity {
  type: string
  /** The mention's names, the first the entity's name. */
  names: string[]
  embedding: { vector: number[]; model: string } | null
  /** The possible-match review item it would carry, or null. */
  review: MentionCandidate[] | null
  /** Known entities close enough to ask a judge about (the review ones included), best first. */
  nearby: MentionCandidate[]
}

export type MentionPlan = { link: ResolvedEntity } | { create: PlannedEntity }

/** Staging candidates by trigram, kept from `NEARBY_SCORE` (the judge's pool, not a link). */
async function nearbyStaging(
  ctx: ResolveContext,
  type: string,
  names: readonly string[]
): Promise<Candidate[]> {
  const out: Candidate[] = []
  for (const name of names) {
    const score = sql<number>`greatest(similarity(${knowledgeEntities.name}, ${name}), word_similarity(${name}, ${knowledgeEntities.name}), word_similarity(${knowledgeEntities.name}, ${name}), coalesce((select max(greatest(similarity(a, ${name}), word_similarity(${name}, a))) from unnest(${knowledgeEntities.aliases}) as a), 0))`
    const rows = await ctx.db
      .select({
        id: knowledgeEntities.id,
        name: knowledgeEntities.name,
        promotedType: knowledgeEntities.promotedType,
        promotedId: knowledgeEntities.promotedId,
        score: sql<number>`(${score})::float8`,
      })
      .from(knowledgeEntities)
      .where(
        and(
          eq(knowledgeEntities.tenantId, ctx.tenantId),
          eq(knowledgeEntities.type, type),
          isNull(knowledgeEntities.mergedInto),
          sql`${score} >= ${NEARBY_SCORE}`
        )
      )
      .orderBy(sql`${score} desc`)
      .limit(NEARBY_LIMIT)
    for (const row of rows) {
      const promoted = row.promotedType === type && row.promotedId
      out.push({
        kind: promoted ? 'domain' : 'staging',
        id: promoted ? (row.promotedId as string) : row.id,
        label: row.name,
        // Never above the review band: nearness is a reason to ask, not to link.
        score: Math.min(Number(row.score), REVIEW_THRESHOLD - 0.01),
        exact: false,
      })
    }
  }
  return out
}

/**
 * Decide what one mention of a registered type is, WITHOUT writing a new entity: a link to an
 * existing one (`resolveMention`'s rules — the mention's names are added to a linked staging
 * entity's aliases), or the staging entity it would become (`create`), with its review item and
 * the nearby candidates a judge may be asked about. `commitPlanned` writes a plan.
 */
export async function planMention(
  ctx: ResolveContext,
  reg: EntityTypeRegistration,
  mention: Mention
): Promise<MentionPlan> {
  const names = namesOf(mention)
  const primary = names[0] ?? mention.name.trim()
  const candidates = new Map<string, Candidate>()
  const resolver = resolverFor(reg)
  if (resolver) {
    const scope = {
      db: asAppDatabase(ctx.db),
      access: fullAccessScope(ctx.tenantId),
      limit: CANDIDATE_LIMIT,
    }
    for (const name of names) {
      for (const c of await resolver(name, scope)) {
        merge(candidates, {
          kind: 'domain',
          id: c.id,
          label: c.label,
          score: c.score,
          exact: normaliseName(c.label) === normaliseName(name),
        })
      }
    }
  }
  for (const c of await stagingCandidates(ctx, reg.type, names)) merge(candidates, c)
  let choice = chooseCandidate([...candidates.values()])
  // The name embedding is computed only when the names alone do not link: it can add a review
  // candidate the spelling missed, and it is stored on the new staging entity for later mentions.
  let embedding: { vector: number[]; model: string } | null = null
  if (!('link' in choice) && ctx.embedName) {
    embedding = await ctx.embedName(primary).catch(() => null)
    if (embedding) {
      for (const c of await embeddingCandidates(ctx, reg.type, embedding)) merge(candidates, c)
      choice = chooseCandidate([...candidates.values()])
    }
  }
  if ('link' in choice) {
    const { link } = choice
    if (link.kind === 'staging') await addAliases(ctx, link.id, names)
    return {
      link: {
        kind: link.kind,
        id: link.id,
        name: link.label,
        created: false,
        possibleMatch: false,
      },
    }
  }
  const nearby = new Map(candidates)
  for (const c of await nearbyStaging(ctx, reg.type, names)) merge(nearby, c)
  if (embedding) {
    for (const c of await embeddingCandidates(ctx, reg.type, embedding, EMBED_NEARBY_COSINE)) {
      merge(nearby, c)
    }
  }
  const strip = ({ exact: _exact, ...c }: Candidate): MentionCandidate => ({
    ...c,
    score: round(c.score),
  })
  return {
    create: {
      type: reg.type,
      names: names.length > 0 ? names : [primary],
      embedding,
      review: 'review' in choice ? choice.review.map(strip) : null,
      nearby: [...nearby.values()]
        .filter(c => c.score >= NEARBY_SCORE)
        .sort((a, b) => b.score - a.score)
        .slice(0, NEARBY_LIMIT)
        .map(strip),
    },
  }
}

/**
 * Write a planned staging entity. `review: false` drops its possible-match item (a judge said,
 * confidently, that it is none of them).
 */
export async function commitPlanned(
  ctx: ResolveContext,
  plan: PlannedEntity,
  options: { review: boolean } = { review: true }
): Promise<ResolvedEntity> {
  const review = options.review ? plan.review : null
  const [row] = await ctx.db
    .insert(knowledgeEntities)
    .values({
      tenantId: ctx.tenantId,
      type: plan.type,
      name: plan.names[0] as string,
      aliases: ctx.documentVisibility === 'tenant' ? plan.names.slice(1) : [],
      embedding: plan.embedding?.vector ?? null,
      embeddingModel: plan.embedding?.model ?? null,
      possibleMatches: review,
      reviewerUserId: review ? ctx.reviewerUserId : null,
    })
    .returning({ id: knowledgeEntities.id, name: knowledgeEntities.name })
  if (!row) throw new Error('knowledge_entities: insert returned no row')
  return {
    kind: 'staging',
    id: row.id,
    name: row.name,
    created: true,
    possibleMatch: review !== null,
  }
}

/** Link a mention to a candidate a judge chose: a staging one gains the mention's names. */
export async function linkPlanned(
  ctx: ResolveContext,
  plan: PlannedEntity,
  candidate: MentionCandidate
): Promise<ResolvedEntity> {
  if (candidate.kind === 'staging') await addAliases(ctx, candidate.id, plan.names)
  return {
    kind: candidate.kind,
    id: candidate.id,
    name: candidate.label,
    created: false,
    possibleMatch: false,
  }
}

/**
 * Resolve one mention of a registered type to an entity, creating a staging entity when nothing
 * links (`planMention` then `commitPlanned`). `cache` (per extraction run) answers a repeated
 * mention without another lookup.
 */
export async function resolveMention(
  ctx: ResolveContext,
  reg: EntityTypeRegistration,
  mention: Mention,
  cache?: Map<string, ResolvedEntity>
): Promise<ResolvedEntity> {
  const names = namesOf(mention)
  const primary = names[0] ?? mention.name.trim()
  const cached = cache?.get(`${reg.type}:${normaliseName(primary)}`)
  if (cached) return cached
  const plan = await planMention(ctx, reg, mention)
  const resolved = 'link' in plan ? plan.link : await commitPlanned(ctx, plan.create)
  if (cache) for (const n of names) cache.set(`${reg.type}:${normaliseName(n)}`, resolved)
  return resolved
}

const round = (n: number) => Math.round(n * 1000) / 1000

// ── Finding entities for a READER (lookup_facts, search_knowledge) ───────────────────────────

/** At or above it a staging entity's name (or alias) answers a lookup by name. */
export const LOOKUP_MIN_SCORE = 0.5
/** At or above it a staging entity's name (or alias) counts as MENTIONED in a free-text query. */
export const MENTION_MIN_SCORE = 0.7

export interface FoundEntity {
  kind: EntityKind
  type: string
  id: string
  name: string
  score: number
}

function addFound(into: Map<string, FoundEntity>, found: FoundEntity) {
  const key = `${found.kind}:${found.type}:${found.id}`
  const existing = into.get(key)
  if (!existing || found.score > existing.score) into.set(key, found)
}

/**
 * Entities a reader names ("Brightside", "the Old Mill") — for `lookup_facts`. Staging entities
 * by trigram over name and aliases, scored as the better of `similarity` and
 * `word_similarity(query, name)` (so a short name matches the longer one it is part of); a
 * PROMOTED one answers as the domain row it became; merged ones are skipped (their facts moved).
 * Then each registered domain type's resolver. Best first, `limit` at most, every query in the
 * reader's tenant. A staging entity counts only when the reader may see it (`entityVisibleSql`):
 * its name and aliases came from documents, so one known only from documents the reader cannot
 * open answers exactly like a name nobody knows. Which of their facts the reader may see is the
 * caller's predicate.
 */
export async function findEntitiesByName(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  name: string,
  options: {
    types?: readonly string[]
    registrations?: readonly EntityTypeRegistration[]
    limit: number
  }
): Promise<FoundEntity[]> {
  const { tenantId } = scope
  const query = name.trim()
  if (!query || options.limit <= 0) return []
  const found = new Map<string, FoundEntity>()
  const score = sql<number>`greatest(similarity(${knowledgeEntities.name}, ${query}), word_similarity(${query}, ${knowledgeEntities.name}), coalesce((select max(greatest(similarity(a, ${query}), word_similarity(${query}, a))) from unnest(${knowledgeEntities.aliases}) as a), 0))`
  // Ranked first, then asked whether the reader may see each until there are enough: that check costs
  // far more than the score, and a common word is near thousands of names. The inner limit is what
  // keeps Postgres from checking them all first; the subquery keeps the table's name, which
  // `entityVisibleSql` reads.
  const ranked = db
    .select({
      id: knowledgeEntities.id,
      type: knowledgeEntities.type,
      name: knowledgeEntities.name,
      mergedInto: knowledgeEntities.mergedInto,
      promotedType: knowledgeEntities.promotedType,
      promotedId: knowledgeEntities.promotedId,
      score: sql<number>`(${score})::float8`.as('score'),
    })
    .from(knowledgeEntities)
    .where(
      and(
        eq(knowledgeEntities.tenantId, tenantId),
        isNull(knowledgeEntities.mergedInto),
        options.types?.length ? inArray(knowledgeEntities.type, [...options.types]) : undefined,
        sql`${score} >= ${LOOKUP_MIN_SCORE}`
      )
    )
    .orderBy(sql`score desc`, asc(knowledgeEntities.id))
    .limit(1_000_000)
    .as('knowledge_entities')
  const rows = await db
    .select()
    .from(ranked)
    .where(entityVisibleSql(scope))
    .orderBy(desc(ranked.score), asc(ranked.id))
    .limit(options.limit * 2)
  for (const r of rows) {
    const promoted = r.promotedType && r.promotedId
    addFound(found, {
      kind: promoted ? 'domain' : 'staging',
      type: promoted ? (r.promotedType as string) : r.type,
      id: promoted ? (r.promotedId as string) : r.id,
      name: r.name,
      score: Math.min(1, Number(r.score)),
    })
  }
  for (const reg of options.registrations ?? []) {
    if (options.types?.length && !options.types.includes(reg.type)) continue
    const resolver = resolverFor(reg)
    if (!resolver) continue
    const candidates = await resolver(query, {
      db: asAppDatabase(db),
      access: fullAccessScope(tenantId),
      limit: options.limit,
    })
    for (const c of candidates) {
      if (c.score < REVIEW_THRESHOLD) continue
      addFound(found, { kind: 'domain', type: reg.type, id: c.id, name: c.label, score: c.score })
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, options.limit)
}

/**
 * Entities a free-text query MENTIONS — for `search_knowledge`'s facts block.
 *
 * - **Staging**: a name or alias that appears in the query (`word_similarity(name, query)` — the
 *   share of the NAME found in some stretch of the query — at or above `MENTION_MIN_SCORE`, which
 *   a whole name passes and a passing word of a long one does not). Promoted ones answer as their
 *   domain row. Only entities the reader may see (`entityVisibleSql`).
 * - **Domain rows** of each registered type (`registrations`), through its mention finder
 *   (`mentionFinderFor`: the registration's `mentions`, else the same test over its label and
 *   alias columns, over rows some fact is about) — so a row that never had a staging entity is
 *   found by being named. The finder runs as the tenant (`fullAccessScope`), like a resolver: a
 *   row is not a document, and its facts are still read through their documents' visibility.
 *
 * Best first, at most `limit` of each source; the caller caps the merged list.
 */
export async function entitiesMentionedIn(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  query: string,
  limit: number,
  registrations: readonly EntityTypeRegistration[] = []
): Promise<FoundEntity[]> {
  const { tenantId } = scope
  const text = query.trim()
  if (!text || limit <= 0) return []
  const score = sql<number>`greatest(word_similarity(${knowledgeEntities.name}, ${text}), coalesce((select max(word_similarity(a, ${text})) from unnest(${knowledgeEntities.aliases}) as a where length(a) >= 3), 0))`
  const rows = await db
    .select({
      id: knowledgeEntities.id,
      type: knowledgeEntities.type,
      name: knowledgeEntities.name,
      promotedType: knowledgeEntities.promotedType,
      promotedId: knowledgeEntities.promotedId,
      score: sql<number>`(${score})::float8`,
    })
    .from(knowledgeEntities)
    .where(
      and(
        eq(knowledgeEntities.tenantId, tenantId),
        isNull(knowledgeEntities.mergedInto),
        sql`length(${knowledgeEntities.name}) >= 3`,
        sql`${score} >= ${MENTION_MIN_SCORE}`,
        entityVisibleSql(scope)
      )
    )
    .orderBy(sql`${score} desc`)
    .limit(limit)
  const found = new Map<string, FoundEntity>()
  for (const r of rows) {
    const promoted = r.promotedType && r.promotedId
    addFound(found, {
      kind: promoted ? 'domain' : 'staging',
      type: promoted ? (r.promotedType as string) : r.type,
      id: promoted ? (r.promotedId as string) : r.id,
      name: r.name,
      score: Math.min(1, Number(r.score)),
    })
  }
  for (const reg of registrations) {
    const finder = mentionFinderFor(reg)
    if (!finder) continue
    const candidates = await finder(text, {
      db: asAppDatabase(db),
      access: fullAccessScope(tenantId),
      limit,
    })
    for (const c of candidates) {
      addFound(found, { kind: 'domain', type: reg.type, id: c.id, name: c.label, score: c.score })
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score)
}
