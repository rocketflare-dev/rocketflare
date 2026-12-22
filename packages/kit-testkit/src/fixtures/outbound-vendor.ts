/**
 * A fixture integration with one outbound webhook, for a test of the whole path an event takes out
 * of the app: the kit's own `kit.agent-run.settled` event is emitted, the integrations unit hears it,
 * the `integrations.outbound` job runs the handler, and the handler posts a body signed with Standard
 * Webhooks to the address the organisation's admin entered (`client.baseUrl`, the URL exactly as
 * entered, path and query included).
 *
 * It arrives the way a real plugin does, as a `SharedPlugin` and a server half, spliced in with
 * `vi.mock` of the two barrels in a `// @vitest-isolate` file. Its id is its own: no plugin's or
 * example's key is borrowed. Imports only the declaration helpers, because it is imported from inside
 * `vi.mock` factories.
 */

import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { KIT_RUN_SETTLED_EVENT } from '@rocketflare/kit-contracts/registry/agents'
import { defineIntegration, noAuth, on } from '@rocketflare/kit-integrations/define'
import { standardWebhooks } from '@rocketflare/kit-integrations/standard-webhooks'

export const OUTBOUND_VENDOR_ID = 'outbound-vendor'
/** The key of its one webhook inside the integration. */
export const OUTBOUND_VENDOR_KEY = 'settled'
/** The kit event the webhook follows. */
/** A plain literal, never the registry's type, so its ledger row is the same in every app. */
export const OUTBOUND_VENDOR_EVENT: 'kit.agent-run.settled' = KIT_RUN_SETTLED_EVENT
/** The secret the fixture signs with (`whsec_` and the base64 of the key). */
export const OUTBOUND_VENDOR_SECRET = 'whsec_b3V0Ym91bmQtdmVuZG9yLXRlc3Qtc2VjcmV0LTAxMjM0NTY3'

export const outboundVendor = defineIntegration({
  id: OUTBOUND_VENDOR_ID,
  title: 'Outbound vendor',
  description: 'A fixture vendor that is sent a signed webhook at the address an admin enters.',
  hosts: [],
  baseUrl: { by: 'admin', label: 'Your webhook address' },
  auth: [noAuth],
  ownership: 'org',
  outbound: {
    [OUTBOUND_VENDOR_KEY]: on(
      OUTBOUND_VENDOR_EVENT,
      'When an agent run settles',
      async (event, ctx) => {
        const body = JSON.stringify({ id: event.id, type: event.name, data: event.payload })
        // The delivery id is the message id on every retry, so the target can deduplicate.
        const headers = await standardWebhooks.sign(
          OUTBOUND_VENDOR_SECRET,
          ctx.deliveryId,
          new Date(),
          body
        )
        // The address as the admin entered it: its path and query are the target's own.
        const address = ctx.client.baseUrl
        if (!address) throw new Error('no address')
        await ctx.client.fetch(address, {
          method: 'POST',
          body,
          headers: { 'content-type': 'application/json', ...headers },
        })
      },
      { target: 'admin' }
    ),
  },
})

export const outboundVendorShared: SharedPlugin = {
  id: OUTBOUND_VENDOR_ID,
  label: 'Outbound vendor (tests)',
}

export const outboundVendorServer = {
  shared: outboundVendorShared,
  integrations: [outboundVendor],
}

interface SharedBarrelLike {
  readonly sharedPlugins: readonly SharedPlugin[]
}
interface ServerBarrelLike {
  readonly serverPlugins: readonly unknown[]
}

export function withOutboundVendorShared<B extends SharedBarrelLike>(actual: B): B {
  const plugins = [...actual.sharedPlugins, outboundVendorShared]
  return { ...actual, SHARED_PLUGINS: plugins, sharedPlugins: plugins }
}

export function withOutboundVendorServer<B extends ServerBarrelLike>(actual: B): B {
  const plugins = [...actual.serverPlugins, outboundVendorServer]
  return { ...actual, SERVER_PLUGINS: plugins, serverPlugins: plugins }
}
