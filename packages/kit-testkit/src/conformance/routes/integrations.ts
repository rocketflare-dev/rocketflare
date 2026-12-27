/**
 * The integrations routes' conformance suite (`route:integrations`,
 * `@rocketflare/kit-contracts/routes/integrations`). The host composes one integration of the
 * check's own ({@link CONFORMANCE_INTEGRATION}: an API-key integration an organisation or a person
 * may connect), so the routes have something to act on in an app that declares none.
 *
 * - N1 PROMISED: `getIntegrationOverviewRoute` and `listIntegrationConnectionsRoute` answer the
 *   owner what parses, and the integration is on the overview.
 * - N2 PROMISED: `updateIntegrationInstallationRoute` answers the owner what parses; a member gets
 *   its 403; an unknown integration is its 404; dark, its 404 `feature_disabled`.
 * - N3 PROMISED: `startIntegrationConnectionRoute` connects an API key (a connection, no
 *   credential in the answer); a member may not connect for the organisation (403) but may for
 *   themselves; a blank field is a 400; an unknown integration is its 404; dark, its 404.
 * - N4 PROMISED: `disconnectIntegrationConnectionRoute` keeps the row, `testIntegrationConnectionRoute`
 *   answers the state, `removeIntegrationConnectionRoute` answers 204; an unknown id is 404, and so
 *   is the organisation's connection to a member, who may not even read it (the default cells);
 *   dark, 404.
 * - N5 PROMISED: another organisation's owner cannot see, test, disconnect or remove it: 404.
 * - N6 PROMISED: dark, the overview and the list are 404 `feature_disabled`.
 * - N7 PROMISED: `listIntegrationMcpServersRoute` answers the owner every remote MCP server and a
 *   member only those they may use, each parsing; `startIntegrationMcpConnectionRoute` connects
 *   the owner's own account to a server with no sign-in (no request leaves the app), and is the
 *   404 of an absent server to a member who may not use it; dark, both are 404.
 * - N8 PROMISED: the management of a remote MCP server: `getIntegrationMcpPolicyRoute` and
 *   `listIntegrationMcpToolsRoute` answer the owner what parses; `updateIntegrationMcpPolicyRoute`
 *   takes "every tool asks first"; `updateIntegrationMcpToolsRoute` refuses a tool the server never listed
 *   (400); `refreshIntegrationMcpToolsRoute` with no connection is its 409;
 *   `updateIntegrationMcpServerRoute` renames it and moves its address (keeping its slug); a member
 *   gets the 403 of each change and of the tool list; an unknown server is the 404 of each; removal
 *   answers 204 and the server is gone; dark, each is 404.
 * - Adding a server, or moving its address, first asks whether anything answers there: the
 *   suite's servers answer through {@link withAnsweringServers}, so no request leaves the process.
 * - N9 PROMISED: `listIntegrationMcpMyToolsRoute`, `updateIntegrationMcpMyToolsRoute` and
 *   `resetIntegrationMcpMyToolsRoute` answer the owner of the connection what parses; a choice for a
 *   tool the server never listed is 400; another person, an unknown id and dark are 404.
 * - N10 PROMISED: the deliveries' list answers the owner what parses (an empty page for an
 *   integration that received none) and a member the same empty page; one delivery and its Replay
 *   are the declared 404 for an unknown id; dark, 404 `feature_disabled`.
 * - N11 PROMISED: the endpoints' list answers the owner what parses (none for an integration that
 *   made none) and a member the same empty list; rotating an unknown endpoint's secret is the
 *   declared 404; dark, 404 `feature_disabled`.
 * - N12 PROMISED: the outbound webhooks: the list and the delivery log answer the owner what parses
 *   (none declared by the check's integration, an empty log); a switch for a webhook the
 *   integration never declared, or an unknown integration, and a Replay of an unknown delivery are
 *   the declared 404; dark, each is 404 `feature_disabled`.
 * - Each route refuses a request with no credentials.
 */

