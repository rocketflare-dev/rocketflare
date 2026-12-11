/**
 * The kit's lazy behaviour, composed as the app composes it (docs/plans/worker-startup.md §2.4,
 * "Behaviour"): importing the app's units and deriving every table the kit reads from them loads
 * none of the modules a lazy slot names — the example plugin's ping job (`lazyHandler`), the
 * knowledge unit's fact extractor (`lazyHandler`) and `example-sales`'s tools (`import()` inside
 * `tools(ctx)`) — and each loads on its first call. Kit-only: it names the kit's own makeup.
 */

import { stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import { jobDispatchOf } from '@rocketflare/kit-core/jobs/internal/consumer'
import { scheduledTasksOf } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { describe, expect, it, vi } from 'vitest'

const loaded = vi.hoisted(() => new Set<string>())

vi.mock('../../../../packages/plugin-example-feature/src/jobs/ping', async importOriginal => {
  loaded.add('ping')
  return importOriginal()
})
vi.mock(
  '../../../../packages/kit-ai/src/knowledge/facts/knowledge-extract',
  async importOriginal => {
    loaded.add('knowledge-extract')
    return importOriginal()
  }
)
vi.mock('../../src/example-sales/server/tools', async importOriginal => {
  loaded.add('example-sales-tools')
  return importOriginal()
})

describe('lazy behaviour slots in the composed app', () => {
  it('loads no lazy module while the app composes and the kit reads its tables', async () => {
    const { kit } = await import('@/kit')
    const { handlers, unitOf } = jobDispatchOf(kit.units)
    expect(handlers['example-feature.ping']?.name).toBe('handleExamplePing')
    expect(unitOf('example-feature.ping')?.id).toBe('example-feature')
    expect(handlers['knowledge.extract']?.name).toBe('handleKnowledgeExtract')
    scheduledTasksOf(kit.units)
    for (const unit of kit.units) {
      for (const h of unit.eventHandlers ?? []) expect(h.name).toBeTruthy()
    }
    expect(kit.units.find(u => u.id === 'example-sales')).toBeDefined()
    expect([...loaded]).toEqual([])
  })

  it('loads the ping handler on its first job, and runs it', async () => {
    const { kit } = await import('@/kit')
    const info = vi.fn()
    const logger = { info, warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => logger }
    const job = {
      type: 'example-feature.ping',
      id: 'j1',
      enqueuedAt: new Date().toISOString(),
      payload: { tenantId: 't1', note: 'hello' },
    }
    await jobDispatchOf(kit.units).handlers['example-feature.ping']?.(
      job as never,
      {
        logger,
        units: kit.units,
      } as never
    )
    expect(loaded.has('ping')).toBe(true)
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', note: 'hello' }),
      'example-feature.ping: pong'
    )
  })

  it("loads example-sales's tools when its builder is first called", async () => {
    const { kit } = await import('@/kit')
    const sales = kit.units.find(u => u.id === 'example-sales')
    // The egress check's context: every flag on, every permission, so the builder returns its tool.
    const ctx = stubToolContext(kit, kit.config)
    const tools = (await sales?.tools?.(ctx)) ?? []
    expect(tools.map(t => t.name)).toEqual(['example_sales_leads'])
    expect(loaded.has('example-sales-tools')).toBe(true)
  })
})
