/**
 * `knowledgeSearchTool`, the narrowed `search_knowledge` a unit builds for its own documents: a
 * name of the unit's own, a filter that narrows something, a context the kit built. The search
 * itself is kit-ai's (`packages/kit-ai/tests/api/knowledge-filter.test.ts`).
 */
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { makeAgentToolContext } from '@rocketflare/kit-testkit/unit'
import { describe, expect, it } from 'vitest'
import { knowledgeSearchTool } from '../../src/knowledge'

const db = setupTestDatabase()

describe('knowledgeSearchTool', () => {
  it('builds a named, narrowed tool, and refuses the kit name, a bad name or no narrowing', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const ctx = makeAgentToolContext({ db, env: createTestEnv(), tenantId: tenant.id })
    const filters = { sourcePrefixes: ['orders:'] }
    const tool = await knowledgeSearchTool(ctx, {
      name: 'orders_search',
      description: 'Search the order documents.',
      filters,
    })
    expect(tool.name).toBe('orders_search')
    expect(tool.egress).toBe(false)
    const build = (name: string, f: object) =>
      knowledgeSearchTool(ctx, { name, description: 'x', filters: f })
    await expect(build('search_knowledge', filters)).rejects.toThrow(/not the kit's/)
    await expect(build('Orders-Search', filters)).rejects.toThrow(/tool name/)
    await expect(build('orders_search', { sources: [] })).rejects.toThrow(/narrow nothing/)
  })
})
