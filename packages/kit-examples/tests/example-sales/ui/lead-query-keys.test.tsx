/**
 * The domain's query family: its keys byte for byte (the leads page's cache and the server's
 * `entity.changed` nudge meet on the root, `EXAMPLE_SALES_LEADS_ENTITY`, also the qualify run’s subject type), and merged by a UI
 * assembly as the same object with its own type (`testKitUi` from the test kit). That the app's
 * nudge for a unit's root invalidates its family and nothing else is the kit's realtime test, over
 * every installed unit.
 */
import { EXAMPLE_SALES_LEADS_ENTITY } from '@rocketflare/kit-examples/example-sales/shared'
import { exampleSalesUi } from '@rocketflare/kit-examples/example-sales/web/ui'
import {
  exampleSalesQueryKeys,
  leadKeys,
} from '@rocketflare/kit-examples/example-sales/web/ui/query-keys'
import { testKitUi } from '@rocketflare/kit-testkit/integration'
import { describe, expect, expectTypeOf, it } from 'vitest'

describe('example-sales’ query family', () => {
  it('pins its keys, byte for byte, on the entity the server nudges', () => {
    expect(EXAMPLE_SALES_LEADS_ENTITY).toBe('example-sales:leads')
    expect(Object.keys(exampleSalesQueryKeys)).toEqual([EXAMPLE_SALES_LEADS_ENTITY])
    expect(leadKeys.all).toStrictEqual(['example-sales:leads'])
    expect(leadKeys.list(2, 25)).toStrictEqual(['example-sales:leads', 'list', 2, 25])
    expect(leadKeys.detail('x')).toStrictEqual(['example-sales:leads', 'detail', 'x'])
    expect(leadKeys.funnel()).toStrictEqual(['example-sales:leads', 'funnel'])
  })

  it('is merged by an assembly as its own object, with its own type', () => {
    const kitUi = testKitUi({ units: [exampleSalesUi] as const })
    expect(kitUi.queryKeys['example-sales:leads']).toBe(leadKeys)
    expectTypeOf(kitUi.queryKeys['example-sales:leads']).toEqualTypeOf<typeof leadKeys>()
  })
})
