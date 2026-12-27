/**
 * The chat card an integration tool's `not_connected` answer shows: the service's mark and name, one
 * plain sentence, one Connect button. It starts the person's OWN connection (never the
 * organisation's) and brings them back to the same conversation; an API-key service opens its key
 * form in place. Where the organisation does not let people connect their own account the card says
 * to ask an administrator and has no button. Words: no sign-in protocol, no credential, no tool name.
 * A remote MCP server's tool names the server (`mcpServerId`): the card connects the person to it,
 * under the service's logo as the app keeps it (a `data:` URL, so nothing loads from the service).
 */
import {
  type IntegrationOverviewItem,
  integrationConnectCardValueSchema,
  MCP_INTEGRATION_ID,
} from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import {
  ACTION_LABELS,
  CALLBACK_ERROR_WORDS,
  type ConnectMethod,
  connectMethods,
  problemSentence,
  reconnectReason,
} from '../../display/integrations'
import { useAuth } from '../../hooks/useAuth'
import { useConnectIntegration, useIntegrationOverview } from '../../hooks/useIntegrations'
import {
  useConnectMcpServer,
  useIntegrationMcpServers,
  useMcpServerConnections,
} from '../../hooks/useMcpServers'
import { usePermissions } from '../../hooks/usePermissions'
import { instanceOf } from '../permissions/AbilityContext'
import type { ChatCardProps } from '../plugins/plugin-slots'
import { ApiKeyForm } from './ApiKeyForm'
import { ConnectMethodChoice } from './ConnectMethodChoice'
import { IntegrationMark, useRedirectOutcome } from './IntegrationCards'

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

function Frame({
  item,
  children,
}: {
  item: Pick<IntegrationOverviewItem['integration'], 'title' | 'iconUrl'>
  children: React.ReactNode
}) {
  return (
    <div
      className="surface-panel flex flex-wrap items-center gap-3 p-3"
      role="group"
      aria-label={item.title}
      data-testid="connect-integration-card"
    >
      <IntegrationMark title={item.title} iconUrl={item.iconUrl} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{item.title}</p>
        {children}
      </div>
    </div>
  )
}

export default function ConnectIntegrationCard(props: ChatCardProps) {
  const parsed = integrationConnectCardValueSchema.safeParse(props.value)
  if (!parsed.success) return null
  const { integrationId, mcpServerId } = parsed.data
  return mcpServerId ? (
    <ConnectMcpServer serverId={mcpServerId} conversationId={props.conversationId} />
  ) : (
    <ConnectDeclared integrationId={integrationId} conversationId={props.conversationId} />
  )
}

/**
 * A remote MCP server the organisation added (`kit:integrations`' tools): the server's name from
 * the servers the person may use, and Connect for their own account where the server takes one.
 * A server they may not use is not in their list, so it shows nothing.
 */