import {
  addIntegrationMcpServerRoute,
  disconnectIntegrationConnectionRoute,
  getIntegrationDeliveryRoute,
  getIntegrationMcpPolicyRoute,
  getIntegrationOverviewRoute,
  listIntegrationConnectionsRoute,
  listIntegrationDeliveriesRoute,
  listIntegrationMcpMyToolsRoute,
  listIntegrationMcpServersRoute,
  listIntegrationMcpToolsRoute,
  listIntegrationOutboundDeliveriesRoute,
  listIntegrationOutboundRoute,
  listIntegrationWebhookEndpointsRoute,
  refreshIntegrationMcpToolsRoute,
  removeIntegrationConnectionRoute,
  removeIntegrationMcpServerRoute,
  replayIntegrationDeliveryRoute,
  replayIntegrationOutboundDeliveryRoute,
  resetIntegrationMcpMyToolsRoute,
  rotateIntegrationWebhookSecretRoute,
  startIntegrationConnectionRoute,
  startIntegrationMcpConnectionRoute,
  testIntegrationConnectionRoute,
  updateIntegrationInstallationRoute,
  updateIntegrationMcpMyToolsRoute,
  updateIntegrationMcpPolicyRoute,
  updateIntegrationMcpServerRoute,
  updateIntegrationMcpToolsRoute,
  updateIntegrationOutboundRoute,
  updateMyIntegrationToolsRoute,
} from '@rocketflare/kit-contracts/routes/integrations'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { apiKeyAuth, defineIntegration } from '@rocketflare/kit-integrations/define'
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

/** The id of the integration the host composes for these suites. */
export const CONFORMANCE_INTEGRATION = 'conformance-ledger'

const ledger = defineIntegration({
  id: CONFORMANCE_INTEGRATION,
  title: 'Conformance ledger',
  description: 'A fixture integration for the route suites.',
  hosts: ['api.conformance-ledger.example.com'],
  auth: [
    apiKeyAuth({ fields: [{ name: 'apiKey', label: 'API key', secret: true }], place: 'bearer' }),
  ],
  ownership: 'both',
  many: true,
})

/** The server plugin the route host installs: one integration, nothing else. */
export const conformanceIntegrationsPlugin = {
  shared: { id: 'conformance-integrations' },
  integrations: [ledger],
}

/** The host the suite's remote MCP servers are on. */
const MCP_HOST = 'mcp.conformance-ledger.example.com'

/**
 * Run `call` while the suite's MCP host answers every request with a 401, as a server that wants a
 * sign-in does: adding a server checks that something answers its address. Every other request goes
 * where it would have gone.
 */
async function withAnsweringServers<T>(call: () => Promise<T>): Promise<T> {
  const before = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    if (new URL(url).hostname === MCP_HOST) {
      return Promise.resolve(new Response(null, { status: 401 }))
    }
    return before(input, init)
  }) as typeof fetch
  try {
    return await call()
  } finally {
    globalThis.fetch = before
  }
}

const SECRET = 'conformance-secret-key'
const key = { method: 'api_key' as const, fields: { apiKey: SECRET } }

