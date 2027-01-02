/**
 * Putting text into the knowledge base from a plugin — how a connector makes a
 * synced message, event or file something chat and agents can retrieve.
 *
 * These are the core ingest paths (`@rocketflare/kit-ai/knowledge/documents/ingest`) behind a
 * plugin-shaped signature: a `PluginContext` rather than `(db, cfg, env, …, deps)`, so they work
 * the same from a route, a job, a cron task or a public webhook. Three things they add over a plain
 * insert:
 *
 * - **`externalId` makes ingest idempotent.** The same `(tenantId, source, externalId)` again
 *   UPDATES the row — text, title, owner, visibility and grants — and re-indexes it, so a sync can
 *   replay a page of results without duplicating anything. Namespace `source` with the plugin id
 *   (`m365:mail`), because uniqueness is per source. When the text's hash is unchanged (and it is
 *   indexed by today's model) only the metadata and grants move: `mode: 'unchanged'`, no
 *   re-chunking and no embeddings call. Without an `externalId`, the same text again as a
 *   tenant-wide document of the same source answers the existing one (`deduplicated: true`).
 * - **Group ids are checked against the tenant** before anything is written: a sync that maps an
 *   upstream group to the wrong organisation's group fails here rather than sharing a document
 *   across tenants.
 * - **Visibility is the caller's decision, and the default is the whole organisation.** Something
 *   synced from ONE person's mailbox must say so: the owner's `userId` + `visibility: 'groups'` +
 *   `groupIds: []` is owner-and-admins-only. Note the "and admins" — an org admin can read
 *   what was synced from anybody's mailbox, and a connector should tell its installer that.
 *
 * **Platform documents** (`ingestPlatformDocument`, `prunePlatformDocuments`) are the other kind:
 * tenant-less content about the APP (a user guide), readable by every organisation, written only
 * from a job or a cron task on the owner connection and always embedded by the platform embedder.
 * They are found only by a search that names their source (`searchKnowledge`'s `platformSources`,
 * or `ServerPlugin.knowledgeSources` for the kit's `search_knowledge` tool) and never appear in a
 * tenant's document list, viewer or `get_document`.
 *
 * The knowledge base itself is the kit's (its `kit:knowledge` unit); the `feature-knowledge`
 * surface is its pages and routes. A plugin that ingests declares
 * `requires.surfaces: ["feature-knowledge"]`, so it is not installed into an app that has no way to
 * show what it ingests. In an app that removed the feature anyway, every write here answers 503
 * `knowledge_not_installed` before touching a table that is not there.
 */

import {
  ConversionNotConfiguredError,
  deleteExternalDocument,
  type IngestResult,
  ingestFile,
  ingestText,
} from '@rocketflare/kit-ai/knowledge/documents/ingest'
import {
  ingestPlatformText,
  type PlatformDocumentResult,
  PlatformEmbeddingsError,
  prunePlatformText,
} from '@rocketflare/kit-ai/knowledge/documents/internal/platform-documents'
import type { KnowledgeFilter } from '@rocketflare/kit-ai/knowledge/internal/retrieval'
import type { AgentToolContext as CoreAgentToolContext } from '@rocketflare/kit-ai/knowledge/tools'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import {
  KNOWLEDGE_TOOLS,
  resolveDocumentUploadType,
  SEARCH_MAX_LIMIT,
} from '@rocketflare/kit-contracts/ai/embeddings'
import type { ResourceVisibility } from '@rocketflare/kit-contracts/org/groups'
import {
  ApiError,
  BadRequestError,
  ServiceUnavailableError,
} from '@rocketflare/kit-core/http/errors'
import { groups } from '@rocketflare/kit-core/org/internal/tables/groups'
import { isGovernedUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, eq, inArray } from 'drizzle-orm'
import type { AccessScope } from './access'
import type { AgentToolContext } from './ai'
import type { CronCtx, JobCtx } from './jobs'
import type { PluginContext, PluginPlatform, PluginUnits } from './types'

