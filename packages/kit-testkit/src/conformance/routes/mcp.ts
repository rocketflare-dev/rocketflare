/**
 * The MCP settings and connections routes' conformance suite (`route:mcp`,
 * `@rocketflare/kit-contracts/routes/mcp`).
 *
 * - C1 PROMISED: `getMcpSettingsRoute`, `updateMcpSettingsRoute` and `listMcpToolsRoute` answer an
 *   admin what parses; a member gets each one's 403; on a deployment that does not ship the server
 *   each is its declared 404 `feature_disabled`.
 * - C2 PROMISED: `listMcpConnectionsRoute` and `revokeAllMcpConnectionsRoute` answer an admin what
 *   parses; a member gets each one's 403; dark, each one's 404.
 * - C3 PROMISED: `revokeMcpConnectionRoute` answers 204; an unknown id is its 404; a member its
 *   403; dark, its 404 `feature_disabled`.
 * - C4 PROMISED: `listMyMcpConnectionsRoute` answers the reader's session their own;
 *   `revokeMyMcpConnectionRoute` answers 204, and an unknown id is its 404; an API key is each
 *   one's declared 403 `insufficient_scope`; dark, each one's 404 `feature_disabled`.
 * - C5 PROMISED: each refuses a request with no credentials.
 */

import type { AnyRouteContract } from '@rocketflare/kit-contracts/routes/contract'
import {
  getMcpSettingsRoute,
  listMcpConnectionsRoute,
  listMcpToolsRoute,
  listMyMcpConnectionsRoute,
  revokeAllMcpConnectionsRoute,
  revokeMcpConnectionRoute,
  revokeMyMcpConnectionRoute,
  updateMcpSettingsRoute,
} from '@rocketflare/kit-contracts/routes/mcp'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  type ContractCall,
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
  required,
} from './host'

const settings = { exposure: 'read_only' as const }

export const describeMcpRoutes = conformance(
  'route:mcp',
  (host: RouteHost) => `route:mcp over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const connection = async () =>
      required(host.seed.mcpConnection, 'seed.mcpConnection')(await org())

    /** The admin answer parses, a member is refused, and the dark deployment answers 404. */
    async function adminRoute([route, call]: [AnyRouteContract, ContractCall]) {
      const { owner, member } = await org()
      await expectAnswer(host, route, await callAs(host, route, owner, call))
      await expectRefusal(await callAs(host, route, member, call), declared(route, 403))
      await expectRefusal(
        await callAs(host, route, owner, call, { without: 'mcp' }),
        declared(route, 404, 'feature_disabled')
      )
    }

    it('C1 mcp.settings, update-settings, tools: parse; 403 for a member; dark is 404', async () => {
      await adminRoute([getMcpSettingsRoute, {}])
      await adminRoute([updateMcpSettingsRoute, { body: settings }])
      await adminRoute([listMcpToolsRoute, {}])
    })

    it('C2 mcp.connections, revoke-all: parse; 403 for a member; dark is 404', async () => {
      await adminRoute([listMcpConnectionsRoute, { query: { status: 'all' } }])
      await adminRoute([revokeAllMcpConnectionsRoute, {}])
    })

    it('C3 mcp.revoke-connection: 204; unknown is 404; 403 for a member; dark is 404', async () => {
      const { owner, member } = await org()
      const id = await connection()
      await expectRefusal(
        await callAs(host, revokeMcpConnectionRoute, member, { params: { id } }),
        declared(revokeMcpConnectionRoute, 403)
      )
      await expectRefusal(
        await callAs(host, revokeMcpConnectionRoute, owner, { params: { id } }, { without: 'mcp' }),
        declared(revokeMcpConnectionRoute, 404, 'feature_disabled')
      )
      await expectRefusal(
        await callAs(host, revokeMcpConnectionRoute, owner, { params: { id: NO_SUCH_ID } }),
        declared(revokeMcpConnectionRoute, 404, 'not_found')
      )
      await expectAnswer(
        host,
        revokeMcpConnectionRoute,
        await callAs(host, revokeMcpConnectionRoute, owner, { params: { id } })
      )
    })

    it('C4 mcp-connections: the reader’s own parse; revoked, 204; unknown 404; key 403; dark 404', async () => {
      const o = await org()
      const { owner } = required(o.sessions, 'organisation sessions')
      const id = await connection()
      await expectRefusal(
        await callAs(host, listMyMcpConnectionsRoute, o.owner),
        declared(listMyMcpConnectionsRoute, 403, 'insufficient_scope')
      )
      await expectRefusal(
        await callAs(host, revokeMyMcpConnectionRoute, o.owner, { params: { id } }),
        declared(revokeMyMcpConnectionRoute, 403, 'insufficient_scope')
      )
      for (const [route, call] of [
        [listMyMcpConnectionsRoute, {}],
        [revokeMyMcpConnectionRoute, { params: { id } }],
      ] as [AnyRouteContract, ContractCall][]) {
        await expectRefusal(
          await callAs(host, route, owner, call, { without: 'mcp' }),
          declared(route, 404, 'feature_disabled')
        )
      }
      const res = await callAs(host, listMyMcpConnectionsRoute, owner)
      const mine = (await expectAnswer(host, listMyMcpConnectionsRoute, res)) as {
        items: { id: string }[]
      }
      expect(mine.items.map(c => c.id)).toContain(id)
      await expectAnswer(
        host,
        revokeMyMcpConnectionRoute,
        await callAs(host, revokeMyMcpConnectionRoute, owner, { params: { id } })
      )
      await expectRefusal(
        await callAs(host, revokeMyMcpConnectionRoute, owner, { params: { id: NO_SUCH_ID } }),
        declared(revokeMyMcpConnectionRoute, 404, 'not_found')
      )
    })

    const one = () => ({ params: { id: NO_SUCH_ID } })
    itRequiresSignIn(host, getMcpSettingsRoute)
    itRequiresSignIn(host, updateMcpSettingsRoute, () => ({ body: settings }))
    itRequiresSignIn(host, listMcpToolsRoute)
    itRequiresSignIn(host, listMcpConnectionsRoute)
    itRequiresSignIn(host, revokeMcpConnectionRoute, one)
    itRequiresSignIn(host, revokeAllMcpConnectionsRoute)
    itRequiresSignIn(host, listMyMcpConnectionsRoute)
    itRequiresSignIn(host, revokeMyMcpConnectionRoute, one)
  },
  { unit: KIT_UNIT_IDS.mcp }
)
