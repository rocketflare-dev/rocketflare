/**
 * `/agents/runs`: every run the caller may see, across agents — the agent and status filters, and
 * `?awaiting=1`, the link the "waiting on you" button and badges point at.
 */

import { RunsTable } from '@rocketflare/kit-ui/components/agents/RunsTable'
import { PageHeader } from '@rocketflare/kit-ui/components/shared'
import { useAgentList } from '@rocketflare/kit-ui/hooks/useAgents'

export default function AllRunsPage() {
  const agents = useAgentList()
  const items = agents.data?.items ?? []
  const titleOf = (key: string) => items.find(a => a.key === key)?.title ?? key
  return (
    <div className="space-y-4">
      <PageHeader
        title="All runs"
        breadcrumbs={[{ label: 'Agents', to: '/agents' }, { label: 'All runs' }]}
      />
      <RunsTable titleOf={titleOf} />
    </div>
  )
}
