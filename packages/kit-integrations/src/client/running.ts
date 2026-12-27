/**
 * The client a provider's tool builder is handed: it delegates to the connection resolved for the
 * running call (`tools.ts`), and refuses anywhere else, so building a list of tools (for a chat, or
 * for Settings) can never call the vendor.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { IntegrationClient } from '../define'
import { IntegrationError } from './errors'

/** The connection a running tool call resolved: what the provider's `client` delegates to. */
export const running = new AsyncLocalStorage<{ client: IntegrationClient }>()

export function delegating(integrationId: string): IntegrationClient {
  const current = () => {
    const store = running.getStore()
    if (!store) {
      throw new IntegrationError(
        'not_connected',
        `The ${integrationId} client a tool builder is handed works only while a tool's handler runs. An approvalCard asks for its own: toolCtx(ctx).integrations.client({ integration: '${integrationId}' })`
      )
    }
    return store.client
  }
  return {
    fetch: (input, init) => current().fetch(input, init),
    credentials: () => current().credentials(),
    sdk: factory => current().sdk(factory),
    get connection() {
      return current().connection
    },
    get actingAs() {
      return current().actingAs
    },
    get baseUrl() {
      return current().baseUrl
    },
    get environment() {
      return current().environment
    },
    settings: () => current().settings(),
  }
}