// A plugin's knowledge-facts entity types (`ServerPlugin.knowledgeEntityTypes`) and the resolver
// one may start from: here so a sealed plugin names them through the SDK, never kit-ai.
export {
  DEFAULT_RESOLVE_MIN_SCORE,
  defaultEntityResolver,
} from '@rocketflare/kit-ai/knowledge/facts/internal/resolve'
export type {
  EntityResolver,
  EntityResolveScope,
  EntityTypeRegistration,
} from '@rocketflare/kit-ai/knowledge/facts/types'

interface IngestCommon {
  /** The organisation the document belongs to. */
  tenantId: string
  /** `<plugin id>:<kind>` — `m365:mail`. Required: it is what an `externalId` is unique within. */
  source: string
  /** The item's id upstream. Omit only for a one-off document nothing will ever update. */
  externalId?: string
  /** The document's title, shown in search results and citations. */
  title?: string
  /** Defaults to `tenant`. See the module comment before syncing anybody's private data. */
  visibility?: ResourceVisibility
  /** Only with `visibility: 'groups'`; each must be a group of `tenantId`. */
  groupIds?: readonly string[]
  /**
   * Put the document in this UNIT's collection rather than the organisation's: readable only by
   * someone who may open the unit — its access mode, its grants, the kill switch (docs/CONCEPTS.md
   * §1, "A unit's knowledge collection"), on top of `visibility`. Must be the id `source` is
   * namespaced with (`example-hr` for `example-hr:policies`) and an installed unit, else 400
   * `invalid_domain`. Absent = the organisation's knowledge base (`core`).
   */
  domain?: string
  /**
   * The person who connected the integration: they are asked about the doubtful knowledge facts
   * read from what it syncs. Omit and the document's owner (`userId`) is asked, else the
   * tenant's admins. Facts from a plugin's sync always carry `integration` trust.
   */
  reviewerUserId?: string | null
  /**
   * When the item was written upstream: an email's sent date, a file's last change. Its facts are
   * dated by it, so pass it, or a year-old email counts as today's. Absent: when this text arrived.
   */
  writtenAt?: Date
}

export interface PluginIngestTextInput extends IngestCommon {
  /** The app user this belongs to (matched from the upstream owner), or null for the organisation. */
  userId: string | null
  /** The document's title, shown in search results and citations. */
  title: string
  /** The plain text to chunk, embed and index. */
  text: string
  /** The type the text came from (`text/markdown`, say), recorded on the document. */
  contentType?: string
}

export interface PluginIngestFileInput extends IngestCommon {
  /** Required for a file: a stored original always has an owner (it cascades from the user). */
  userId: string
  file: Blob
  /** Drives the media type (with `file.type`), the default title and the storage key. */
  filename: string
}

/** What an ingest answers. `queued` means a `document.index` / `document.convert` job finishes it. */
export interface PluginIngestResult {
  documentId: string
  mode: IngestResult['mode']
  status: IngestResult['document']['status']
  /**
   * An ingest without `externalId` found the same text already indexed as a tenant-wide
   * document of the same source, and `documentId` is THAT document (nothing was written).
   * An `externalId` upsert whose text is unchanged answers `mode: 'unchanged'` instead.
   */
  deduplicated: boolean
}

function toResult({ document, mode, deduplicated }: IngestResult): PluginIngestResult {
  return { documentId: document.id, mode, status: document.status, deduplicated }
}

/** The knowledge unit is in the app's list, or the write is refused: its tables are not there. */
function requireKnowledge(units: PluginUnits): void {
  if (!units.some(unit => unit.id === KIT_UNIT_IDS.knowledge)) {
    throw new ServiceUnavailableError(
      'This app has no knowledge base (the kit:knowledge unit is not registered)',
      'knowledge_not_installed'
    )
  }
}

