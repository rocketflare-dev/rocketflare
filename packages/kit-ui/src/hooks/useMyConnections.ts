/**
 * The services a person may link their own account to, one item each in the My connections nav: the
 * declared integrations that take a personal account and the AI tool connections the organisation
 * lets them use, each with a dot when their account is not connected yet or needs reconnecting.
 * Read from the overview, the servers and the person's own connections, never a role name.
 */
import type { IntegrationMcpServer } from '@rocketflare/kit-contracts/integrations'
import { cardStatus, needsAttention, ownerOf, takesPersonalAccount } from '../display/integrations'
import { useAuth } from './useAuth'
import { useIntegrationOverview } from './useIntegrations'
import { useMyMcpServers } from './useManageableMcpServers'
import { useMcpServerConnections } from './useMcpServers'

export interface MyConnectionItem {
  /** The nav item and its `?tab=` value. */
  id: string
  kind: 'service' | 'ai-tool'
  title: string
  iconUrl: string | null
  /** The integration's id (a service) or the server's id (an AI tool connection). */
  refId: string
  /** The server's short name (an AI tool connection). */
  slug?: string
  /** Not connected yet, or stopped working: the person has something to do. */
  attention: boolean
}

export const myServiceTabId = (integrationId: string) => `service-${integrationId}`
export const myAiToolTabId = (slug: string) => `ai-tool-${slug}`

/** An account a person has not connected, or one that stopped working. Turned off on purpose is not. */
const toDo = (status: ReturnType<typeof cardStatus>) => status === 'none' || needsAttention(status)

export function useMyConnections(): {
  items: MyConnectionItem[]
  isLoading: boolean
  /** The first that needs attention, else the first. */
  landing: string | undefined
} {
  const { user } = useAuth()
  const overview = useIntegrationOverview()
  const mcp = useMyMcpServers()
  const mine = useMcpServerConnections('mine', mcp.servers.length > 0)
  const services: MyConnectionItem[] = (overview.data?.items ?? [])
    .filter(takesPersonalAccount)
    .map(item => ({
      id: myServiceTabId(item.integration.id),
      kind: 'service',
      title: item.integration.title,
      iconUrl: item.integration.iconUrl ?? null,
      refId: item.integration.id,
      attention:
        toDo(cardStatus(ownerOf(item, 'mine'))) ||
        ownerOf(item, 'mine').some(c => c.accountNotAllowed === true),
    }))
  const own = (server: IntegrationMcpServer) =>
    (mine.data?.items ?? []).filter(
      c => c.mcpServerId === server.id && c.ownerType === 'user' && c.ownerUserId === user?.id
    )
  const tools: MyConnectionItem[] = mcp.servers.map(server => ({
    id: myAiToolTabId(server.slug),
    kind: 'ai-tool',
    title: server.title,
    iconUrl: server.logo ?? null,
    refId: server.id,
    slug: server.slug,
    attention: toDo(cardStatus(own(server))),
  }))
  const items = [...services, ...tools]
  return {
    items,
    isLoading: overview.isLoading || mcp.isLoading || (mcp.servers.length > 0 && mine.isLoading),
    landing: (items.find(i => i.attention) ?? items[0])?.id,
  }
}
