/**
 * The query-key TYPES (checked by `pnpm typecheck`; the runtime cases only keep vitest happy): the
 * kit's `queryKeys` is its own families and nothing else; the merged `kitUi.queryKeys` keeps every
 * kit family's and every unit's exact type, a plugin's and a domain's (`defineDomainUi` keeps it);
 * a family nobody declares is a compile error rather than `unknown`; and the app's own families
 * are typed, a kit root among them refused. A unit's own test pins its family in the app's merge.
 */

import { defineDomainUi } from '@rocketflare/kit-sdk/ui-wiring'
import { createKitUi, type KitUiUnit } from '@rocketflare/kit-ui/kit-ui'
import { KIT_NAV, SETTINGS_GUARD } from '@rocketflare/kit-ui/navigation/kit-nav'
import { testKitUi } from '@testkit/integration'
import { describe, expectTypeOf, it } from 'vitest'
import { kitUi } from '@/ui/kit'
import { type AppUiUnit, uiUnits } from '@/units/ui'
import type { UnitQueryKeys } from '../../../../packages/kit-ui/src/api/query-key-merge'
import { type KitQueryKeys, queryKeys } from '../../../../packages/kit-ui/src/api/query-keys'

const assembly = {
  nav: [{ items: [KIT_NAV.home] }],
  quickLinks: [],
  settings: { guard: SETTINGS_GUARD, tabs: [] },
  contracts: testKitUi().contracts,
}

const orderKeys = { all: ['orders:order'] as const, detail: (id: string) => ['orders:order', id] }
const plugin = {
  id: 'orders',
  shared: { id: 'orders' },
  routes: [],
  queryKeys: { 'orders:order': orderKeys },
} as const satisfies KitUiUnit
const leaveKeys = { all: ['hr:leave'] as const }
const domain = defineDomainUi({
  id: 'hr',
  shared: { id: 'hr', label: 'HR' },
  routes: [],
  queryKeys: { 'hr:leave': leaveKeys },
})
const silent = defineDomainUi({ id: 'quiet', shared: { id: 'quiet', label: 'Quiet' }, routes: [] })
const fixture = createKitUi({ ...assembly, units: [plugin, domain, silent] })

describe('the kit’s query keys, typed', () => {
  it('are the kit’s families only', () => {
    expectTypeOf(queryKeys).toEqualTypeOf<KitQueryKeys>()
    expectTypeOf(queryKeys.agentRuns.all).toEqualTypeOf<readonly ['agent-run']>()
    // @ts-expect-error a unit's family is not the kit's
    void queryKeys['orders:order']
  })
})

describe('the merged query keys, typed', () => {
  it('keeps a kit family’s exact type', () => {
    expectTypeOf(kitUi.queryKeys.agentRuns.all).toEqualTypeOf<readonly ['agent-run']>()
    expectTypeOf(kitUi.queryKeys.members.list).returns.toEqualTypeOf<
      readonly ['members', 'list', object]
    >()
  })

  it('carries every installed unit’s family type in the app’s merge', () => {
    // Each installed unit's declared families, as the units list types them (unknown when none).
    type Installed = UnitQueryKeys<readonly AppUiUnit[]>
    expectTypeOf(uiUnits).toEqualTypeOf<readonly AppUiUnit[]>()
    expectTypeOf<typeof kitUi.queryKeys extends Installed ? true : false>().toEqualTypeOf<true>()
  })

  it('keeps a unit’s family exactly as the unit declared it, a plugin’s and a domain’s', () => {
    expectTypeOf(fixture.queryKeys['orders:order']).toEqualTypeOf<typeof orderKeys>()
    expectTypeOf(fixture.queryKeys['hr:leave']).toEqualTypeOf<typeof leaveKeys>()
    expectTypeOf(domain.queryKeys).toEqualTypeOf<{ readonly 'hr:leave': typeof leaveKeys }>()
  })

  it('refuses a family nobody declares, in the app’s merge and a fixture’s', () => {
    expectTypeOf<
      string extends keyof typeof kitUi.queryKeys ? 'open' : 'closed'
    >().toEqualTypeOf<'closed'>()
    // @ts-expect-error not a family of the kit or of any unit
    void kitUi.queryKeys['nope:missing']
    // @ts-expect-error not a kit family
    void kitUi.queryKeys.notAFamily
    // @ts-expect-error the domain without families contributes none
    void fixture.queryKeys['quiet:x']
  })
})

describe('the app’s own families (`createKitUi({ queryKeys })`), typed', () => {
  it('are typed beside the kit’s, unprefixed roots allowed', () => {
    const app = createKitUi({
      ...assembly,
      units: [] as const,
      queryKeys: { invoices: { all: ['invoices'] as const } },
    })
    expectTypeOf(app.queryKeys.invoices.all).toEqualTypeOf<readonly ['invoices']>()
    expectTypeOf(app.queryKeys.members.all).toEqualTypeOf<readonly ['members']>()
    // @ts-expect-error still not a family
    void app.queryKeys.receipts
  })

  it('may not name a kit root: a compile error, before the assembly refuses it', () => {
    const build = () =>
      createKitUi({
        ...assembly,
        units: [] as const,
        // @ts-expect-error `members` is the kit's root
        queryKeys: { members: { all: ['members'] } },
      })
    expectTypeOf(build).toBeFunction()
  })
})