/**
 * A unit collection is the unit's own: the source's namespace, and a governed unit of the
 * context's list (a plugin or an app domain — never the kit's own).
 */
function checkDomain(units: PluginUnits, input: IngestCommon): void {
  if (input.domain === undefined) return
  const namespace = PLUGIN_SOURCE.exec(input.source)?.[1]
  const installed = units.some(unit => isGovernedUnit(unit) && unit.id === input.domain)
  if (namespace !== input.domain || !installed) {
    throw new BadRequestError(
      `domain "${input.domain}" must be an installed unit and the namespace of source "${input.source}"`,
      'invalid_domain'
    )
  }
}

/**
 * What an ingest reads of its context: a `PluginContext` has it, and so does an agent run (which
 * reaches this through `ctx.ingestDocument`, bound to its own organisation).
 */
type IngestContext = Pick<PluginContext, 'db' | 'config' | 'units' | 'contracts' | 'actor'> & {
  platform: Pick<PluginPlatform, 'ai' | 'storage' | 'jobs'>
} & Partial<Omit<PluginContext, 'db' | 'config' | 'units' | 'contracts' | 'actor' | 'platform'>> // a whole PluginContext literal still fits

async function checkGroups(ctx: Pick<PluginContext, 'db'>, input: IngestCommon): Promise<void> {
  const ids = [...new Set(input.groupIds ?? [])]
  if (ids.length === 0) return
  if (input.visibility !== 'groups') {
    throw new BadRequestError(
      'groupIds is only meaningful with visibility "groups"',
      'invalid_visibility'
    )
  }
  const found = await ctx.db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.tenantId, input.tenantId), inArray(groups.id, ids)))
  if (found.length !== ids.length) {
    throw new BadRequestError('A group id does not belong to this organisation', 'group_not_found')
  }
}

/**
 * Index text. Small texts are indexed before this returns; larger ones return `queued`. No
 * embeddings provider → 503 `ai_not_configured`, checked before anything is written.
 */
export async function ingestDocument(
  ctx: IngestContext,
  input: PluginIngestTextInput
): Promise<PluginIngestResult> {
  requireKnowledge(ctx.units)
  checkDomain(ctx.units, input)
  await checkGroups(ctx, input)
  const result = await ingestText(
    ctx.db,
    ctx.config,
    ctx.platform,
    {
      tenantId: input.tenantId,
      userId: input.userId,
      title: input.title,
      text: input.text,
      source: input.source,
      externalId: input.externalId,
      contentType: input.contentType,
      visibility: input.visibility,
      groupIds: input.groupIds,
      ...(input.domain !== undefined && { domain: input.domain }),
      origin: 'integration',
      reviewerUserId: input.reviewerUserId ?? null,
      writtenAt: input.writtenAt,
    },
    {
      units: ctx.units,
      contracts: ctx.contracts,
      jobs: ctx.platform.jobs,
      storage: ctx.platform.storage,
      logger: ctx.logger,
    }
  )
  return toResult(result)
}

/**
 * Store a file in R2 and index it — text-like types now, binary ones (PDF, Office…) through the
 * `document.convert` job. Unsupported type → 415 `unsupported_media_type`; no `FILES` binding →
 * 503 `storage_not_configured`; a binary type with no converter → 503 `conversion_not_configured`.
 */
