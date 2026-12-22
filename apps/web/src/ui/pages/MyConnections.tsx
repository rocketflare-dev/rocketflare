/**
 * My connections (user menu): the reader's own accounts at the services the organisation allows, and
 * at the AI tool connections it lets them link to. Each person connects and turns off only their
 * own; an organisation's accounts stay under Settings.
 */
import { IntegrationCards } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import { McpMyConnections } from '@rocketflare/kit-ui/components/integrations/McpMyConnections'
import { PageHeader } from '@rocketflare/kit-ui/components/shared'
import { useMyMcpServers } from '@rocketflare/kit-ui/hooks/useManageableMcpServers'
import { MY_CONNECTIONS_PATH } from './integrations-guards'

export default function MyConnections() {
  const { servers } = useMyMcpServers()
  return (
    <div className="max-w-3xl">
      <PageHeader
        title="My connections"
        description="Your own accounts at other services. Only you can see and change them."
      />
      <IntegrationCards
        scope="mine"
        returnTo={MY_CONNECTIONS_PATH}
        hideWhenEmpty={servers.length > 0}
      />
      <McpMyConnections returnTo={MY_CONNECTIONS_PATH} />
    </div>
  )
}
