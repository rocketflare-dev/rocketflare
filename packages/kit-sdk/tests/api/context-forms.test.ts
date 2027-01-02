/**
 * The context forms a plugin calls: each takes what it needs from the context the plugin was
 * handed.
 *
 * - `extensions(ctx, key)` / `extensionSources(ctx, key)` read `ctx.units`, kit units included
 *   (they contribute nothing);
 * - `allTables(db)` is the schema the handle was opened over, the app's whole one;
 * - `listAgents(ctx)` / `listBindableAgents(ctx, event)` read the agents from `ctx.units`;
 * - `toolCtx` hands a tool the run's `platform`, so `searchKnowledge(ctx, …)` runs from a tool.
 */

import * as schema from '@kit-app/db/schema'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { makeAgentToolContext, makeJobCtx, makeToolCtx } from '@rocketflare/kit-testkit/unit'
import { describe, expect, it } from 'vitest'
import { listAgents, listBindableAgents, toolCtx } from '../../src/ai'
import { allTables } from '../../src/db'
import { searchKnowledge } from '../../src/knowledge'
import { extensionSources, extensions } from '../../src/units'

const db = setupTestDatabase()

const unit = (id: string, extra: object = {}) =>
  ({ id, kind: 'plugin', shared: { id }, ...extra }) as unknown as CoreUnit

describe('extensions(ctx, key)', () => {
  const units = [
    { id: 'kit:core', kind: 'kit' } as CoreUnit,
    unit('a', { extensions: { k: ['a1'], other: ['x'] } }),
    unit('quiet'),
    unit('b', { extensions: { k: ['b1', 'b2'] } }),
  ]

  it('lists every unit’s entries under the key, in unit order, and who contributed them', () => {
    expect(extensions({ units }, 'k')).toEqual(['a1', 'b1', 'b2'])
    expect(extensionSources({ units }, 'k')).toEqual(['a', 'b'])
    expect(extensions({ units }, 'none')).toEqual([])
  })
})

describe('allTables(db)', () => {
  it('is the whole schema the handle was opened over', () => {
    const tables = allTables(db)
    expect(Object.keys(tables).sort()).toEqual(Object.keys(schema).sort())
    expect(tables.featureFlags).toBe(schema.featureFlags)
  })
})

describe('the agent lists, from ctx.units', () => {
  it('lists the agents of the context’s units, and the ones bindable to an event', async () => {
    const ctx = makeJobCtx({ db })
    const listed = await listAgents(ctx)
    expect(listed.length).toBeGreaterThan(0)
    await expect(listAgents({ units: [] })).rejects.toThrow(/No agents unit/)
    const event = 'example-feature.note.created'
    const bindable = await listBindableAgents(ctx, event)
    expect(listed.map(a => a.key)).toEqual(expect.arrayContaining(bindable.map(a => a.key)))
  })
})

describe('toolCtx', () => {
  it('hands a tool the run’s platform, which searchKnowledge reads', async () => {
    const { tenant, user } = await createTestTenantWithUser(db)
    const tool = makeToolCtx({ db, tenantId: tenant.id, userId: user.id })
    expect(tool.platform.ai).toBeDefined()
    const result = await searchKnowledge(tool, { query: 'nothing indexed here' })
    expect(result.hits).toEqual([])
  })

  it('hands a tool the run’s document converter, and null when the context carries none', () => {
    const tenantId = crypto.randomUUID()
    const base = makeAgentToolContext({ db, tenantId })
    const converter = { contentTypes: new Set(['text/html']), convert: async () => never() }
    const withOne = makeAgentToolContext({
      db,
      tenantId,
      overrides: { platform: { ...base.platform, converter } },
    })
    const withNone = makeAgentToolContext({
      db,
      tenantId,
      overrides: { platform: { ai: base.platform.ai, storage: base.platform.storage } },
    })
    expect(toolCtx(withOne).platform.converter).toBe(converter)
    expect(toolCtx(withNone).platform.converter).toBeNull()
    expect(toolCtx(withNone).platform.ai).toBe(base.platform.ai)
  })

  it('hands a tool the run’s units, which extensions reads', () => {
    const raw = makeAgentToolContext({ db, tenantId: crypto.randomUUID() })
    const tool = toolCtx(raw)
    expect(tool.units).toBe(raw.units)
    expect(extensions(tool, 'no-unit-contributes-this')).toEqual([])
  })
})

function never(): never {
  throw new Error('not called')
}
