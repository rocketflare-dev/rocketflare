/**
 * The domain's query family: its keys byte for byte (the leave page's cache and the server's
 * `entity.changed` nudge meet on the root, `EXAMPLE_HR_LEAVE_ENTITY`), and merged by a UI
 * assembly as the same object with its own type (`testKitUi` from the test kit). That the app's
 * nudge for a unit's root invalidates its family and nothing else is the kit's realtime test, over
 * every installed unit.
 */
import { EXAMPLE_HR_LEAVE_ENTITY } from '@rocketflare/kit-examples/example-hr/shared'
import { exampleHrUi } from '@rocketflare/kit-examples/example-hr/web/ui'
import {
  exampleHrQueryKeys,
  leaveKeys,
} from '@rocketflare/kit-examples/example-hr/web/ui/query-keys'
import { testKitUi } from '@rocketflare/kit-testkit/integration'
import { describe, expect, expectTypeOf, it } from 'vitest'

describe('example-hr’s query family', () => {
  it('pins its keys, byte for byte, on the entity the server nudges', () => {
    expect(EXAMPLE_HR_LEAVE_ENTITY).toBe('example-hr:leave-requests')
    expect(Object.keys(exampleHrQueryKeys)).toEqual([EXAMPLE_HR_LEAVE_ENTITY])
    expect(leaveKeys.all).toStrictEqual(['example-hr:leave-requests'])
    expect(leaveKeys.list(2)).toStrictEqual(['example-hr:leave-requests', 'list', 2])
  })

  it('is merged by an assembly as its own object, with its own type', () => {
    const kitUi = testKitUi({ units: [exampleHrUi] as const })
    expect(kitUi.queryKeys['example-hr:leave-requests']).toBe(leaveKeys)
    expectTypeOf(kitUi.queryKeys['example-hr:leave-requests']).toEqualTypeOf<typeof leaveKeys>()
  })
})
