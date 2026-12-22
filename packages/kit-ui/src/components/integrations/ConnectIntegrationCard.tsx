/**
 * The chat card an integration tool's `not_connected` answer shows: the service's mark and name, one
 * plain sentence, one Connect button. It starts the person's OWN connection (never the
 * organisation's) and brings them back to the same conversation; an API-key service opens its key
 * form in place. Where the organisation does not let people connect their own account the card says
 * to ask an administrator and has no button. Words: no sign-in protocol, no credential, no tool name.
 */
import {
  type IntegrationOverviewItem,
  integrationConnectCardValueSchema,
} from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import { useAuth } from '../../hooks/useAuth'
import { useConnectIntegration, useIntegrationOverview } from '../../hooks/useIntegrations'
import { usePermissions } from '../../hooks/usePermissions'
import { instanceOf } from '../permissions/AbilityContext'
import type { ChatCardProps } from '../plugins/plugin-slots'
import { ApiKeyForm } from './ApiKeyForm'
import { IntegrationMark } from './IntegrationCards'

/** The conversation's own path, so the sign-in brings the person back to it. Same-origin, relative. */
export function chatReturnPath(conversationId: string | undefined): string {
  return conversationId && /^[A-Za-z0-9-]+$/.test(conversationId)
    ? `/chat/${conversationId}`
    : '/chat'
}

function safeVendorUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

function Frame({ item, children }: { item: IntegrationOverviewItem; children: React.ReactNode }) {
  const { integration } = item
  return (
    <div
      className="surface-panel flex flex-wrap items-center gap-3 p-3"
      role="group"
      aria-label={integration.title}
      data-testid="connect-integration-card"
    >
      <IntegrationMark title={integration.title} iconUrl={integration.iconUrl} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{integration.title}</p>
        {children}
      </div>
    </div>
  )
}

export default function ConnectIntegrationCard({ value, conversationId }: ChatCardProps) {
  const parsed = integrationConnectCardValueSchema.safeParse(value)
  const integrationId = parsed.success ? parsed.data.integrationId : null
  const overview = useIntegrationOverview(integrationId !== null)
  const connect = useConnectIntegration()
  const { can } = usePermissions()
  const { user } = useAuth()
  const [keyForm, setKeyForm] = useState(false)
  const [done, setDone] = useState(false)

  const item = overview.data?.items.find(i => i.integration.id === integrationId)
  if (!item) return null
  const { integration, installation } = item

  const connected = done || item.myConnections.some(c => c.state !== 'disconnected')
  if (connected) {
    return (
      <Frame item={item}>
        <p className="text-sm text-muted">
          You connected {integration.title}. Ask again and I will carry on.
        </p>
      </Frame>
    )
  }

  const mayConnect =
    integration.available &&
    integration.ownership !== 'org' &&
    installation?.policy.allowUserConnections !== false &&
    can(
      'manage',
      instanceOf('IntegrationConnection', {
        integrationId: integration.id,
        ownerType: 'user',
        ownerUserId: user?.id ?? null,
      })
    )
  if (!mayConnect) {
    return (
      <Frame item={item}>
        <p className="text-sm text-muted">
          You have not connected {integration.title}, and your account cannot connect it yourself.
          Ask an administrator to set it up for you.
        </p>
      </Frame>
    )
  }

  const usesKey = !integration.auth.includes('oauth2') && integration.auth.includes('api_key')

  async function start() {
    if (usesKey) return setKeyForm(true)
    const body = integration.auth.includes('oauth2')
      ? ({
          method: 'oauth2',
          owner: 'user',
          returnTo: chatReturnPath(conversationId),
        } as const)
      : ({ method: 'none', owner: 'user' } as const)
    const answer = await connect.mutateAsync({ integrationId: integration.id, body })
    if (answer.kind === 'redirect') {
      const url = safeVendorUrl(answer.url)
      if (url) window.location.assign(url)
    } else setDone(true)
  }

  return (
    <Frame item={item}>
      <p className="text-sm text-muted">You have not connected {integration.title} yet.</p>
      <button
        type="button"
        className="btn btn-sm btn-primary mt-2 pointer-coarse:min-h-11"
        disabled={connect.isPending}
        onClick={() => void start()}
      >
        Connect
      </button>
      <ApiKeyForm
        open={keyForm}
        integration={integration}
        pending={connect.isPending}
        onClose={() => setKeyForm(false)}
        onSubmit={(fields, label) =>
          connect.mutate(
            {
              integrationId: integration.id,
              body: { method: 'api_key', owner: 'user', fields, label },
            },
            {
              onSuccess: () => {
                setKeyForm(false)
                setDone(true)
              },
            }
          )
        }
      />
    </Frame>
  )
}
