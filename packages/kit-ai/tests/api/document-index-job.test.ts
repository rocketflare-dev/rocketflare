/**
 * `document.index` job through the real consumer: a `pending` document with stored
 * content → chunks with embeddings + `indexed` + `ack()`; a vanished document → `ack()` (nothing to
 * retry); an embeddings failure → row `failed` with a redacted error and `retry({ delaySeconds })`.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { backoffSeconds, processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import { buildJobEnvelope } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { indexDocument } from '../../src/knowledge/documents/ingest'
import { chunks, documents } from '../../src/schema'

const db = setupTestDatabase()

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

function message(body: unknown, attempts = 1) {
  return {
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body,
    attempts,
    ack: vi.fn(),
    retry: vi.fn(),
  }
}

function batch(messages: ReturnType<typeof message>[]) {
  return {
    queue: 'rocketflare-jobs',
    messages,
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  } as unknown as MessageBatch<unknown>
}

async function pendingDocument(tenantId: string, content: string) {
  const [row] = await db
    .insert(documents)
    .values({ tenantId, title: 'Queued', content, sizeBytes: content.length, status: 'pending' })
    .returning()
  if (!row) throw new Error('insert failed')
  return row
}

describe('document.index', () => {
  it('indexes the stored content: chunks + embeddings, status indexed, ack, DB handle closed', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const content = Array.from(
      { length: 6 },
      (_, i) => `Paragraph ${i}. ${'word '.repeat(700)}`
    ).join('\n\n')
    const doc = await pendingDocument(tenant.id, content)
    const close = vi.fn(async () => {})
    const logger = fakeLogger()
    const msg = message(
      buildJobEnvelope({
        type: 'document.index',
        payload: { tenantId: tenant.id, documentId: doc.id },
      })
    )
    await processJobsBatch(batch([msg]), {
      env,
      config: loadConfig(env),
      platform: testPlatform(env),
      logger,
      units: kit.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close }),
    })

    expect(msg.ack).toHaveBeenCalledTimes(1)
    expect(msg.retry).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
    const [row] = await db.select().from(documents).where(eq(documents.id, doc.id))
    expect(row).toMatchObject({ status: 'indexed', embeddingModel: '@cf/baai/bge-m3', error: null })
    expect(row?.chunkCount).toBeGreaterThan(1)
    const pieces = await db
      .select()
      .from(chunks)
      .where(and(eq(chunks.tenantId, tenant.id), eq(chunks.documentId, doc.id)))
    expect(pieces).toHaveLength(row?.chunkCount ?? -1)
    expect(pieces.every(p => p.embedding.length === 1024)).toBe(true)
    // Batched: 32 texts per embeddings call.
    for (const run of stubs(env).ai?.runs ?? []) {
      expect((run.inputs.text as string[]).length).toBeLessThanOrEqual(32)
    }
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: doc.id }),
      'document.index: indexed'
    )
  })

  it('a document that no longer exists is acked with a warning', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const logger = fakeLogger()
    const msg = message(
      buildJobEnvelope({
        type: 'document.index',
        payload: { tenantId: tenant.id, documentId: crypto.randomUUID() },
      })
    )
    await processJobsBatch(batch([msg]), {
      env,
      config: loadConfig(env),
      platform: testPlatform(env),
      logger,
      units: kit.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    })
    expect(msg.ack).toHaveBeenCalledTimes(1)
    expect(msg.retry).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.anything(),
      'document.index: document no longer exists'
    )
  })

  it('an embeddings failure marks the row failed (redacted) and retries with backoff', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const ai = stubs(env).ai
    if (ai) {
      ai.respond = () => {
        throw Object.assign(new Error('upstream exploded Bearer sk-live-0123456789abcdefghijkl'), {
          status: 503,
        })
      }
    }
    const doc = await pendingDocument(tenant.id, 'Some text to index.')
    const msg = message(
      buildJobEnvelope({
        type: 'document.index',
        payload: { tenantId: tenant.id, documentId: doc.id },
      }),
      2
    )
    await processJobsBatch(batch([msg]), {
      env,
      config: loadConfig(env),
      platform: testPlatform(env),
      logger: fakeLogger(),
      units: kit.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    })
    expect(msg.ack).not.toHaveBeenCalled()
    expect(msg.retry).toHaveBeenCalledWith({ delaySeconds: backoffSeconds(2) })
    const [row] = await db.select().from(documents).where(eq(documents.id, doc.id))
    expect(row?.status).toBe('failed')
    expect(row?.error).toBeTruthy()
    expect(row?.error).not.toContain('sk-live')
    expect(await db.select().from(chunks).where(eq(chunks.documentId, doc.id))).toEqual([])
  })
})

describe('one document indexed several times at once', () => {
  it('every run succeeds, and one set of chunks is left', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const content = Array.from({ length: 4 }, (_, i) => `Part ${i}. ${'word '.repeat(700)}`)
    const doc = await pendingDocument(tenant.id, content.join('\n\n'))
    const index = () => indexDocument(db, loadConfig(env), testPlatform(env), tenant.id, doc.id)
    const runs = await Promise.allSettled(Array.from({ length: 4 }, index))
    expect(runs.map(r => r.status)).toEqual(runs.map(() => 'fulfilled'))
    const [row] = await db.select().from(documents).where(eq(documents.id, doc.id))
    expect(row).toMatchObject({ status: 'indexed', error: null })
    const pieces = await db.select().from(chunks).where(eq(chunks.documentId, doc.id))
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces).toHaveLength(row?.chunkCount ?? -1)
  })
})
