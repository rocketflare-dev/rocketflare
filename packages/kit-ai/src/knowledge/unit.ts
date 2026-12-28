/**
 * The knowledge unit (`kit:knowledge`): the document and fact job handlers, what happens to a
 * document whose job is dropped, the `documents` upload target, documents as a restrictable
 * resource, the knowledge part of Home, the re-embed when the tenant's embeddings model changes,
 * and — by being in the list — the four knowledge tools on chat, agent runs and MCP and its three
 * prompts (`knowledge-extract`, `knowledge-context`, `knowledge-decide`). Its tables are
 * `./schema.ts`. The app registers it with one line in `src/kit.ts` beside the AI base unit
 * (`../unit.ts`), and drops that line, with the knowledge scaffold, to remove knowledge.
 */
import type { CoreJobType, JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'
import { lazyHandler } from '@rocketflare/kit-core/units/lazy-handler'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import type { EmbeddingsModelChangeUnit } from '../models/configs'
import { handleDocumentContextualize } from './documents/document-contextualize'
import { handleDocumentConvert } from './documents/document-convert'
import { handleDocumentIndex } from './documents/document-index'
import { handleDocumentReembed } from './documents/document-reembed'
import { documentVisibility } from './documents/document-visibility'
import { documentsUploadTarget } from './documents/internal/upload-target'
import { reembedAfterEmbeddingsChange } from './documents/reindex'
import { releaseClaims } from './facts/unread'
import { homeKnowledge } from './home-knowledge'
import type { AiKnowledgeDatabase } from './internal/database'
import { knowledgeSearchLists } from './knowledge-search'
import { documents } from './tables/documents'

/** The core job types the knowledge unit handles. */
type KitKnowledgeJobType = Extract<
  CoreJobType,
  | 'document.index'
  | 'document.convert'
  | 'document.reembed'
  | 'document.contextualize'
  | 'knowledge.extract'
  | 'knowledge.backfill'
>

/** The extractor reaches no route, so it loads with its first job, not at Worker startup. */
const handleKnowledgeExtract = lazyHandler(
  () => import('./facts/knowledge-extract'),
  'handleKnowledgeExtract'
)

const handleKnowledgeBackfill = lazyHandler(
  () => import('./facts/knowledge-backfill'),
  'handleKnowledgeBackfill'
)

const jobHandlers: { [T in KitKnowledgeJobType]: JobHandler<T> } = {
  'document.index': handleDocumentIndex,
  'document.convert': handleDocumentConvert,
  'document.reembed': handleDocumentReembed,
  'knowledge.extract': handleKnowledgeExtract,
  'knowledge.backfill': handleKnowledgeBackfill,
  'document.contextualize': handleDocumentContextualize,
}

/**
 * A dropped index or conversion leaves its document `failed` rather than `pending` for ever, so
 * the document's Retry picks it up once the tenant is active again. Only a `pending` row moves.
 * A dropped reading lets go of its claim, so the documents can be asked for again.
 */
async function documentJobDropped(db: AiKnowledgeDatabase, job: JobEnvelope): Promise<void> {
  if (job.type === 'knowledge.extract') {
    return releaseClaims(db, job.payload.tenantId, job.payload.documentId)
  }
  if (job.type === 'knowledge.backfill') return releaseClaims(db, job.payload.tenantId)
  if (job.type !== 'document.index' && job.type !== 'document.convert') return
  const { tenantId, documentId } = job.payload
  await db
    .update(documents)
    .set({
      status: 'failed',
      error: 'The organisation was suspended before this document was processed',
    })
    .where(
      and(
        eq(documents.id, documentId),
        eq(documents.tenantId, tenantId),
        eq(documents.status, 'pending')
      )
    )
}

export const kitKnowledgeUnit = {
  id: KIT_UNIT_IDS.knowledge,
  kind: 'kit',
  dependsOn: [KIT_UNIT_IDS.ai],
  jobHandlers,
  onJobDropped: documentJobDropped,
  homeSections: {
    knowledge: ({ db, auth }) => homeKnowledge(db, auth),
  },
  searchLists: knowledgeSearchLists,
  uploadTargetHandlers: [documentsUploadTarget],
  visibilityResources: [documentVisibility],
  // Platform documents (a plugin's guide): every organisation reads them and their chunks.
  platformReadTables: ['documents', 'chunks'],
  // A save that changed the embeddings model re-embeds what the old one embedded.
  async onEmbeddingsModelChanged({ db, cfg, platform, logger, jobs, tenantId, before }) {
    await reembedAfterEmbeddingsChange(db, cfg, platform, logger, jobs, tenantId, before)
  },
} as const satisfies CoreUnit & EmbeddingsModelChangeUnit
