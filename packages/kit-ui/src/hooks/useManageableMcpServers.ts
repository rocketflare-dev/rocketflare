/**
 * The AI tool connections the reader may manage, one per item in the settings sidebar, with the
 * organisation's rule over them. Who gets them is the feature flag plus the role matrix asked about
 * the reserved `mcp` integration (`update Integration`), never a role name, so an app that moves
 * that cell moves these screens with it. Nothing is read until the guard passes.
 */
import {
  DEFAULT_MCP_TOOLS_CACHE_MINUTES,
  type IntegrationConnection,
  type IntegrationMcpServer,
  type IntegrationMcpServerPolicy,
  MCP_INTEGRATION_ID,
  type McpToolsCacheMinutes,
} from '@rocketflare/kit-contracts/integrations'
import { instanceOf } from '../components/permissions/AbilityContext'
import { type CardStatus, cardStatus, needsAttention } from '../display/integrations'
import { useIntegrationMcpServers, useMcpPolicy, useMcpServerConnections } from './useMcpServers'
import { useNavGuard } from './useNavGuard'
import { usePermissions } from './usePermissions'

export interface ManageableMcpServer {
  server: IntegrationMcpServer
  /** The organisation's own connections to it. */
  connections: IntegrationConnection[]
  status: CardStatus
  attention: boolean
}

export function useManageableMcpServers(): {
  /** The reader may manage AI tool connections at all (the feature is on and the matrix says so). */
  open: boolean
  canCreate: boolean
  servers: ManageableMcpServer[]
  policy: IntegrationMcpServerPolicy
  /** How long each server's list of tools is kept. */
  toolsCacheMinutes: McpToolsCacheMinutes
  isLoading: boolean
} {
  const canAccess = useNavGuard()
  const { can } = usePermissions()
  const mcp = instanceOf('Integration', { integrationId: MCP_INTEGRATION_ID })
  const open = canAccess({ feature: 'integrations' }) && can('update', mcp)
  const servers = useIntegrationMcpServers(open)
  const connections = useMcpServerConnections('all', open)
  const policy = useMcpPolicy(open)
  const items = servers.data?.items ?? []
  const orgConnections = (connections.data?.items ?? []).filter(c => c.ownerType === 'org')
  return {
    open,
    canCreate: open && can('create', mcp),
    isLoading: open && (servers.isLoading || connections.isLoading || policy.isLoading),
    policy: policy.data?.mcpServers ?? 'off',
    toolsCacheMinutes: policy.data?.toolsCacheMinutes ?? DEFAULT_MCP_TOOLS_CACHE_MINUTES,
    servers: items.map(server => {
      const own = orgConnections.filter(c => c.mcpServerId === server.id)
      const status = cardStatus(own)
      return { server, connections: own, status, attention: needsAttention(status) }
    }),
  }
}

/**
 * The connections a person may link their own account to: the servers the organisation lets them
 * use (the server answers only those) that take a personal account. Read only with the feature on
 * and the matrix letting the reader see the reserved `mcp` integration.
 */
export function useMyMcpServers(): { servers: IntegrationMcpServer[]; isLoading: boolean } {
  const canAccess = useNavGuard()
  const { can } = usePermissions()
  const open =
    canAccess({ feature: 'integrations' }) &&
    can('read', instanceOf('Integration', { integrationId: MCP_INTEGRATION_ID }))
  const servers = useIntegrationMcpServers(open)
  return {
    isLoading: open && servers.isLoading,
    servers: (servers.data?.items ?? []).filter(s => s.ownership !== 'org'),
  }
}
