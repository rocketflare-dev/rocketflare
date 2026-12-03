/**
 * The plugin API's knowledge writes in an app without kit-ai's knowledge unit (`pnpm examples remove
 * feature-knowledge`): each answers 503 `knowledge_not_installed` before it reads or writes a table,
 * so a plugin or a domain that ingests fails with a reason instead of a missing relation. A context
 * with no database proves nothing was touched.
 */
import {
  deleteIngestedDocument,
  ingestDocument,
  ingestDocumentFile,
  ingestPlatformDocument,
  prunePlatformDocuments,
} from '@rocketflare/kit-sdk/knowledge'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'

const units = kit.units.filter(unit => unit.id !== 'kit:knowledge')
const ctx = { units, kind: 'job' } as never
const refused = { statusCode: 503, code: 'knowledge_not_installed' }

describe('knowledge writes without the knowledge unit', () => {
  it('refuse each one before touching the database', async () => {
    const tenant = { tenantId: 't', source: 'x:y', title: 'T' }
    await expect(ingestDocument(ctx, { ...tenant, text: 'hello' } as never)).rejects.toMatchObject(
      refused
    )
    await expect(
      ingestDocumentFile(ctx, {
        ...tenant,
        filename: 'a.txt',
        file: new File(['hello'], 'a.txt', { type: 'text/plain' }),
      } as never)
    ).rejects.toMatchObject(refused)
    await expect(
      deleteIngestedDocument(ctx, { tenantId: 't', source: 'x:y', externalId: 'e' })
    ).rejects.toMatchObject(refused)
    await expect(
      ingestPlatformDocument(ctx, {
        source: 'x:y',
        externalId: 'e',
        title: 'T',
        text: 'h',
      } as never)
    ).rejects.toMatchObject(refused)
    await expect(
      prunePlatformDocuments(ctx, { source: 'x:y', keepExternalIds: [] })
    ).rejects.toMatchObject(refused)
  })
})
