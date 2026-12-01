/**
 * The domain's query family, as the app merges it: its keys byte for byte (the leave page's cache
 * and the server's `entity.changed` nudge meet on the root), the same object in `kitUi.queryKeys`
 * with its own type, and the nudge invalidating the leave list and nothing of the kit's.
 */
import { EXAMPLE_HR_LEAVE_ENTITY } from '@rocketflare/shared/example-hr/index'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { exampleHrQueryKeys, leaveKeys } from '@/example-hr/ui/query-keys'
import { kitUi } from '@/ui/kit'
import { queryKeys } from '@/ui/lib/query-keys'
import { entityChanged, mountRealtime, nudge, resetRealtime } from '../../ui/helpers/realtime-nudge'

describe('example-hr’s query family', () => {
  afterEach(resetRealtime)

  it('pins its keys, byte for byte', () => {
    expect(EXAMPLE_HR_LEAVE_ENTITY).toBe('example-hr:leave-requests')
    expect(Object.keys(exampleHrQueryKeys)).toEqual(['example-hr:leave-requests'])
    expect(leaveKeys.all).toStrictEqual(['example-hr:leave-requests'])
    expect(leaveKeys.list(2)).toStrictEqual(['example-hr:leave-requests', 'list', 2])
  })

  it('is merged into the app’s query keys as its own object, with its own type', () => {
    expect(kitUi.queryKeys['example-hr:leave-requests']).toBe(leaveKeys)
    expectTypeOf(kitUi.queryKeys['example-hr:leave-requests']).toEqualTypeOf<typeof leaveKeys>()
  })

  it('is what the leave nudge invalidates, and nothing of the kit’s', async () => {
    const client = await mountRealtime()
    const cached = {
      leave: leaveKeys.list(1),
      members: queryKeys.members.list({}),
      home: queryKeys.home.summary,
      agentRuns: queryKeys.agentRuns.list({}),
    }
    expect(nudge(client, cached, entityChanged(EXAMPLE_HR_LEAVE_ENTITY))).toEqual(['leave'])
  })
})
