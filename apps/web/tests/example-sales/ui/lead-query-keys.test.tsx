/**
 * The domain's query family, as the app merges it: its keys byte for byte (the leads page's cache,
 * the server's `entity.changed` nudge and the qualify run's subject meet on the root), the same
 * object in `kitUi.queryKeys` with its own type, and the nudge invalidating the leads list and
 * nothing of the kit's.
 */
import { EXAMPLE_SALES_LEADS_ENTITY } from '@rocketflare/shared/example-sales/index'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { exampleSalesQueryKeys, leadKeys } from '@/example-sales/ui/query-keys'
import { kitUi } from '@/ui/kit'
import { queryKeys } from '@/ui/lib/query-keys'
import { entityChanged, mountRealtime, nudge, resetRealtime } from '../../ui/helpers/realtime-nudge'

describe('example-sales’ query family', () => {
  afterEach(resetRealtime)

  it('pins its keys, byte for byte', () => {
    expect(EXAMPLE_SALES_LEADS_ENTITY).toBe('example-sales:leads')
    expect(Object.keys(exampleSalesQueryKeys)).toEqual(['example-sales:leads'])
    expect(leadKeys.all).toStrictEqual(['example-sales:leads'])
    expect(leadKeys.list(2)).toStrictEqual(['example-sales:leads', 'list', 2])
  })

  it('is merged into the app’s query keys as its own object, with its own type', () => {
    expect(kitUi.queryKeys['example-sales:leads']).toBe(leadKeys)
    expectTypeOf(kitUi.queryKeys['example-sales:leads']).toEqualTypeOf<typeof leadKeys>()
  })

  it('is what the leads nudge invalidates, and nothing of the kit’s', async () => {
    const client = await mountRealtime()
    const cached = {
      leads: leadKeys.list(1),
      members: queryKeys.members.list({}),
      home: queryKeys.home.summary,
      agentRuns: queryKeys.agentRuns.list({}),
    }
    expect(nudge(client, cached, entityChanged(EXAMPLE_SALES_LEADS_ENTITY))).toEqual(['leads'])
  })
})
