/**
 * My connections → AI tool connections: the ones the organisation lets this person link their own
 * account to. Nothing is shown when there are none, so a person with nothing to do sees nothing.
 */
import { MCP_TITLE } from '../../display/mcp'
import { useMyMcpServers } from '../../hooks/useManageableMcpServers'
import { McpServerCard } from './McpServerCard'

export function McpMyConnections({ returnTo }: { returnTo: string }) {
  const { servers } = useMyMcpServers()
  if (servers.length === 0) return null
  return (
    <section className="mt-8 space-y-3" aria-labelledby="my-ai-tools">
      <div>
        <h2 id="my-ai-tools" className="text-lg font-semibold">
          {MCP_TITLE}
        </h2>
        <p className="text-sm text-muted">
          Link your own account, so agents can use these when they act for you.
        </p>
      </div>
      <ul className="space-y-3">
        {servers.map(server => (
          <McpServerCard key={server.id} serverId={server.id} scope="mine" returnTo={returnTo} />
        ))}
      </ul>
    </section>
  )
}
