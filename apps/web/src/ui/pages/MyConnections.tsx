/**
 * My connections (user menu): the reader's own accounts at the services the organisation allows, and
 * at the AI tool connections it lets them link to, in a left nav like Settings, one card at a time.
 * Each person connects and turns off only their own; an organisation's accounts stay under Settings.
 */
import { MyConnectionsView } from '@rocketflare/kit-ui/components/integrations/MyConnectionsView'
import { PageHeader } from '@rocketflare/kit-ui/components/shared'
import { MY_CONNECTIONS_PATH } from './integrations-guards'

export default function MyConnections() {
  return (
    <div>
      <PageHeader
        title="My connections"
        description="Your own accounts at other services. Only you can see and change them."
      />
      <MyConnectionsView path={MY_CONNECTIONS_PATH} />
    </div>
  )
}