export async function ingestDocumentFile(
  ctx: PluginContext,
  input: PluginIngestFileInput
): Promise<PluginIngestResult> {
  requireKnowledge(ctx.units)
  const type = resolveDocumentUploadType(input.filename, input.file.type)
  if (!type) {
    throw new ApiError(
      415,
      `Unsupported document type: ${input.filename}`,
      'unsupported_media_type',
      {
        contentType: input.file.type || null,
        filename: input.filename,
      }
    )
  }
  const storage = ctx.platform.storage
  if (!storage) {
    throw new ServiceUnavailableError('File storage is not configured', 'storage_not_configured')
  }
  checkDomain(ctx.units, input)
  await checkGroups(ctx, input)
  try {
    const result = await ingestFile(
      ctx.db,
      ctx.config,
      ctx.platform,
      {
        tenantId: input.tenantId,
        userId: input.userId,
        file: input.file,
        filename: input.filename,
        type,
        title: input.title,
        source: input.source,
        externalId: input.externalId,
        visibility: input.visibility,
        groupIds: input.groupIds,
        ...(input.domain !== undefined && { domain: input.domain }),
        origin: 'integration',
        reviewerUserId: input.reviewerUserId ?? null,
        writtenAt: input.writtenAt,
      },
      {
        units: ctx.units,
        contracts: ctx.contracts,
        jobs: ctx.platform.jobs,
        storage,
        logger: ctx.logger,
      }
    )
    return toResult(result)
  } catch (err) {
    if (err instanceof ConversionNotConfiguredError) {
      throw new ServiceUnavailableError(err.message, 'conversion_not_configured')
    }
    throw err
  }
}

/** The item is gone upstream: delete its document, chunks, grants and stored original. */
export async function deleteIngestedDocument(
  ctx: PluginContext,
  input: { tenantId: string; source: string; externalId: string }
): Promise<boolean> {
  requireKnowledge(ctx.units)
  return deleteExternalDocument(ctx.db, input, { storage: ctx.platform.storage })
}

// ---- Platform documents ----------------------------------------------------------------------

/**
 * A plugin source: `<plugin id>:<kind>` (`guide:page`). The id half follows the plugin id rule
 * (`^[a-z][a-z0-9-]*$`), and `kit` is the core namespace, never a plugin's.
 */
const PLUGIN_SOURCE = /^([a-z][a-z0-9-]*):\S.*$/

/** The plugin id a source is namespaced with, or a 400 `invalid_source`. */
function sourceNamespace(source: string): string {
  const id = PLUGIN_SOURCE.exec(source)?.[1]
  if (!id || id === 'kit') {
    throw new BadRequestError(
      `A plugin source is "<plugin id>:<kind>" (got "${source}")`,
      'invalid_source'
    )
  }
  return id
}

/** A WRITE names the governed unit it belongs to, from the context's list (`ctx.units`). */
function requireInstalledNamespace(units: PluginUnits, source: string): void {
  const id = sourceNamespace(source)
  if (!units.some(unit => isGovernedUnit(unit) && unit.id === id)) {
    throw new BadRequestError(
      `"${source}" is not namespaced with an installed plugin's id`,
      'invalid_source'
    )
  }
}

/** Only a job or a cron task writes platform documents: no request, webhook or mail handler. */
function requireBackground(ctx: JobCtx | CronCtx, what: string): void {
  if (ctx.kind !== 'job' && ctx.kind !== 'cron') {
    throw new Error(`${what} runs only from a JobCtx or a CronCtx`)
  }
}

export interface PlatformDocumentInput {
  /** `<plugin id>:<kind>` — the plugin's own id; refused otherwise. */
  source: string
  /** The document's stable id within `source` (a guide page's path). */
  externalId: string
  title: string
  /** Markdown or plain text. */
  text: string
}

export type { PlatformDocumentResult }
/** 503 `platform_embeddings_not_configured` — `ingestPlatformDocument` with no platform embedder. */
export { PlatformEmbeddingsError }

