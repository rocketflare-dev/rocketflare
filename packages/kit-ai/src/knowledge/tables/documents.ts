/**
 * `documents` — a piece of text a tenant indexed for retrieval. `content` holds the text
 * that was chunked (pasted text, or the converted text of an upload — never returned by the API)
 * so the `document.index` job — and any future re-index after a model change — re-reads it from
 * the row, not from a queue message. An uploaded file keeps its original in R2 through `fileId`
 * (a `files` row, scope `documents`); `contentType` is the ORIGINAL media type and `content` is
 * null until the `document.convert` job has run. `status` moves `pending → indexed` (with
 * `chunkCount` and the `embeddingModel` that produced the vectors) or `→ failed` with a redacted
 * `error`. Chunks cascade from here; the file row is deleted by the document route.
 */
import type { DocumentStatus } from '@rocketflare/kit-contracts/ai/embeddings'
import {
  platformTenantRef,
  RESOURCE_VISIBILITY_VALUES,
  timestamps,
} from '@rocketflare/kit-core/db/internal/columns'
import { platformReadable, tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { files } from '@rocketflare/kit-core/files/internal/tables/files'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { relations, sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const DOCUMENT_STATUS_VALUES = [
  'pending',
  'indexed',
  'failed',
] as const satisfies readonly DocumentStatus[]

/**
 * How a document came in, for the trust of the facts read from it: `upload` = a person put
 * it in (an upload, pasted text, an agent's output — `source` `agent:<key>` tells those apart);
 * `integration` = a plugin synced it through `ingestDocument`, which is weaker evidence.
 */
export const DOCUMENT_ORIGIN_VALUES = ['upload', 'integration'] as const
export type DocumentOrigin = (typeof DOCUMENT_ORIGIN_VALUES)[number]

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /**
     * The owning organisation — or NULL for a PLATFORM document: content about the app itself
     * (a plugin's user guide), readable by every tenant (`platformReadable`), written only by
     * `ingestPlatformDocument` on the owner connection, always embedded, never listed among a
     * tenant's documents. A platform row must carry `source` + `externalId` (the CHECK below).
     */
    tenantId: platformTenantRef(tenants),
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    /** Origin marker: `upload`, `agent:summarize-text`, a URL … */
    source: text('source'),
    /**
     * The id this document has IN its source — a message id, a drive item id — so a sync that
     * sees the same item again updates this row instead of adding a second one. Null for anything a
     * person uploaded or pasted. Unique per `(tenant, source)`, which is why a plugin's `source` is
     * namespaced (`m365:mail`): two sources may reuse one another's ids freely.
     */
    externalId: text('external_id'),
    contentType: text('content_type').notNull().default('text/plain'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    /** The text `indexDocument` chunks — API-invisible; null for an upload not yet converted. */
    content: text('content'),
    /** The uploaded original (`files` row, scope `documents`); null for pasted text. */
    fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
    chunkCount: integer('chunk_count').notNull().default(0),
    /**
     * sha-256 (hex) of the normalised text (`contentHash` in `knowledge/documents/ingest.ts`: CRLF
     * → LF, trimmed). An upsert whose hash matches skips chunking and embedding; a plain ingest
     * whose hash matches a document of the same tenant and source returns that one. Null until the
     * text is known (an upload not yet converted) and on rows written before 0.37.0.
     */
    contentHash: text('content_hash'),
    /** Which embeddings model produced this document's vectors (warn before mixing). */
    embeddingModel: text('embedding_model'),
    /**
     * The `content_hash` facts were last read from (`knowledge/facts/unread.ts`); `''` for a row
     * that has none. Another value, or null, = not read.
     */
    factsReadHash: text('facts_read_hash'),
    /**
     * The model and fact types that read it (`readingWith`); other ones now = not read. Null = read
     * before this was kept; `''` = somebody asked for it to be read again.
     */
    factsReadWith: text('facts_read_with'),
    /** When somebody asked for this stored document to be read, until it is; a claim. */
    factsQueuedAt: timestamp('facts_queued_at', { withTimezone: true }),
    status: text('status', { enum: DOCUMENT_STATUS_VALUES }).notNull().default('pending'),
    /**
     * Who may READ this document. Defaults to `tenant`, so every existing row and every
     * ingest that says nothing keeps the pre-Groups behaviour. `groups` narrows it to
     * `document_groups` — an EMPTY grant list is legal and means owner-and-admins only.
     */
    visibility: text('visibility', { enum: RESOURCE_VISIBILITY_VALUES })
      .notNull()
      .default('tenant'),
    /**
     * The unit whose collection this document belongs to: `core` (the organisation's knowledge
     * base, every document an upload writes) or a domain's or plugin's id, set only by that unit's
     * own ingest (`ingestDocument({ domain })`). A non-core document is readable only by someone
     * who may OPEN the unit (`AccessScope.domains`: its access mode, grants and kill switch), on
     * top of `visibility` — `visibleDocuments` in
     * `@rocketflare/kit-core/permissions/internal/access`.
     */
    domain: text('domain').notNull().default('core'),
    error: text('error'),
    /** `integration` when a plugin ingested it (`ingestDocument`); `upload` otherwise. */
    origin: text('origin', { enum: DOCUMENT_ORIGIN_VALUES }).notNull().default('upload'),
    /**
     * Who is asked about the doubtful facts read from it: for an integration, the person who
     * connected it (the plugin names them); null = the owner, else the tenant's admins.
     */
    reviewerUserId: uuid('reviewer_user_id').references(() => users.id, { onDelete: 'set null' }),
    /**
     * When it was written: given by whoever added it, or its source; else when its text was last
     * replaced. The facts read from it are dated by it (`observed_at`), and phrases such as "next
     * month" resolve against it.
     */
    writtenAt: timestamp('written_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  table => [
    index('documents_tenant_created_idx').on(table.tenantId, table.createdAt.desc()),
    index('documents_tenant_owner_idx').on(table.tenantId, table.ownerUserId),
    index('documents_tenant_source_hash_idx').on(table.tenantId, table.source, table.contentHash),
    uniqueIndex('documents_tenant_source_external_uq')
      .on(table.tenantId, table.source, table.externalId)
      .where(sql`${table.externalId} is not null`),
    // A platform document is identified by `(source, externalId)` alone — the index above treats
    // NULL tenants as distinct, so it cannot dedupe them.
    uniqueIndex('documents_platform_source_external_uq')
      .on(table.source, table.externalId)
      .where(sql`${table.tenantId} is null`),
    check(
      'documents_platform_needs_source',
      sql`${table.tenantId} is not null or (${table.source} is not null and ${table.externalId} is not null)`
    ),
    tenantIsolation('documents'),
    platformReadable('documents'),
  ]
)

export const documentsRelations = relations(documents, ({ one }) => ({
  tenant: one(tenants, { fields: [documents.tenantId], references: [tenants.id] }),
  owner: one(users, { fields: [documents.ownerUserId], references: [users.id] }),
  file: one(files, { fields: [documents.fileId], references: [files.id] }),
}))

export type DocumentRow = typeof documents.$inferSelect
export type NewDocumentRow = typeof documents.$inferInsert
