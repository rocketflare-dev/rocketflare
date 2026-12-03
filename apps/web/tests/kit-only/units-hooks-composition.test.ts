/**
 * The kit's hook and event-subscriber composition, pinned across the move of those readers onto
 * `kit.units`. The fixture was generated from the code BEFORE the move — the subscriber table and
 * the tenant hooks then read the plugin and domain barrels (and the agent registry) themselves —
 * so a difference here is a behaviour change, never a refactor. Kit-only: it pins the kit's exact
 * makeup (the example plugin, domains and agents included), which an app changes, and reads it
 * without the plugins kit.yml's CI job adds (`./added-plugins.ts`).
 *
 * - `subscribers`: every subscriber id, the event it hears and the unit whose switch drops it, in
 *   delivery order — the units' handlers, then the agents' triggers.
 * - `hooks`: which units run each best-effort tenant hook, in order.
 * - The two hooks that are part of an operation were inline calls before the move, so the fixture
 *   has nothing to compare them to: the kit's agents end idle runs on suspension, the kit's MCP
 *   ends connections with a membership, and no other unit declares either.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { eventSubscribersOf } from '@rocketflare/kit-core/events/internal/subscribers'
import { kit } from '@/kit'
import { shippedUnits } from './added-plugins'

const before = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/units-hooks-before.json'), 'utf8')
)

const units = shippedUnits(kit.units)

/**
 * Subscribers the kit has gained since the fixture was written, appended in delivery order — the
 * fixture stays the record of the move: the example sales domain's follow-up, a trigger on the
 * kit's run-settled event.
 */
const ADDED_SINCE = [
  { id: 'trigger:example-sales.lead-follow-up:0', event: 'kit.agent-run.settled', unit: null },
]

describe('the kit composition of hooks and event subscribers', () => {
  it('lists the same subscribers, for the same events, in the same order', () => {
    expect(
      eventSubscribersOf(units).map(s => ({ id: s.id, event: s.event, unit: s.unit ?? null }))
    ).toEqual([...before.subscribers, ...ADDED_SINCE])
  })

  it('runs the same units’ best-effort tenant hooks, in the same order', () => {
    const names: string[] = Object.keys(before.hooks)
    expect(
      Object.fromEntries(
        names.map(h => [
          h,
          units.filter(u => (u.hooks as Record<string, unknown> | undefined)?.[h]).map(u => u.id),
        ])
      )
    ).toEqual(before.hooks)
  })

  it('has exactly the kit’s two in-operation hooks, each on the unit that owns the work', () => {
    expect(units.filter(u => u.hooks?.onTenantSuspended).map(u => u.id)).toEqual(['kit:agents'])
    expect(units.filter(u => u.hooks?.onMembershipEnded).map(u => u.id)).toEqual(['kit:mcp'])
    expect(units.filter(u => u.eventSubscribers).map(u => u.id)).toEqual(['kit:agents'])
  })
})
