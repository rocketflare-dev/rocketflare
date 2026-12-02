/**
 * The API keys routes' conformance suite (`route:keys`, `@rocketflare/shared/routes/keys`).
 *
 * - K1 PROMISED: `listApiKeysRoute` answers the organisation's keys, which parse — prefixes, never
 *   a plaintext.
 * - K2 PROMISED: it refuses a request with no credentials.
 */
import { listApiKeysRoute } from '@rocketflare/shared/routes/keys'
import { it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, once, type RouteHost } from './host'

export const describeKeysRoutes = conformance(
  'route:keys',
  (host: RouteHost) => `route:keys over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('K1 keys.list: the keys parse', async () => {
      const res = await callAs(host, listApiKeysRoute, (await org()).owner, { query: { page: 1 } })
      await expectAnswer(host, listApiKeysRoute, res)
    })

    itRequiresSignIn(host, listApiKeysRoute)
  }
)
