/**
 * My connections: the person's own accounts, as Settings is laid out. A left nav (`URLSectionNav`,
 * in `?tab=`) lists every service they may connect, each with its logo or letter tile and a dot when
 * it still needs connecting; opening one shows only its card. "Services" and "AI tools" are the
 * groups, so an item keeps its place when it is connected and the dot alone says what is left to do.
 * `/my-connections` opens the first item with a dot, else the first. A sign-in brings the person back
 * to the item they started from.
 */
import { LinkIcon } from '@heroicons/react/24/outline'
import { MCP_TITLE } from '../../display/mcp'
import { useIntegrationMcpServers } from '../../hooks/useMcpServers'
import { type MyConnectionItem, useMyConnections } from '../../hooks/useMyConnections'
import {
  EmptyState,
  groupTabs,
  SectionPanelSkeleton,
  type TabConfig,
  URLSectionNav,
} from '../shared'
import { IntegrationCards, IntegrationMark, Outcome, useRedirectOutcome } from './IntegrationCards'
import { McpServerCard } from './McpServerCard'

function AiToolCard({ item, returnTo }: { item: MyConnectionItem; returnTo: string }) {
  const { outcome, dismiss } = useRedirectOutcome()
  const servers = useIntegrationMcpServers()
  const title = servers.data?.items.find(s => s.id === item.refId)?.title ?? 'The account'
  return (
    <div className="space-y-4">
      <Outcome
        connectedName={outcome.connected ? title : null}
        error={outcome.error}
        onDismiss={dismiss}
      />
      <ul className="space-y-3">
        <McpServerCard serverId={item.refId} scope="mine" returnTo={returnTo} />
      </ul>
    </div>
  )
}

export function MyConnectionsView({ path }: { path: string }) {
  const { items, isLoading, landing } = useMyConnections()
  if (isLoading) return <SectionPanelSkeleton rows={3} />
  if (items.length === 0) {
    return (
      <EmptyState
        icon={LinkIcon}
        message="Nothing to connect yet"
        description="When your administrator allows it, the accounts you can connect appear here."
      />
    )
  }
  const tabs: (TabConfig & { group: string })[] = items.map(item => {
    const returnTo = `${path}?tab=${encodeURIComponent(item.id)}`
    return {
      id: item.id,
      label: item.title,
      icon: <IntegrationMark title={item.title} iconUrl={item.iconUrl} small />,
      badge: item.attention ? (
        <>
          <span className="sr-only">, needs connecting</span>
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
        </>
      ) : undefined,
      content:
        item.kind === 'service' ? (
          <IntegrationCards scope="mine" only={item.refId} returnTo={returnTo} />
        ) : (
          <AiToolCard item={item} returnTo={returnTo} />
        ),
      group: item.kind === 'service' ? 'Services' : MCP_TITLE,
    }
  })
  return (
    <URLSectionNav
      label="My connections sections"
      defaultTab={landing}
      groups={groupTabs(tabs, 'Services')}
    />
  )
}
