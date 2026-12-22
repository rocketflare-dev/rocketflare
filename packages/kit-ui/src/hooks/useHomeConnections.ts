/**
 * Home's "Connect your accounts": the reader's outstanding accounts from the one Home read, and the
 * button that starts one. Connect and Reconnect start the person's OWN connection and bring them
 * back to Home; an account that needs a key typed in is finished on My connections, which has the form.
 */
import type { HomeConnectItem } from '@rocketflare/kit-contracts/home'
import { useHomeSummary, useRefreshHome } from './useHome'
import { useConnectIntegration } from './useIntegrations'
import { useConnectMcpServer } from './useMcpServers'

/** The page the person comes back to after the service's own sign-in. */
export const HOME_RETURN_PATH = '/'

/** Only a web address is ever followed: the service's sign-in page. */
function webUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

/** The reader's accounts still to connect: none while Home is loading or when all are connected. */
export function useOutstandingConnections() {
  const { data } = useHomeSummary()
  return { items: data?.connections?.items ?? [], total: data?.connections?.total ?? 0 }
}

/** Whether Home can start this one itself, or the person finishes it on My connections. */
export function startsOnHome(item: Pick<HomeConnectItem, 'method'>): boolean {
  return item.method !== 'api_key'
}

export function useStartHomeConnection() {
  const connectDeclared = useConnectIntegration()
  const connectServer = useConnectMcpServer()
  const refresh = useRefreshHome()
  const pending = connectDeclared.isPending || connectServer.isPending

  async function start(item: HomeConnectItem): Promise<void> {
    const answer = item.mcpServerId
      ? await connectServer.mutateAsync({
          serverId: item.mcpServerId,
          body: {
            owner: 'user',
            ...(item.connectionId ? { connectionId: item.connectionId } : {}),
            returnTo: HOME_RETURN_PATH,
          },
        })
      : await connectDeclared.mutateAsync({
          integrationId: item.integrationId,
          body:
            item.method === 'oauth2'
              ? {
                  method: 'oauth2',
                  owner: 'user',
                  ...(item.connectionId ? { connectionId: item.connectionId } : {}),
                  returnTo: HOME_RETURN_PATH,
                }
              : { method: 'none', owner: 'user' },
        })
    if (answer.kind === 'redirect') {
      const url = webUrl(answer.url)
      if (url) window.location.assign(url)
    } else refresh()
  }

  return { start, pending, failed: connectDeclared.isError || connectServer.isError }
}
