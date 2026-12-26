/**
 * The setting every vector search needs: the index holds every organisation's passages, and without
 * `hnsw.iterative_scan` it stops at about 40 of them, whoever they belong to.
 */

import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { fullAccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { statementRecorder } from '@rocketflare/kit-testkit/fixtures/statements'
import { describe, expect, it } from 'vitest'
import { ingestText } from '../../src/knowledge/documents/ingest'
import { searchChunks } from '../../src/knowledge/internal/retrieval'

const db = setupTestDatabase()

function axis(i: number) {
  const v = new Array<number>(1024).fill(0)
  v[i] = 1
  return v
}

const env = createTestEnv()
const ai = stubs(env).ai
if (ai) {
  ai.respond = (_model, inputs) => {
    const texts = Array.isArray(inputs.text) ? (inputs.text as string[]) : [String(inputs.text)]
    return {
      shape: [texts.length, 1024],
      data: texts.map(t => axis(t.toLowerCase().includes('volcano') ? 0 : 1)),
    }
  }
}
const cfg = loadConfig(env)

describe('searchChunks', () => {
  it('keeps the vector index looking, for a reader who sees everything too', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    for (const [title, text] of [
      ['Volcanoes', 'A volcano erupts lava. Volcano monitoring matters.'],
      ['Railways', 'Railway timetables and the volcano museum train.'],
    ]) {
      await ingestText(
        db,
        cfg,
        testPlatform(env),
        { tenantId: tenant.id, userId: user.id, title: title as string, text: text as string },
        { units: testHost.units, contracts: testHost.contracts, jobs: testPlatform(env).jobs }
      )
    }
    const { instrument, statements } = statementRecorder()
    const handle = cloudflareDatabase(env, cfg, registeredSchema, { instrument })
    try {
      const hits = await searchChunks(
        handle.db,
        cfg,
        testPlatform(env),
        fullAccessScope(tenant.id),
        { query: 'volcano', limit: 5 }
      )
      expect(hits.length).toBeGreaterThan(0)
    } finally {
      await handle.close()
    }
    const vector = statements.findIndex(s => s.includes('<=>'))
    expect(vector).toBeGreaterThan(0)
    expect(statements.slice(0, vector).join()).toContain('hnsw.iterative_scan = relaxed_order')
  })
})