/**
 * Write (or re-write) a PLATFORM document — one every tenant can read, describing the app itself.
 * Only from a job or a cron task (`JobCtx | CronCtx`), on the owner connection, embedded
 * synchronously by the PLATFORM embedder (`EMBEDDINGS_API_KEY`, else the `[ai]` binding).
 *
 * - No platform embedder → throws `PlatformEmbeddingsError` (503
 *   `platform_embeddings_not_configured`) and writes nothing: a platform chunk always has a vector.
 *   An embeddings failure also throws with nothing written — the previous revision stays.
 * - Idempotent on `(source, externalId)`: the same title and text, already embedded by today's
 *   model, is `unchanged` (no embeddings call); anything else replaces the text and every chunk.
 * - `source` must be namespaced with an installed plugin's id (400 `invalid_source`).
 *
 * Everything written here is readable by EVERY organisation: never put tenant data in one.
 */
export async function ingestPlatformDocument(
  ctx: JobCtx | CronCtx,
  input: PlatformDocumentInput
): Promise<PlatformDocumentResult> {
  requireBackground(ctx, 'ingestPlatformDocument')
  requireKnowledge(ctx.units)
  requireInstalledNamespace(ctx.units, input.source)
  return ingestPlatformText(ctx.db, ctx.config, ctx.platform, input)
}

/**
 * Delete the platform documents of `source` whose `externalId` is not in `keepExternalIds` —
 * what a sync calls after ingesting the current set. Answers the number deleted; an empty keep
 * list deletes the whole source. Same context and namespace rules as `ingestPlatformDocument`.
 */
export async function prunePlatformDocuments(
  ctx: JobCtx | CronCtx,
  input: { source: string; keepExternalIds: readonly string[] }
): Promise<number> {
  requireBackground(ctx, 'prunePlatformDocuments')
  requireKnowledge(ctx.units)
  requireInstalledNamespace(ctx.units, input.source)
  return prunePlatformText(ctx.db, input)
}

// ---- Search ----------------------------------------------------------------------------------

export interface SearchKnowledgeInput {
  query: string
  /** Passages to return, 1..`SEARCH_MAX_LIMIT` (default 10). */
  limit?: number
  /** Narrow the caller's TENANT documents to these sources; `[]` = no tenant documents. */
  sources?: readonly string[]
  /** Also search these PLATFORM sources (each `<plugin id>:<kind>`). */
  platformSources?: readonly string[]
  /**
   * Narrow further, by what a document records (`KnowledgeFilter`: exact sources, source
   * prefixes, content types, the dates added). It only ever narrows what the caller's scope may
   * read: tenant and visibility still apply first.
   */
  filters?: KnowledgeFilter
  signal?: AbortSignal
}

export type { KnowledgeFilter }

export interface SearchKnowledgeHit {
  documentId: string
  source: string | null
  externalId: string | null
  title: string
  /** The whole passage. */
  text: string
  /** Passage n of its document, from 0. */
  seq: number
  charOffset: number | null
  /** The headings the passage sits under, joined with ` › `; null when none. */
  headingPath: string | null
  /** Page of the source document; null when unknown. */
  page: number | null
  /** RRF score — higher is better, not a similarity. */
  score: number
  denseRank: number | null
  lexicalRank: number | null
  /** The reranker's relevance score (0–1, its scale per model) when one ordered the hits, else null. */
  rerankScore: number | null
  /** A platform document (readable by every tenant), not one of this organisation's. */
  platform: boolean
}

export interface SearchKnowledgeResult {
  hits: SearchKnowledgeHit[]
  /** `unavailable` = some corpus was searched by keyword only (no embedder for it). */
  semantic: 'used' | 'unavailable'
  /**
   * Whether a reranker ordered `hits` (then they are in its order), on which model — or why not
   * (`not_configured`, `too_few`, `timeout`, `error`…). `dropped` = hits cut by
   * `RERANK_MIN_SCORE`.
   */
  rerank: { applied: boolean; model?: string; reason?: string; dropped?: number }
}

/**
 * What `searchKnowledge` reads of its context: `platform`
 * optional, the app's supplied in its place for a context a plugin assembled by hand from `db`,
 * `config` and `env`. The form here takes a context that carries `platform`. `actor` is who reads, carried with the `scope` it reads by: every context the
 * kit builds has it (`RequestCtx`, `ToolCtx`, `DetachedCtx`), and it is optional only as the
 * contexts' own is.
 */
