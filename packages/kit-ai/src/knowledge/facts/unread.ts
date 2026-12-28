/**
 * Which stored documents facts have not been read from, and asking for them to be read.
 *
 * `documents.facts_read_hash` is the content hash of the last complete reading and `facts_read_with`
 * what did it (`readingWith`: the model and the registered fact types), so a document whose text
 * changed, or that another model or older types read, is unread again by itself. Null there was
 * never recorded, and counts as read. `facts_queued_at` is the claim a request to read takes in one
 * statement: a second click finds nothing left to claim, so no document is paid for twice. A claim
 * nothing came of (a lost message) can be taken again after `CLAIM_STALE_HOURS`.
 *
 * Reading one AGAIN is the same path: the claim also marks it as read by nothing known (`AGAIN`),
 * which makes it unread and leaves `facts_read_hash` to say the text is the one read before.
 */
import {
  type EntityTypeDeclaration,
  entityFactsJsonSchema,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { and, count, eq, gt, isNotNull, ne, type SQL, sql } from 'drizzle-orm'
import { documents, knowledgeFacts } from '../../schema'
import type { AiKnowledgeDatabase } from '../internal/database'

/** Longer than a day: a document the daily limit put off is claimed again when it is put off. */
const CLAIM_STALE_HOURS = 48

const readable = (tenantId: string) =>
  and(
    eq(documents.tenantId, tenantId),
    eq(documents.status, 'indexed'),
    isNotNull(documents.content)
  )
/** No reading is ever recorded as either. */
const AGAIN = ''
/** Read, but the document has been given another date since: `outdated` until it is read again. */
const REDATED = 'redated'

/** What a reading is made with; the same document gives other facts under another. */
export async function readingWith(
  chat: { provider: string; model: string },
  types: readonly EntityTypeDeclaration[]
): Promise<string> {
  const declared = types
    .map(t => JSON.stringify([t.type, entityFactsJsonSchema(t), t.refs ?? {}]))
    .sort()
  return `${chat.provider}/${chat.model} ${(await hashToken(declared.join('\n'))).slice(0, 16)}`
}

/**
 * Not read, given what would read it now; null (no chat model answers) compares the text alone. One
 * asked for again is unread whatever would read it. A row written before hashes has none, and is
 * read under `''`.
 */
const unread = (using: string | null) =>
  sql`(${documents.factsReadHash} is distinct from coalesce(${documents.contentHash}, '') or ${documents.factsReadWith} = ${AGAIN}${
    using === null
      ? sql``
      : sql` or (${documents.factsReadWith} is not null and ${documents.factsReadWith} <> ${using})`
  })`

/** Asked to be read again, and not read since. With no claim, that reading ended without an answer. */
export const askedAgain = (doc: { factsReadWith: string | null }) => doc.factsReadWith === AGAIN

/** The same rule over a row already read. */
export const isRead = (
  doc: { contentHash: string | null; factsReadHash: string | null; factsReadWith: string | null },
  using: string | null
): boolean =>
  doc.factsReadHash === (doc.contentHash ?? '') &&
  !askedAgain(doc) &&
  (using === null || doc.factsReadWith === null || doc.factsReadWith === using)
const claimed = sql`coalesce(${documents.factsQueuedAt} > now() - make_interval(hours => ${CLAIM_STALE_HOURS}), false)`

/** A note about reading a document is no change to it: `updated_at` stays. */
const keepUpdatedAt = { updatedAt: sql`${documents.updatedAt}` }

export interface FactsReading {
  /** Documents with text facts can be read from. */
  total: number
  /** Not read, and nobody has asked for them. */
  unread: number
  /** Asked for, and waiting. */
  waiting: number
  /** The model calls reading takes, about: the unread documents', and every one's not waiting. */
  calls: { unread: ReadingSize; all: ReadingSize }
}

interface ReadingSize {
  calls: number
  chunks: number
}

/** Chunks one call reads, about: a section is 12,000 characters, a chunk 700 new tokens. */
const CHUNKS_PER_CALL = 4

export async function countFactsReading(
  db: AiKnowledgeDatabase,
  tenantId: string,
  using: string | null
): Promise<FactsReading> {
  const free = sql`not ${claimed}`
  const wanted = sql`${unread(using)} and ${free}`
  const only = (value: SQL, condition: SQL) =>
    sql<number>`coalesce(${value} filter (where ${condition}), 0)`.mapWith(Number)
  const chunks = sql`sum(${documents.chunkCount})`
  const calls = sql`sum(greatest(1, ceil(${documents.chunkCount} / ${CHUNKS_PER_CALL}::numeric)))`
  const [row] = await db
    .select({
      total: count(),
      unread: only(sql`count(*)`, wanted),
      waiting: only(sql`count(*)`, claimed),
      unreadCalls: only(calls, wanted),
      unreadChunks: only(chunks, wanted),
      allCalls: only(calls, free),
      allChunks: only(chunks, free),
    })
    .from(documents)
    .where(readable(tenantId))
  return {
    total: row?.total ?? 0,
    unread: row?.unread ?? 0,
    waiting: row?.waiting ?? 0,
    calls: {
      unread: { calls: row?.unreadCalls ?? 0, chunks: row?.unreadChunks ?? 0 },
      all: { calls: row?.allCalls ?? 0, chunks: row?.allChunks ?? 0 },
    },
  }
}

/**
 * Claim documents nobody has asked for, and answer how many: the unread ones, or with `again` read
 * ones too, or only `documentId`.
 */
export async function claimDocuments(
  db: AiKnowledgeDatabase,
  tenantId: string,
  using: string | null,
  options: { again?: boolean; documentId?: string } = {}
): Promise<number> {
  const rows = await db
    .update(documents)
    .set({
      factsQueuedAt: sql`now()`,
      ...(options.again && { factsReadWith: AGAIN }),
      ...keepUpdatedAt,
    })
    .where(
      and(
        readable(tenantId),
        sql`not ${claimed}`,
        options.again ? undefined : unread(using),
        options.documentId ? eq(documents.id, options.documentId) : undefined
      )
    )
    .returning({ id: documents.id })
  return rows.length
}

/** Whether somebody asked for this document to be read, and it has not been yet. */
export const waitingSql = sql<boolean>`${claimed}`

/** This organisation's documents whose reading stands so: waiting, or neither read nor waiting. */
export const readingStands = (
  tenantId: string,
  state: { waiting: true } | { unreadFor: string | null }
): SQL | undefined =>
  and(
    readable(tenantId),
    'waiting' in state ? claimed : and(sql`not ${claimed}`, unread(state.unreadFor))
  )

/** The next claimed documents after `after`, in id order. */
export function claimedDocuments(
  db: AiKnowledgeDatabase,
  tenantId: string,
  after: string | undefined,
  limit: number
) {
  return db
    .select({ id: documents.id, contentHash: documents.contentHash })
    .from(documents)
    .where(and(readable(tenantId), claimed, after ? gt(documents.id, after) : undefined))
    .orderBy(documents.id)
    .limit(limit)
}

/** Let go of a claim: one document's, or every one the organisation holds. */
export async function releaseClaims(
  db: AiKnowledgeDatabase,
  tenantId: string,
  documentId?: string
): Promise<void> {
  await db
    .update(documents)
    .set({ factsQueuedAt: null, ...keepUpdatedAt })
    .where(
      and(
        eq(documents.tenantId, tenantId),
        isNotNull(documents.factsQueuedAt),
        documentId ? eq(documents.id, documentId) : undefined
      )
    )
}

/** The row still has the date a caller read, to the millisecond a `Date` holds. */
const writtenThen = (at: Date) =>
  sql`date_trunc('milliseconds', ${documents.writtenAt}) = ${at.toISOString()}::timestamptz`

/**
 * Give a stored document another date. Its facts move with it, since they were learned then; one
 * already read becomes unread, because what its text says of "next month" was worked out from the
 * old date.
 */
export async function redateDocument(
  db: AiKnowledgeDatabase,
  tenantId: string,
  documentId: string,
  writtenAt: Date
): Promise<void> {
  await db.transaction(async tx => {
    const moved = await tx
      .update(documents)
      .set({
        writtenAt,
        factsReadWith: sql`case when ${documents.factsReadHash} is null or ${documents.factsReadWith} = ${AGAIN} then ${documents.factsReadWith} else ${REDATED} end`,
      })
      .where(
        and(
          eq(documents.tenantId, tenantId),
          eq(documents.id, documentId),
          sql`not ${writtenThen(writtenAt)}`
        )
      )
      .returning({ id: documents.id })
    if (moved.length === 0) return
    await tx
      .update(knowledgeFacts)
      .set({ observedAt: writtenAt })
      .where(
        and(
          eq(knowledgeFacts.tenantId, tenantId),
          eq(knowledgeFacts.documentId, documentId),
          ne(knowledgeFacts.sourceKind, 'person')
        )
      )
  })
}

/** The outcome of one reading of the text whose hash is `contentHash`. */
export async function markFactsReading(
  db: AiKnowledgeDatabase,
  /** `writtenAt`: the date it was read under. */
  doc: { tenantId: string; id: string; contentHash: string | null; writtenAt: Date },
  outcome: { readWith: string } | 'put_off'
): Promise<void> {
  await db
    .update(documents)
    .set({
      ...(outcome === 'put_off'
        ? { factsQueuedAt: sql`now()` }
        : {
            factsReadHash: doc.contentHash ?? '',
            factsReadWith: sql`case when ${writtenThen(doc.writtenAt)} then ${outcome.readWith} else ${REDATED} end`,
            factsQueuedAt: null,
          }),
      ...keepUpdatedAt,
    })
    .where(
      and(
        eq(documents.tenantId, doc.tenantId),
        eq(documents.id, doc.id),
        // Only a document somebody asked for keeps a claim when it is put off.
        outcome === 'put_off' ? isNotNull(documents.factsQueuedAt) : undefined
      )
    )
}
