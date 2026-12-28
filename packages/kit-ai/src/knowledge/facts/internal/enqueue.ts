/**
 * The producer half of `knowledge.extract`: after an index whose TEXT changed, enqueue an
 * extraction when the tenant has the `knowledge-facts` flag and an entity type is registered. The
 * job checks both again, because either can change before it runs. The document is claimed first
 * (`../unread.ts`), so the list says it is being read from the moment it is indexed.
 *
 * **Never throws.** Extraction is derived from a document that is already indexed and searchable;
 * a missing `JOBS_QUEUE` or a failed send is logged and the ingest stands. That is not the silent
 * inline fallback the queue rule forbids — nothing runs inline, the extraction simply does not
 * happen, and the warning says why.
 *
 * Ingest loads this module lazily (`await import`), so `knowledge/documents/ingest.ts` — which
 * kit-sdk reaches — gains no static path to the plugin barrel the registry reads.
 */

import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import { enqueueJob, type ValidatedJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import type { HostSlice } from '@rocketflare/kit-core/platform/host'
import type { AiConfig } from '../../../config'
import type { AiKnowledgeDatabase } from '../../internal/database'
import { claimDocuments, releaseClaims } from '../unread'
import { knowledgeEntityTypes } from './registry'

export async function enqueueKnowledgeExtraction(
  db: AiKnowledgeDatabase,
  cfg: AiConfig,
  jobs: ValidatedJobs | null | undefined,
  host: HostSlice<'features'>,
  input: { tenantId: string; documentId: string; contentHash: string | null }
): Promise<boolean> {
  try {
    if (knowledgeEntityTypes(host.units).length === 0) return false
    const features = await tenantFeatures(db, cfg, host, input.tenantId)
    if (!features.includes('knowledge-facts')) return false
    if (!jobs) {
      console.warn(
        JSON.stringify({
          msg: 'knowledge extraction not enqueued: JOBS_QUEUE is not configured',
          tenantId: input.tenantId,
          documentId: input.documentId,
        })
      )
      return false
    }
    // Before the send, so a job that runs at once finds the claim it lets go of. The text alone
    // decides: it changed, so whatever read the old one has not read it.
    const claimed = await claimDocuments(db, input.tenantId, null, { documentId: input.documentId })
    try {
      await enqueueJob(jobs, {
        type: 'knowledge.extract',
        payload: {
          tenantId: input.tenantId,
          documentId: input.documentId,
          contentHash: input.contentHash ?? undefined,
          // A backfill sends every claimed document: whichever job runs second reads nothing.
          unreadOnly: true,
        },
      })
    } catch (err) {
      // Only its own claim: another job may be on its way to read this document.
      if (claimed > 0) await releaseClaims(db, input.tenantId, input.documentId)
      throw err
    }
    return true
  } catch (err) {
    console.warn(
      JSON.stringify({
        msg: 'knowledge extraction not enqueued',
        tenantId: input.tenantId,
        documentId: input.documentId,
        error: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
      })
    )
    return false
  }
}