export type SearchKnowledgeContext = Pick<PluginContext, 'db' | 'config' | 'env' | 'actor'> &
  Partial<Pick<PluginContext, 'platform'>> & { scope: AccessScope }

/**
 * The kit's hybrid knowledge search, for a plugin: the caller's tenant documents as its
 * `AccessScope` may read them (narrowed by `sources`), plus — only when named — the platform
 * documents of `platformSources`. Works from any context carrying a scope (`RequestCtx`, `ToolCtx`,
 * `DetachedCtx`), which carries the platform its embedder and reranker run on. A missing embedder
 * degrades to keyword search (`semantic: 'unavailable'`) rather than a 503.
 */
export async function searchKnowledge(
  ctx: Pick<PluginContext, 'db' | 'config' | 'actor'> & {
    scope: AccessScope
    platform: Pick<PluginPlatform, 'ai'>
  } & Partial<Pick<PluginContext, 'logger'>>,
  input: SearchKnowledgeInput
): Promise<SearchKnowledgeResult> {
  for (const source of input.platformSources ?? []) sourceNamespace(source)
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 10), 1), SEARCH_MAX_LIMIT)
  // Loaded at CALL time: kit-ai's `knowledge/internal/retrieval.ts` reaches the plugin barrel
  // through kit-core's `permissions/internal/access.ts`, and a static import here would put the
  // barrel on the SDK's load path (see `@rocketflare/kit-ai/knowledge/internal/fusion`).
  const { searchKnowledgeChunks } = await import('@rocketflare/kit-ai/knowledge/internal/retrieval')
  const { hits, semantic, rerank } = await searchKnowledgeChunks(
    ctx.db,
    ctx.config,
    ctx.platform,
    ctx.scope,
    {
      query: input.query,
      limit,
      sources: input.sources,
      platformSources: input.platformSources,
      ...(input.filters ? { filters: input.filters } : {}),
      signal: input.signal,
      logger: ctx.logger,
    },
    { lexicalFallback: true }
  )
  return {
    semantic,
    rerank: {
      applied: rerank.applied,
      ...(rerank.model ? { model: rerank.model } : {}),
      ...(rerank.reason ? { reason: rerank.reason } : {}),
      ...(rerank.dropped !== undefined ? { dropped: rerank.dropped } : {}),
    },
    hits: hits.map(h => ({
      documentId: h.documentId,
      source: h.source,
      externalId: h.externalId,
      title: h.title,
      text: h.text,
      seq: h.seq,
      charOffset: h.charOffset,
      headingPath: h.headingPath,
      page: h.page,
      score: h.score,
      denseRank: h.denseRank,
      lexicalRank: h.lexicalRank,
      rerankScore: h.rerankScore ?? null,
      platform: h.platform,
    })),
  }
}

// ---- Reading -------------------------------------------------------------------------------------

/** One knowledge document as a list shows it: never its text. */
export interface KnowledgeDocumentSummary {
  id: string
  title: string
  source: string | null
  externalId: string | null
  createdAt: Date
  updatedAt: Date
}

export interface ListKnowledgeDocumentsInput {
  /** Only documents whose `source` starts with this (`wiki:`). Required: a unit lists ITS documents. */
  sourcePrefix: string
  /** Most rows answered (default and ceiling 500). */
  limit?: number
}

const LIST_DOCUMENTS_MAX = 500

/**
 * The caller's tenant documents whose `source` starts with `sourcePrefix`, as its `AccessScope` may
 * read them (the same predicate as the document viewer, so a hidden document is simply absent),
 * by title. For a unit that presents documents it (or a sync) wrote: a reader over a synced wiki.
 */
