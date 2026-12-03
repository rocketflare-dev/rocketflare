/**
 * kit-ai as a unit of the app's `kit.units` (`api/units.ts`): the document, chat and knowledge
 * job handlers, what happens to a document whose job is dropped, the `documents` upload target,
 * the documents as a restrictable resource, and the chat, knowledge and spend parts of Home.
 */
import type { CoreJobType, JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import { handleChatCompact } from './chat/chat-compact'
import { aiHomeSections } from './chat/home-sections'
import { handleDocumentContextualize } from './knowledge/documents/document-contextualize'
import { handleDocumentConvert } from './knowledge/documents/document-convert'
import { handleDocumentIndex } from './knowledge/documents/document-index'
import { handleDocumentReembed } from './knowledge/documents/document-reembed'
import { documentVisibility } from './knowledge/documents/document-visibility'
import { documentsUploadTarget } from './knowledge/documents/upload-target'
import { handleKnowledgeExtract } from './knowledge/facts/knowledge-extract'
import type { AiKnowledgeDatabase } from './knowledge/internal/database'
import { documents } from './knowledge/tables/documents'

/** The core job types kit-ai handles. */
type KitAiJobType = Extract<
  CoreJobType,
  | 'document.index'
  | 'document.convert'
  | 'document.reembed'
  | 'document.contextualize'
  | 'chat.compact'
  | 'knowledge.extract'
>

const jobHandlers: { [T in KitAiJobType]: JobHandler<T> } = {
  'document.index': handleDocumentIndex,
  'document.convert': handleDocumentConvert,
  'document.reembed': handleDocumentReembed,
  'chat.compact': handleChatCompact,
  'knowledge.extract': handleKnowledgeExtract,
  'document.contextualize': handleDocumentContextualize,
}

/**
 * A dropped index or conversion leaves its document `failed` rather than `pending` for ever, so
 * the document's Retry picks it up once the tenant is active again. Only a `pending` row moves.
 */
async function documentJobDropped(db: AiKnowledgeDatabase, job: JobEnvelope): Promise<void> {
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

export const kitAiUnit = {
  id: KIT_UNIT_IDS.ai,
  kind: 'kit',
  jobHandlers,
  onJobDropped: documentJobDropped,
  homeSections: aiHomeSections,
  uploadTargetHandlers: [documentsUploadTarget],
  visibilityResources: [documentVisibility],
} as const satisfies CoreUnit
