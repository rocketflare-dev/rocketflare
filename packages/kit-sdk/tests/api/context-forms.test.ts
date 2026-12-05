/**
 * The forms a sealed plugin calls in place of the members the app writes (`@/plugins/api`,
 * `./peers`): each takes what it needs from the context the plugin was handed, and answers what
 * the app's deprecated member answers for the same app.
 *
 * - `extensions(ctx, key)` / `extensionSources(ctx, key)` read `ctx.units`, kit units included
 *   (they contribute nothing);
 * - `allTables(db)` is the schema the handle was opened over, the app's whole one;
 * - `listAgents(ctx)` / `listBindableAgents(ctx, event)` read the agents from `ctx.units`;
 * - `toolCtx` refuses a tool context with no host parts rather than running on half of one, and
 *   hands a tool the run's `platform`, so `searchKnowledge(ctx, …)` runs from a tool.
 */

import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { makeAgentToolContext, makeJobCtx, makeToolCtx } from '@rocketflare/kit-testkit/unit'
import { describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import {
  listAgents as appListAgents,
  listBindableAgents as appListBindableAgents,
} from '@/plugins/api'
import { extensions as appExtensions } from '@/plugins/api/peers'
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

  it('answers what the app’s deprecated form answers over the app’s own units', () => {
    const ctx = makeJobCtx({ db })
    expect(extensions(ctx, 'cubes')).toEqual(appExtensions('cubes'))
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
  it('lists the app’s agents as the app’s deprecated forms do', async () => {
    const ctx = makeJobCtx({ db })
    const listed = await listAgents(ctx)
    expect(listed.length).toBeGreaterThan(0)
    expect(listed).toEqual(await appListAgents())
    const event = 'example-feature.note.created'
    expect(await listBindableAgents(ctx, event)).toEqual(await appListBindableAgents(event))
  })
})

describe('toolCtx', () => {
  it('refuses a tool context with no platform, units or contracts', () => {
    const tool = makeToolCtx({ db, tenantId: crypto.randomUUID() })
    const raw = { db, cfg: tool.config, env: tool.env, scope: tool.scope }
    expect(() => toolCtx(raw)).toThrow(/makeAgentToolContext/)
  })

  it('hands a tool the run’s platform, which searchKnowledge reads', async () => {
    const tool = makeToolCtx({ db, tenantId: crypto.randomUUID() })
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
