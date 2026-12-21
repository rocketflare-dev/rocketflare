/**
 * The kit's lazy behaviour, composed as the app composes it (docs/CONCEPTS.md §10, "Worker startup"): importing the app's units and deriving every table the kit reads from them loads
 * none of the modules a lazy slot names — the example plugin's ping job (`lazyHandler`) and the
 * knowledge unit's fact extractor (`lazyHandler`) — and each loads on its first call; nor does it
 * call a unit's `tools(ctx)`, where a domain puts its `import()` of its tools (a fixture unit here:
 * the kit's app has no domain). Kit-only: it names the kit's own makeup.
 */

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

describe('lazy behaviour slots in the composed app', () => {
  it('loads no lazy module while the app composes and the kit reads its tables', async () => {
    const { kit } = await import('@/kit')
    // A domain's tools builder, as a domain writes it: the module is imported inside the call.
    const lazyTools = {
      id: 'lazy-tools',
      kind: 'domain',
      tools: async () => {
        loaded.add('lazy-tools')
        return []
      },
    } as unknown as (typeof kit.units)[number]
    const units = [...kit.units, lazyTools]
    const { handlers, unitOf } = jobDispatchOf(units)
    expect(handlers['example-feature.ping']?.name).toBe('handleExamplePing')
    expect(unitOf('example-feature.ping')?.id).toBe('example-feature')
    expect(handlers['knowledge.extract']?.name).toBe('handleKnowledgeExtract')
    scheduledTasksOf(units)
    for (const unit of units) {
      for (const h of unit.eventHandlers ?? []) expect(h.name).toBeTruthy()
    }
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
})