function ConnectMcpServer({
  serverId,
  conversationId,
}: {
  serverId: string
  conversationId: string | undefined
}) {
  const servers = useIntegrationMcpServers()
  const connect = useConnectMcpServer()
  const { can } = usePermissions()
  const { user } = useAuth()
  const [key, setKey] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  // Back from the service's sign-in: what it said, and the person's connections as they are now.
  const { outcome } = useRedirectOutcome()
  const mine = useMcpServerConnections('mine')

  const server = servers.data?.items.find(s => s.id === serverId)
  if (!server) return null
  const item = { title: server.title, iconUrl: server.logo }
  const connected =
    done ||
    (mine.data?.items ?? []).some(
      c => c.mcpServerId === serverId && c.state !== 'disconnected' && c.state !== 'needs_reconnect'
    )
  const failed = outcome.error
    ? (CALLBACK_ERROR_WORDS[outcome.error]?.text ??
      `${server.title} did not finish connecting. Try again in a moment.`)
    : null
  if (connected) {
    return (
      <Frame item={item}>
        <p className="text-sm text-muted">Connected. Ask again and I will use {server.title}.</p>
      </Frame>
    )
  }
  const mayConnect =
    server.ownership !== 'org' &&
    can(
      'manage',
      instanceOf('IntegrationConnection', {
        integrationId: MCP_INTEGRATION_ID,
        ownerType: 'user',
        ownerUserId: user?.id ?? null,
      })
    )
  if (!mayConnect) {
    return (
      <Frame item={item}>
        <p className="text-sm text-muted">
          {server.title} is not connected for you. Ask an administrator to set it up.
        </p>
      </Frame>
    )
  }

  async function start(apiKey?: string) {
    const answer = await connect.mutateAsync({
      serverId,
      body: {
        owner: 'user',
        ...(apiKey ? { apiKey } : {}),
        returnTo: chatReturnPath(conversationId),
      },
    })
    if (answer.kind === 'redirect') {
      const url = safeVendorUrl(answer.url)
      if (url) window.location.assign(url)
    } else setDone(true)
  }

  if (server.auth.kind === 'api_key' && key !== null) {
    return (
      <Frame item={item}>
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={event => {
            event.preventDefault()
            if (key.trim()) void start(key.trim())
          }}
        >
          <label className="sr-only" htmlFor={`mcp-key-${serverId}`}>
            API key
          </label>
          <input
            id={`mcp-key-${serverId}`}
            type="password"
            autoComplete="off"
            className="input input-bordered input-sm min-w-0 flex-1"
            placeholder="API key"
            value={key}
            onChange={event => setKey(event.target.value)}
          />
          <button
            type="submit"
            className="btn btn-sm btn-primary pointer-coarse:min-h-11"
            disabled={connect.isPending || !key.trim()}
          >
            Save
          </button>
        </form>
      </Frame>
    )
  }

  return (
    <Frame item={item}>
      <p className="text-sm text-muted" role={failed ? 'alert' : undefined}>
        {failed ?? `You have not connected ${server.title} yet.`}
      </p>
      <button
        type="button"
        className="btn btn-sm btn-primary mt-2 pointer-coarse:min-h-11"
        disabled={connect.isPending}
        onClick={() => (server.auth.kind === 'api_key' ? setKey('') : void start())}
      >
        {failed ? 'Try again' : 'Connect'}
      </button>
    </Frame>
  )
}

function ConnectDeclared({
  integrationId,
  conversationId,
}: {
  integrationId: string
  conversationId: string | undefined
}) {
  const overview = useIntegrationOverview()
  const connect = useConnectIntegration()
  const { can } = usePermissions()
  const { user } = useAuth()
  const [keyForm, setKeyForm] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [done, setDone] = useState(false)

  const found = overview.data?.items.find(i => i.integration.id === integrationId)
  if (!found) return null
  const { integration, installation } = found
  const item = integration

  const domains = installation?.policy.allowedDomains
  const again = found.myConnections.find(
    c => c.state === 'needs_reconnect' || reconnectReason(integration.title, c, domains) !== null
  )
  const connected = done || (!again && found.myConnections.some(c => c.state !== 'disconnected'))
  if (connected) {
    return (
      <Frame item={item}>
        <p className="text-sm text-muted">
          You connected {integration.title}. Ask again and I will carry on.
        </p>
      </Frame>
    )
  }

  const methods = connectMethods(integration, domains)
  const mayConnect =
    integration.available &&
    !found.needsSetting &&
    methods.length > 0 &&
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

  async function start(chosen?: ConnectMethod) {
    if (!chosen && methods.length > 1) return setChoosing(true)
    const method = chosen ?? methods[0]
    if (method === 'api_key') return setKeyForm(true)
    const body =
      method === 'oauth2'
        ? ({
            method: 'oauth2',
            owner: 'user',
            ...(again ? { connectionId: again.id } : {}),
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
      <p className="text-sm text-muted">
        {again
          ? (reconnectReason(integration.title, again, domains) ??
            problemSentence(integration.title, again.state, again.lastProblem?.code))
          : `You have not connected ${integration.title} yet.`}
      </p>
      <button
        type="button"
        className="btn btn-sm btn-primary mt-2 pointer-coarse:min-h-11"
        disabled={connect.isPending}
        onClick={() => void start()}
      >
        {again ? ACTION_LABELS.reconnect : ACTION_LABELS.connect}
      </button>
      <ConnectMethodChoice
        open={choosing}
        title={integration.title}
        methods={methods}
        onClose={() => setChoosing(false)}
        onChoose={method => {
          setChoosing(false)
          void start(method)
        }}
      />
      <ApiKeyForm
        open={keyForm}
        integration={integration}
        pending={connect.isPending}
        onClose={() => setKeyForm(false)}
        onSubmit={(fields, label) =>
          connect.mutate(
            {
              integrationId: integration.id,
              body: {
                method: 'api_key',
                owner: 'user',
                fields,
                label,
                ...(again ? { connectionId: again.id } : {}),
              },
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
