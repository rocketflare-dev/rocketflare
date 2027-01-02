/**
 * Route pin, `/auth` (`route:auth`): the request unlinking a provider sends, byte for byte
 * (`helpers/hook-pins.tsx`). The sign-in hooks' requests are checked by the pages' own tests.
 */

import { describe, expect, it } from 'vitest'
import { useUnlinkProvider } from '../../src/hooks/useProfile'
import { mutate, pinHook, recordRequests, sentPins } from './helpers/hook-pins'

describe('route pins: /auth', () => {
  it('unlink: DELETE /auth/providers/:provider, encoded', async () => {
    const sent = recordRequests(() => new Response(null, { status: 204 }))
    const { result } = pinHook(() => useUnlinkProvider())
    await mutate(result.current, 'acme.sso')
    expect(await sentPins(sent)).toEqual(['DELETE /auth/providers/acme.sso'])
  })
})
