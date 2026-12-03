/**
 * Two sources declaring one query-key root. A root is one cache family AND one realtime entity, so
 * a second owner either refetches the first's screens on its nudges or silently shadows it in the
 * merge. Until the assembly merged the families, nothing refused it: the kit's family won over a
 * unit's, and between units the later one shadowed the earlier. `createKitUi` refuses every pair
 * now — kit and app, kit and unit, app and unit, unit and unit — naming both sources, when the
 * assembly is built (the app's start). A distinct root from each source merges, in source order.
 */

import { createKitUi, type KitUiUnit } from '@rocketflare/kit-ui/kit-ui'
import { KIT_NAV, SETTINGS_GUARD } from '@rocketflare/kit-ui/navigation/kit-nav'
import { testKitUi } from '@testkit/integration'
import { describe, expect, it } from 'vitest'
import {
  type QueryFamilies,
  QueryKeyRootCollisionError,
} from '../../../../packages/kit-ui/src/api/query-key-merge'
import { queryKeys } from '../../../../packages/kit-ui/src/api/query-keys'

const unit = (id: string, families: QueryFamilies): KitUiUnit => ({
  id,
  shared: { id },
  routes: [],
  queryKeys: families,
})

function assemble(units: readonly KitUiUnit[], app?: QueryFamilies) {
  return createKitUi({
    units,
    nav: [{ items: [KIT_NAV.home] }],
    quickLinks: [],
    settings: { guard: SETTINGS_GUARD, tabs: [] },
    contracts: testKitUi().contracts,
    // A kit root here is a compile error (`AppQueryKeys`); the runtime check is what is under test.
    ...(app ? { queryKeys: app as never } : {}),
  })
}

function refusal(build: () => unknown): QueryKeyRootCollisionError {
  try {
    build()
  } catch (error) {
    if (error instanceof QueryKeyRootCollisionError) return error
    throw error
  }
  throw new Error('the assembly was built')
}

const family = (root: string) => ({ all: [root] })

describe('a query-key root two sources declare', () => {
  it('between two units: refused, naming both, in order', () => {
    const error = refusal(() =>
      assemble([
        unit('alpha', { 'shared:x': family('shared:x') }),
        unit('beta', { 'shared:x': {} }),
      ])
    )
    expect(error.root).toBe('shared:x')
    expect([error.first, error.second]).toEqual(["the unit 'alpha'", "the unit 'beta'"])
    expect(error.message).toMatch(
      /'shared:x' is declared by the unit 'alpha' and by the unit 'beta'/
    )
  })

  it('a unit naming a kit root: refused, the kit named first', () => {
    const error = refusal(() => assemble([unit('alpha', { members: family('members') })]))
    expect([error.root, error.first, error.second]).toEqual([
      'members',
      'the kit',
      "the unit 'alpha'",
    ])
  })

  it('the app naming a kit root: refused', () => {
    const error = refusal(() => assemble([], { 'agent-run': {}, agentRuns: family('agent-run') }))
    expect([error.root, error.first]).toEqual(['agentRuns', 'the kit'])
  })

  it('the app and a unit on one root: refused, the app named first', () => {
    const error = refusal(() =>
      assemble([unit('alpha', { orders: family('orders') })], { orders: family('orders') })
    )
    expect([error.root, error.first, error.second]).toEqual([
      'orders',
      'the app (`createKitUi({ queryKeys })`)',
      "the unit 'alpha'",
    ])
  })

  it('distinct roots merge: the kit’s, then the app’s, then each unit’s', () => {
    const alpha = { 'alpha:a': family('alpha:a') }
    const beta = { 'beta:b': family('beta:b') }
    const app = { orders: family('orders') }
    const merged = assemble([unit('alpha', alpha), unit('beta', beta)], app).queryKeys as Record<
      string,
      unknown
    >
    expect(Object.keys(merged)).toEqual([...Object.keys(queryKeys), 'orders', 'alpha:a', 'beta:b'])
    expect(merged.orders).toBe(app.orders)
    expect(merged['alpha:a']).toBe(alpha['alpha:a'])
    expect(Object.isFrozen(merged)).toBe(true)
  })
})
