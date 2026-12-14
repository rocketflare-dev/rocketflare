/**
 * Knowledge search narrowed by what a document records (`KnowledgeFilter`): exact sources and
 * source prefixes, through `searchKnowledgeChunks` and through a narrowed `search_knowledge` tool.
 * The filter only narrows: another organisation's document with the same source is never found,
 * and the narrowed tool's empty answer lists no document outside what it searches.
 */

import { loadConfig } from '@kit-app/config'
import {
  createTestEnv,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { makeAgentToolContext } from '@rocketflare/kit-testkit/unit'
import { describe, expect, it } from 'vitest'
import { ingestText } from '../../src/knowledge/documents/ingest'
import { searchKnowledgeChunks } from '../../src/knowledge/internal/retrieval'
import {
  type SearchKnowledgeResult,
  searchKnowledgeTool,
} from '../../src/knowledge/tools/search-knowledge'

const db = setupTestDatabase()

/** Every text embeds to one axis, so the dense leg ranks by nothing and the filter decides. */
function flatEnv(): TestEnv {
  const env = createTestEnv()
  const ai = stubs(env).ai
  if (ai) {
    ai.respond = (_model, inputs) => {
      const texts = Array.isArray(inputs.text) ? (inputs.text as string[]) : [String(inputs.text)]
      return {
        shape: [texts.length, 1024],
        data: texts.map(() => Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0))),
      }
    }
  }
  return env
}

async function seeded() {
  const env = flatEnv()
  const cfg = loadConfig(env)
  const { tenant, user } = await createTestTenantWithUser(db, 'owner')
  const other = await createTestTenantWithUser(db, 'owner')
  const ingest = (tenantId: string, userId: string, title: string, source: string | null) =>
    ingestText(
      db,
      cfg,
      testPlatform(env),
      { tenantId, userId, title, text: `${title}: the refund window is thirty days.`, source },
      { units: testHost.units, contracts: testHost.contracts }
    )
  const policy = (await ingest(tenant.id, user.id, 'Policy', 'orders:policies')).document
  const note = (await ingest(tenant.id, user.id, 'Note', 'orders:notes')).document
  const upload = (await ingest(tenant.id, user.id, 'Upload', 'upload')).document
  const foreign = (await ingest(other.tenant.id, other.user.id, 'Foreign', 'orders:policies'))
    .document
  const ctx = makeAgentToolContext({ db, env, tenantId: tenant.id })
  return { env, cfg, ctx, policy, note, upload, foreign }
}

describe('a knowledge filter', () => {
  it('narrows by source prefix and by exact source, never past the tenant', async () => {
    const { env, cfg, ctx, policy, note, upload, foreign } = await seeded()
    const ids = async (filters: object) =>
      (
        await searchKnowledgeChunks(db, cfg, testPlatform(env), ctx.scope, {
          query: 'refund window',
          limit: 10,
          filters,
          rerank: false,
        })
      ).hits.map(h => h.documentId)

    const all = await ids({})
    expect(all).toEqual(expect.arrayContaining([policy.id, note.id, upload.id]))
    expect(all).not.toContain(foreign.id)

    const prefixed = await ids({ sourcePrefixes: ['orders:'] })
    expect(prefixed.sort()).toEqual([policy.id, note.id].sort())

    expect(await ids({ sources: ['orders:policies'] })).toEqual([policy.id])
    // Both fields AND together.
    expect(await ids({ sources: ['upload'], sourcePrefixes: ['orders:'] })).toEqual([])
  })

  it('binds a narrowed search tool that the model cannot widen', async () => {
    const { ctx, policy } = await seeded()
    const tool = searchKnowledgeTool(ctx, {
      name: 'orders_search_policies',
      description: 'Search the order policies.',
      filters: { sources: ['orders:policies'] },
    })
    expect(tool.name).toBe('orders_search_policies')
    expect(tool.description.startsWith('Search the order policies. Get back')).toBe(true)
    const handler = tool.handler
    if (!handler) throw new Error('no handler')
    const found = JSON.parse(await handler({ query: 'refund window' })) as SearchKnowledgeResult
    expect(found.documents.map(d => d.documentId)).toEqual([policy.id])

    const none = JSON.parse(
      await handler({ query: 'refund window', documentId: crypto.randomUUID() })
    ) as SearchKnowledgeResult
    expect(none.passagesReturned).toBe(0)
    expect(none.knowledgeBase).toBeUndefined()
  })
})
