/**
 * The API keys routes' conformance suite (`route:keys`, `@rocketflare/kit-contracts/routes/keys`).
 *
 * - K1 PROMISED: `listApiKeysRoute` answers the keys, which parse.
 * - K2 PROMISED: `createApiKeyRoute` answers 201 with the plaintext; a member gets its 403.
 * - K3 PROMISED: `revokeApiKeyRoute` answers 204; an unknown id is its 404; a member its 403.
 * - K4 PROMISED: each refuses a request with no credentials.
 */
import {
  createApiKeyRoute,
  listApiKeysRoute,
  revokeApiKeyRoute,
} from '@rocketflare/kit-contracts/routes/keys'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
} from './host'

const body = { name: 'conformance', scopes: ['read' as const] }

export const describeKeysRoutes = conformance(
  'route:keys',
  (host: RouteHost) => `route:keys over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('K1 keys.list: the keys parse', async () => {
      const res = await callAs(host, listApiKeysRoute, (await org()).owner, { query: { page: 1 } })
      await expectAnswer(host, listApiKeysRoute, res)
    })

    it('K2 keys.create: 201 with the plaintext; a member is 403', async () => {
      const { owner, member } = await org()
      const res = await callAs(host, createApiKeyRoute, owner, { body })
      expect(await expectAnswer(host, createApiKeyRoute, res)).toHaveProperty('key')
      await expectRefusal(
        await callAs(host, createApiKeyRoute, member, { body }),
        declared(createApiKeyRoute, 403)
      )
    })

    it('K3 keys.revoke: 204; unknown is 404; a member is 403', async () => {
      const { owner, member } = await org()
      const created = (await (await callAs(host, createApiKeyRoute, owner, { body })).json()) as {
        id: string
      }
      const id = created.id
      await expectRefusal(
        await callAs(host, revokeApiKeyRoute, member, { params: { id } }),
        declared(revokeApiKeyRoute, 403)
      )
      await expectRefusal(
        await callAs(host, revokeApiKeyRoute, owner, { params: { id: NO_SUCH_ID } }),
        declared(revokeApiKeyRoute, 404)
      )
      await expectAnswer(
        host,
        revokeApiKeyRoute,
        await callAs(host, revokeApiKeyRoute, owner, { params: { id } })
      )
    })

    itRequiresSignIn(host, listApiKeysRoute)
    itRequiresSignIn(host, createApiKeyRoute, () => ({ body }))
    itRequiresSignIn(host, revokeApiKeyRoute, () => ({ params: { id: NO_SUCH_ID } }))
  },
  { unit: KIT_UNIT_IDS.core }
)