export async function listKnowledgeDocuments(
  ctx: Pick<PluginContext, 'db'> & { scope: AccessScope },
  input: ListKnowledgeDocumentsInput
): Promise<KnowledgeDocumentSummary[]> {
  if (!input.sourcePrefix) throw new BadRequestError('sourcePrefix is required', 'invalid_source')
  const limit = Math.min(
    Math.max(Math.trunc(input.limit ?? LIST_DOCUMENTS_MAX), 1),
    LIST_DOCUMENTS_MAX
  )
  // Loaded at CALL time, as `searchKnowledge` loads retrieval: kit-ai's document module reaches
  // the plugin barrel through kit-core's access registry.
  const { listSourceDocuments } = await import('@rocketflare/kit-ai/knowledge/documents/documents')
  return listSourceDocuments(ctx.db, ctx.scope, { sourcePrefix: input.sourcePrefix, limit })
}

/** No document is anywhere near this; it stops a runaway loop, not a real document. */
const READ_DOCUMENT_MAX_CHARS = 2_000_000

/**
 * One document's whole text, read window by window through the kit's one reader under the
 * caller's scope. `null` when it does not exist for this reader, or has no text yet (still
 * converting, or failed): the same answer, so it is no existence oracle.
 */
export async function readKnowledgeDocumentText(
  ctx: Pick<PluginContext, 'db'> & { scope: AccessScope },
  documentId: string
): Promise<string | null> {
  const { readDocumentText } = await import('@rocketflare/kit-ai/knowledge/documents/documents')
  return readDocumentText(ctx.db, ctx.scope, documentId, READ_DOCUMENT_MAX_CHARS)
}

// ---- A narrowed search tool ----------------------------------------------------------------------

/** What `knowledgeSearchTool` builds a tool from. */
export interface KnowledgeSearchToolOptions {
  /** The tool's name, in the unit's namespace (`orders_search_policies`). */
  name: string
  /** One sentence telling the model what it searches ("Search the HR policies."). */
  description: string
  /** The documents it searches; at least one field must narrow. The model cannot lift it. */
  filters: KnowledgeFilter
}

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/

/**
 * The kit's `search_knowledge` tool, narrowed to the documents `filters` matches on every call:
 * for a unit's `tools(ctx)` builder or an agent's own tool list, so the model searches only (say)
 * a domain's policies. The same hybrid retrieval, reranking and answer shape, bound to the
 * context's scope: tenant and visibility apply first, the filter only narrows. Async because the
 * retrieval code loads at call time (see `searchKnowledge`).
 */
export async function knowledgeSearchTool(
  ctx: AgentToolContext,
  options: KnowledgeSearchToolOptions
): Promise<Tool> {
  if (!TOOL_NAME.test(options.name) || options.name === KNOWLEDGE_TOOLS.search) {
    throw new Error(
      `knowledgeSearchTool: '${options.name}' must be a tool name of your unit's own (lower-case, digits, '_'), not the kit's '${KNOWLEDGE_TOOLS.search}'`
    )
  }
  const f = options.filters
  const narrows =
    !!f.sources?.length ||
    !!f.sourcePrefixes?.length ||
    !!f.contentTypes?.length ||
    !!f.createdFrom ||
    !!f.createdTo
  if (!narrows) {
    throw new Error(`knowledgeSearchTool: '${options.name}' has filters that narrow nothing`)
  }
  if (!ctx.platform || !ctx.units || !ctx.contracts) {
    throw new Error(
      'knowledgeSearchTool: this tool context carries no platform, units or contracts. The kit ' +
        'builds every tool context with them; a test builds one with makeAgentToolContext (@testkit/unit).'
    )
  }
  const { searchKnowledgeTool } = await import(
    '@rocketflare/kit-ai/knowledge/tools/search-knowledge'
  )
  return searchKnowledgeTool(ctx as CoreAgentToolContext, {
    name: options.name,
    description: options.description,
    filters: options.filters,
  }) as Tool
}