export const describeIntegrationsRoutes = conformance(
  'route:integrations',
  (host: RouteHost) => `route:integrations over ${host.name}`,
  host => {
    const org = once(async () => {
      const made = await host.organisation()
      const on = await callAs(host, updateIntegrationInstallationRoute, made.owner, {
        params: { integrationId: CONFORMANCE_INTEGRATION },
        body: { enabled: true },
      })
      await expectAnswer(host, updateIntegrationInstallationRoute, on)
      return made
    })
    /** A connection of the organisation, made by its owner: its id. */
    const connect = async (owner: 'org' | 'user' = 'org') => {
      const { owner: as } = await org()
      const res = await callAs(host, startIntegrationConnectionRoute, as, {
        params: { integrationId: CONFORMANCE_INTEGRATION },
        body: { ...key, owner },
      })
      const answer = (await expectAnswer(host, startIntegrationConnectionRoute, res)) as {
        kind: string
        connection: { id: string }
      }
      expect(answer.kind).toBe('connected')
      return answer.connection.id
    }
    const params = (id: string) => ({ params: { id } })
    const withIntegration = { params: { integrationId: CONFORMANCE_INTEGRATION } }

    it('N1 integrations.overview and connections: what the owner reads parses', async () => {
      const { owner } = await org()
      await connect()
      const overview = (await expectAnswer(
        host,
        getIntegrationOverviewRoute,
        await callAs(host, getIntegrationOverviewRoute, owner)
      )) as { items: { integration: { id: string } }[] }
      expect(overview.items.map(i => i.integration.id)).toContain(CONFORMANCE_INTEGRATION)
      await expectAnswer(
        host,
        listIntegrationConnectionsRoute,
        await callAs(host, listIntegrationConnectionsRoute, owner, { query: { owner: 'all' } })
      )
    })

    it('N2 integrations.update-installation: parses; 403 for a member; unknown is 404; dark is 404', async () => {
      const { owner, member } = await org()
      const body = { policy: { extraScopes: [] } }
      await expectAnswer(
        host,
        updateIntegrationInstallationRoute,
        await callAs(host, updateIntegrationInstallationRoute, owner, { ...withIntegration, body })
      )
      await expectRefusal(
        await callAs(host, updateIntegrationInstallationRoute, member, {
          ...withIntegration,
          body,
        }),
        declared(updateIntegrationInstallationRoute, 403)
      )
      await expectRefusal(
        await callAs(host, updateIntegrationInstallationRoute, owner, {
          params: { integrationId: 'no-such-integration' },
          body,
        }),
        declared(updateIntegrationInstallationRoute, 404, 'not_found')
      )
      await expectRefusal(
        await callAs(
          host,
          updateIntegrationInstallationRoute,
          owner,
          { ...withIntegration, body },
          { without: 'integrations' }
        ),
        declared(updateIntegrationInstallationRoute, 404, 'feature_disabled')
      )
    })

    it('N3 integrations.connect: an API key connects with no credential in the answer; 403, 400, 404 as declared', async () => {
      const { owner, member } = await org()
      const res = await callAs(host, startIntegrationConnectionRoute, owner, {
        ...withIntegration,
        body: { ...key, owner: 'org' },
      })
      const text = await res.clone().text()
      await expectAnswer(host, startIntegrationConnectionRoute, res)
      expect(text).not.toContain(SECRET)
      await expectRefusal(
        await callAs(host, startIntegrationConnectionRoute, member, {
          ...withIntegration,
          body: { ...key, owner: 'org' },
        }),
        declared(startIntegrationConnectionRoute, 403)
      )
      await expectAnswer(
        host,
        startIntegrationConnectionRoute,
        await callAs(host, startIntegrationConnectionRoute, member, {
          ...withIntegration,
          body: { ...key, owner: 'user' },
        })
      )
      const blank = await callAs(host, startIntegrationConnectionRoute, owner, {
        ...withIntegration,
        body: { method: 'api_key', owner: 'org', fields: { apiKey: ' ' } },
      })
      expect(blank.status).toBe(400)
      await expectRefusal(
        await callAs(host, startIntegrationConnectionRoute, owner, {
          params: { integrationId: 'no-such-integration' },
          body: { ...key, owner: 'org' },
        }),
        declared(startIntegrationConnectionRoute, 404, 'not_found')
      )
      await expectRefusal(
        await callAs(
          host,
          startIntegrationConnectionRoute,
          owner,
          { ...withIntegration, body: { ...key, owner: 'org' } },
          { without: 'integrations' }
        ),
        declared(startIntegrationConnectionRoute, 404, 'feature_disabled')
      )
    })

    it('N4 integrations.disconnect, test, remove: parse; 204; unknown and a member’s are 404; dark is 404', async () => {
      const { owner, member } = await org()
      const id = await connect()
      for (const route of [
        disconnectIntegrationConnectionRoute,
        testIntegrationConnectionRoute,
        removeIntegrationConnectionRoute,
      ]) {
        await expectRefusal(
          await callAs(host, route, member, params(id)),
          declared(route, 404, 'not_found')
        )
        await expectRefusal(
          await callAs(host, route, owner, params(NO_SUCH_ID)),
          declared(route, 404, 'not_found')
        )
        await expectRefusal(
          await callAs(host, route, owner, params(id), { without: 'integrations' }),
          declared(route, 404, 'feature_disabled')
        )
      }
      await expectAnswer(
        host,
        testIntegrationConnectionRoute,
        await callAs(host, testIntegrationConnectionRoute, owner, params(id))
      )
      const disconnected = (await expectAnswer(
        host,
        disconnectIntegrationConnectionRoute,
        await callAs(host, disconnectIntegrationConnectionRoute, owner, params(id))
      )) as { state: string }
      expect(disconnected.state).toBe('disconnected')
      await expectAnswer(
        host,
        removeIntegrationConnectionRoute,
        await callAs(host, removeIntegrationConnectionRoute, owner, params(id))
      )
    })

    it('N5 integrations: another organisation cannot see, test, disconnect or remove a connection, 404', async () => {
      const id = await connect()
      const other = await host.organisation()
      for (const route of [
        disconnectIntegrationConnectionRoute,
        testIntegrationConnectionRoute,
        removeIntegrationConnectionRoute,
      ]) {
        await expectRefusal(
          await callAs(host, route, other.owner, params(id)),
          declared(route, 404, 'not_found')
        )
      }
      const list = (await expectAnswer(
        host,
        listIntegrationConnectionsRoute,
        await callAs(host, listIntegrationConnectionsRoute, other.owner)
      )) as { items: { id: string }[] }
      expect(list.items.map(c => c.id)).not.toContain(id)
    })

    it('N6 integrations: dark, the overview and the list are 404 feature_disabled', async () => {
      const { owner } = await org()
      for (const route of [getIntegrationOverviewRoute, listIntegrationConnectionsRoute]) {
        await expectRefusal(
          await callAs(host, route, owner, {}, { without: 'integrations' }),
          declared(route, 404, 'feature_disabled')
        )
      }
    })

    it('N7 integrations.mcp: the servers list parses for the owner and a member; the owner connects their own account; a member who may not use it gets 404; dark is 404', async () => {
      const { owner, member } = await org()
      await expectAnswer(
        host,
        updateIntegrationMcpPolicyRoute,
        await callAs(host, updateIntegrationMcpPolicyRoute, owner, { body: { mcpServers: 'any' } })
      )
      const added = (await expectAnswer(
        host,
        addIntegrationMcpServerRoute,
        await withAnsweringServers(() =>
          callAs(host, addIntegrationMcpServerRoute, owner, {
            body: {
              slug: 'conformance',
              title: 'Conformance server',
              url: 'https://mcp.conformance-ledger.example.com/mcp',
              auth: { kind: 'none' },
              ownership: 'both',
            },
          })
        )
      )) as { id: string }
      const all = (await expectAnswer(
        host,
        listIntegrationMcpServersRoute,
        await callAs(host, listIntegrationMcpServersRoute, owner)
      )) as { items: { id: string }[] }
      expect(all.items.map(s => s.id)).toContain(added.id)
      // No tool is listed yet, so a member may use none of them.
      const mine = (await expectAnswer(
        host,
        listIntegrationMcpServersRoute,
        await callAs(host, listIntegrationMcpServersRoute, member)
      )) as { items: unknown[] }
      expect(mine.items).toEqual([])
      const connected = (await expectAnswer(
        host,
        startIntegrationMcpConnectionRoute,
        await callAs(host, startIntegrationMcpConnectionRoute, owner, {
          params: { id: added.id },
          body: { owner: 'user' },
        })
      )) as { kind: string }
      expect(connected.kind).toBe('connected')
      await expectRefusal(
        await callAs(host, startIntegrationMcpConnectionRoute, member, {
          params: { id: added.id },
          body: { owner: 'user' },
        }),
        declared(startIntegrationMcpConnectionRoute, 404, 'not_found')
      )
      await expectRefusal(
        await callAs(host, listIntegrationMcpServersRoute, owner, {}, { without: 'integrations' }),
        declared(listIntegrationMcpServersRoute, 404, 'feature_disabled')
      )
      await expectRefusal(
        await callAs(
          host,
          startIntegrationMcpConnectionRoute,
          owner,
          { params: { id: added.id }, body: { owner: 'user' } },
          { without: 'integrations' }
        ),
        declared(startIntegrationMcpConnectionRoute, 404, 'feature_disabled')
      )
    })

    it('N9 integrations.mcp own tools: the owner reads their own connection’s tools, and a choice for a tool the server never listed is 400; another person, an unknown id and a dark deployment are 404', async () => {
      const { owner, member } = await org()
      await expectAnswer(
        host,
        updateIntegrationMcpPolicyRoute,
        await callAs(host, updateIntegrationMcpPolicyRoute, owner, { body: { mcpServers: 'any' } })
      )
      const added = (await expectAnswer(
        host,
        addIntegrationMcpServerRoute,
        await withAnsweringServers(() =>
          callAs(host, addIntegrationMcpServerRoute, owner, {
            body: {
              slug: 'own-tools',
              title: 'Own tools server',
              url: 'https://mcp.conformance-ledger.example.com/own-tools',
              auth: { kind: 'none' },
              ownership: 'both',
            },
          })
        )
      )) as { id: string }
      await expectAnswer(
        host,
        startIntegrationMcpConnectionRoute,
        await callAs(host, startIntegrationMcpConnectionRoute, owner, {
          params: { id: added.id },
          body: { owner: 'user' },
        })
      )
      const connections = (await expectAnswer(
        host,
        listIntegrationConnectionsRoute,
        await callAs(host, listIntegrationConnectionsRoute, owner, {
          query: { owner: 'mine', integrationId: 'mcp' },
        })
      )) as { items: { id: string; mcpServerId: string | null }[] }
      const own = connections.items.find(c => c.mcpServerId === added.id)?.id as string
      expect(own).toBeTruthy()
      const mine = (await expectAnswer(
        host,
        listIntegrationMcpMyToolsRoute,
        await callAs(host, listIntegrationMcpMyToolsRoute, owner, params(own))
      )) as { connectionId: string; tools: unknown[] }
      expect(mine.connectionId).toBe(own)
      const unlisted = await callAs(host, updateIntegrationMcpMyToolsRoute, owner, {
        ...params(own),
        body: { tools: [{ name: 'never_listed', approval: 'off' }] },
      })
      expect(unlisted.status).toBe(400)
      await expectAnswer(
        host,
        resetIntegrationMcpMyToolsRoute,
        await callAs(host, resetIntegrationMcpMyToolsRoute, owner, params(own))
      )
      // The same for an integration the code declares: nobody without an account of theirs there.
      const declaredOwn = {
        params: { integrationId: CONFORMANCE_INTEGRATION },
        body: { tools: [{ name: 'x', approval: 'off' }] },
      }
      await expectRefusal(
        await callAs(host, updateMyIntegrationToolsRoute, member, declaredOwn),
        declared(updateMyIntegrationToolsRoute, 404, 'not_found')
      )
      await expectRefusal(
        await callAs(host, updateMyIntegrationToolsRoute, owner, declaredOwn, {
          without: 'integrations',
        }),
        declared(updateMyIntegrationToolsRoute, 404, 'feature_disabled')
      )
      const changes = [
        [listIntegrationMcpMyToolsRoute, {}],
        [updateIntegrationMcpMyToolsRoute, { body: { tools: [{ name: 'x', approval: 'off' }] } }],
        [resetIntegrationMcpMyToolsRoute, {}],
      ] as const
      for (const [route, extra] of changes) {
        // Another person's connection answers as an absent one.
        await expectRefusal(
          await callAs(host, route, member, { ...params(own), ...extra }),
          declared(route, 404, 'not_found')
        )
        await expectRefusal(
          await callAs(host, route, owner, { params: { id: NO_SUCH_ID }, ...extra }),
          declared(route, 404, 'not_found')
        )
        await expectRefusal(
          await callAs(
            host,
            route,
            owner,
            { ...params(own), ...extra },
            { without: 'integrations' }
          ),
          declared(route, 404, 'feature_disabled')
        )
      }
    })

    it('N8 integrations.mcp management: policy and tools parse; every tool asks first; edit renames and moves it; a member gets 403; unknown is 404; removal is 204; dark is 404', async () => {
      const { owner, member } = await org()
      await expectAnswer(
        host,
        updateIntegrationMcpPolicyRoute,
        await callAs(host, updateIntegrationMcpPolicyRoute, owner, { body: { mcpServers: 'any' } })
      )
      const policy = (await expectAnswer(
        host,
        getIntegrationMcpPolicyRoute,
        await callAs(host, getIntegrationMcpPolicyRoute, owner)
      )) as { mcpServers: string }
      expect(policy.mcpServers).toBe('any')
      const added = (await expectAnswer(
        host,
        addIntegrationMcpServerRoute,
        await withAnsweringServers(() =>
          callAs(host, addIntegrationMcpServerRoute, owner, {
            body: {
              slug: 'managed',
              title: 'Managed server',
              url: 'https://mcp.conformance-ledger.example.com/managed',
              auth: { kind: 'oauth2' },
              ownership: 'org',
            },
          })
        )
      )) as { id: string }
      const id = added.id
      const tools = (await expectAnswer(
        host,
        listIntegrationMcpToolsRoute,
        await callAs(host, listIntegrationMcpToolsRoute, owner, params(id))
      )) as { tools: unknown[] }
      expect(tools.tools).toEqual([])
      const asksFirst = (await expectAnswer(
        host,
        updateIntegrationMcpPolicyRoute,
        await callAs(host, updateIntegrationMcpPolicyRoute, owner, {
          body: { mcpServers: 'trusted_only' },
        })
      )) as { mcpServers: string }
      expect(asksFirst.mcpServers).toBe('trusted_only')
      // A tool the server never listed cannot be decided on.
      const unlisted = await callAs(host, updateIntegrationMcpToolsRoute, owner, {
        ...params(id),
        body: { tools: [{ name: 'never_listed', approval: 'allow' }] },
      })
      expect(unlisted.status).toBe(400)
      // Nothing is connected, so there is no one to ask for its tools.
      await expectRefusal(
        await callAs(host, refreshIntegrationMcpToolsRoute, owner, params(id)),
        declared(refreshIntegrationMcpToolsRoute, 409, 'not_connected')
      )
      // A new name keeps its slug; a new address is kept once something answers it.
      const renamed = (await expectAnswer(
        host,
        updateIntegrationMcpServerRoute,
        await callAs(host, updateIntegrationMcpServerRoute, owner, {
          ...params(id),
          body: { title: 'Managed server, renamed' },
        })
      )) as { title: string; slug: string }
      expect(renamed).toMatchObject({ title: 'Managed server, renamed', slug: 'managed' })
      const moved = (await expectAnswer(
        host,
        updateIntegrationMcpServerRoute,
        await withAnsweringServers(() =>
          callAs(host, updateIntegrationMcpServerRoute, owner, {
            ...params(id),
            body: { url: `https://${MCP_HOST}/moved` },
          })
        )
      )) as { url: string; slug: string }
      expect(moved).toMatchObject({ url: `https://${MCP_HOST}/moved`, slug: 'managed' })
      const changes = [
        [updateIntegrationMcpServerRoute, { body: { title: 'Not allowed' } }],
        [listIntegrationMcpToolsRoute, {}],
        [refreshIntegrationMcpToolsRoute, {}],
        [updateIntegrationMcpToolsRoute, { body: { tools: [{ name: 'x', approval: 'allow' }] } }],
        [removeIntegrationMcpServerRoute, {}],
      ] as const
      for (const [route, extra] of changes) {
        await expectRefusal(
          await callAs(host, route, member, { ...params(id), ...extra }),
          declared(route, 403)
        )
        await expectRefusal(
          await callAs(host, route, owner, { params: { id: NO_SUCH_ID }, ...extra }),
          declared(route, 404, 'not_found')
        )
        await expectRefusal(
          await callAs(
            host,
            route,
            owner,
            { ...params(id), ...extra },
            { without: 'integrations' }
          ),
          declared(route, 404, 'feature_disabled')
        )
      }
      await expectRefusal(
        await callAs(host, updateIntegrationMcpPolicyRoute, member, {
          body: { mcpServers: 'off' },
        }),
        declared(updateIntegrationMcpPolicyRoute, 403)
      )
      const removed = await callAs(host, removeIntegrationMcpServerRoute, owner, params(id))
      await expectAnswer(host, removeIntegrationMcpServerRoute, removed)
      await expectRefusal(
        await callAs(host, listIntegrationMcpToolsRoute, owner, params(id)),
        declared(listIntegrationMcpToolsRoute, 404, 'not_found')
      )
    })

    it('N10 integrations.webhooks: the list parses (empty for a member too); an unknown delivery is 404; dark is 404', async () => {
      const { owner, member } = await org()
      const query = { query: { integrationId: CONFORMANCE_INTEGRATION } }
      for (const who of [owner, member]) {
        const page = (await expectAnswer(
          host,
          listIntegrationDeliveriesRoute,
          await callAs(host, listIntegrationDeliveriesRoute, who, query)
        )) as { items: unknown[] }
        expect(page.items).toEqual([])
      }
      for (const route of [getIntegrationDeliveryRoute, replayIntegrationDeliveryRoute]) {
        await expectRefusal(
          await callAs(host, route, owner, params(NO_SUCH_ID)),
          declared(route, 404, 'not_found')
        )
        await expectRefusal(
          await callAs(host, route, owner, params(NO_SUCH_ID), { without: 'integrations' }),
          declared(route, 404, 'feature_disabled')
        )
      }
      await expectRefusal(
        await callAs(host, listIntegrationDeliveriesRoute, owner, query, {
          without: 'integrations',
        }),
        declared(listIntegrationDeliveriesRoute, 404, 'feature_disabled')
      )
    })

    it('N11 integrations.webhooks endpoints: the list parses (empty for a member too); an unknown endpoint is 404; dark is 404', async () => {
      const { owner, member } = await org()
      const query = { query: { integrationId: CONFORMANCE_INTEGRATION } }
      for (const who of [owner, member]) {
        const list = (await expectAnswer(
          host,
          listIntegrationWebhookEndpointsRoute,
          await callAs(host, listIntegrationWebhookEndpointsRoute, who, query)
        )) as { items: unknown[] }
        expect(list.items).toEqual([])
      }
      await expectRefusal(
        await callAs(host, rotateIntegrationWebhookSecretRoute, owner, {
          ...params(NO_SUCH_ID),
          body: { overlapMinutes: 60 },
        }),
        declared(rotateIntegrationWebhookSecretRoute, 404, 'not_found')
      )
      await expectRefusal(
        await callAs(
          host,
          rotateIntegrationWebhookSecretRoute,
          owner,
          { ...params(NO_SUCH_ID), body: { overlapMinutes: 60 } },
          { without: 'integrations' }
        ),
        declared(rotateIntegrationWebhookSecretRoute, 404, 'feature_disabled')
      )
      await expectRefusal(
        await callAs(host, listIntegrationWebhookEndpointsRoute, owner, query, {
          without: 'integrations',
        }),
        declared(listIntegrationWebhookEndpointsRoute, 404, 'feature_disabled')
      )
    })

    it('N12 integrations.outbound: the list and the log parse; an undeclared switch and an unknown delivery are 404; dark is 404', async () => {
      const { owner } = await org()
      const query = { query: { integrationId: CONFORMANCE_INTEGRATION } }
      const list = (await expectAnswer(
        host,
        listIntegrationOutboundRoute,
        await callAs(host, listIntegrationOutboundRoute, owner, query)
      )) as { items: unknown[] }
      expect(list.items).toEqual([])
      const log = (await expectAnswer(
        host,
        listIntegrationOutboundDeliveriesRoute,
        await callAs(host, listIntegrationOutboundDeliveriesRoute, owner, query)
      )) as { items: unknown[] }
      expect(log.items).toEqual([])
      const undeclared = {
        params: { integrationId: CONFORMANCE_INTEGRATION, key: 'never-declared' },
        body: { enabled: true },
      }
      await expectRefusal(
        await callAs(host, updateIntegrationOutboundRoute, owner, undeclared),
        declared(updateIntegrationOutboundRoute, 404, 'not_found')
      )
      await expectRefusal(
        await callAs(host, updateIntegrationOutboundRoute, owner, {
          params: { integrationId: 'no-such-integration', key: 'never-declared' },
          body: { enabled: true },
        }),
        declared(updateIntegrationOutboundRoute, 404, 'not_found')
      )
      await expectRefusal(
        await callAs(host, replayIntegrationOutboundDeliveryRoute, owner, params(NO_SUCH_ID)),
        declared(replayIntegrationOutboundDeliveryRoute, 404, 'not_found')
      )
      const dark = { without: 'integrations' as const }
      await expectRefusal(
        await callAs(host, listIntegrationOutboundRoute, owner, query, dark),
        declared(listIntegrationOutboundRoute, 404, 'feature_disabled')
      )
      await expectRefusal(
        await callAs(host, listIntegrationOutboundDeliveriesRoute, owner, query, dark),
        declared(listIntegrationOutboundDeliveriesRoute, 404, 'feature_disabled')
      )
      await expectRefusal(
        await callAs(host, updateIntegrationOutboundRoute, owner, undeclared, dark),
        declared(updateIntegrationOutboundRoute, 404, 'feature_disabled')
      )
      await expectRefusal(
        await callAs(host, replayIntegrationOutboundDeliveryRoute, owner, params(NO_SUCH_ID), dark),
        declared(replayIntegrationOutboundDeliveryRoute, 404, 'feature_disabled')
      )
    })

    const one = () => ({ params: { id: NO_SUCH_ID } })
    const integration = () => withIntegration
    itRequiresSignIn(host, getIntegrationOverviewRoute)
    itRequiresSignIn(host, listIntegrationConnectionsRoute)
    itRequiresSignIn(host, updateIntegrationInstallationRoute, () => ({
      ...integration(),
      body: { enabled: true },
    }))
    itRequiresSignIn(host, startIntegrationConnectionRoute, () => ({
      ...integration(),
      body: { method: 'none', owner: 'org' },
    }))
    itRequiresSignIn(host, disconnectIntegrationConnectionRoute, one)
    itRequiresSignIn(host, removeIntegrationConnectionRoute, one)
    itRequiresSignIn(host, testIntegrationConnectionRoute, one)
    itRequiresSignIn(host, listIntegrationDeliveriesRoute, () => ({
      query: { integrationId: CONFORMANCE_INTEGRATION },
    }))
    itRequiresSignIn(host, getIntegrationDeliveryRoute, one)
    itRequiresSignIn(host, replayIntegrationDeliveryRoute, one)
    itRequiresSignIn(host, listIntegrationWebhookEndpointsRoute, () => ({
      query: { integrationId: CONFORMANCE_INTEGRATION },
    }))
    itRequiresSignIn(host, rotateIntegrationWebhookSecretRoute, () => ({
      ...one(),
      body: { overlapMinutes: 60 },
    }))
    itRequiresSignIn(host, listIntegrationOutboundRoute, () => ({
      query: { integrationId: CONFORMANCE_INTEGRATION },
    }))
    itRequiresSignIn(host, updateIntegrationOutboundRoute, () => ({
      params: { integrationId: CONFORMANCE_INTEGRATION, key: 'never-declared' },
      body: { enabled: true },
    }))
    itRequiresSignIn(host, listIntegrationOutboundDeliveriesRoute, () => ({
      query: { integrationId: CONFORMANCE_INTEGRATION },
    }))
    itRequiresSignIn(host, replayIntegrationOutboundDeliveryRoute, one)
    itRequiresSignIn(host, listIntegrationMcpServersRoute)
    itRequiresSignIn(host, getIntegrationMcpPolicyRoute)
    itRequiresSignIn(host, listIntegrationMcpToolsRoute, one)
    itRequiresSignIn(host, listIntegrationMcpMyToolsRoute, one)
    itRequiresSignIn(host, updateIntegrationMcpMyToolsRoute, () => ({
      ...one(),
      body: { tools: [{ name: 'x', approval: 'off' }] },
    }))
    itRequiresSignIn(host, resetIntegrationMcpMyToolsRoute, one)
    itRequiresSignIn(host, updateIntegrationMcpServerRoute, () => ({
      ...one(),
      body: { title: 'x' },
    }))
    itRequiresSignIn(host, removeIntegrationMcpServerRoute, one)
    itRequiresSignIn(host, startIntegrationMcpConnectionRoute, () => ({
      ...one(),
      body: { owner: 'user' },
    }))
  },
  { unit: KIT_UNIT_IDS.integrations }
)
