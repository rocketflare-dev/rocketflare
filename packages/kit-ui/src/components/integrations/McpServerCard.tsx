/**
 * One AI tool connection (a remote MCP server), as the same card an integration is: its header (the
 * service's logo, its name, "AI tool connection · <its host>"), ONE plain status, the one button
 * that fixes it, an inline answer to "Test connection", then "Turn off". The logo is the one the app
 * keeps (a `data:` URL), so the page loads nothing from the service; without one it is a letter. In
 * Settings (`scope="org"`) an admin also chooses, tool by tool, whether agents may use it without
 * asking, only after a person approves, or not at all (`McpToolPicker`), may edit it in place (`EditMcpServerForm`) and may remove it; in My connections (`scope="mine"`) a person links
 * their own account where the organisation allows it, and chooses for its tools (the same picker,
 * `connectionId`); one the organisation turned off stays off. What a person may do comes from `can()` over
 * the role matrix (the reserved `mcp` integration), never a role name; the words are
 * `display/mcp.ts` and `display/integrations.ts`. The address, the short name and the service's own
 * errors are "Technical details". Under the header the card is in tabs, Tools and Details, as an
 * integration with tools is; with no tools to choose, the details stand alone.
 */
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import {
  type IntegrationConnection,
  type IntegrationMcpServer,
  MCP_INTEGRATION_ID,
} from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import {
  ACTION_LABELS,
  cardStatus,
  checkedSentence,
  connectionToAct,
  mainAction,
  problemSentence,
  statusLabel,
  TESTING_LABEL,
  TURN_OFF_LABEL,
} from '../../display/integrations'
import {
  connectionKindLine,
  MCP_AUTH_CHOICES,
  MCP_OWNERSHIP_CHOICES,
  notAllowedSentence,
  offeredSentence,
} from '../../display/mcp'
import { useAuth } from '../../hooks/useAuth'
import {
  useTestIntegrationConnection,
  useTurnOffIntegrationConnection,
} from '../../hooks/useIntegrations'
import {
  useConnectMcpServer,
  useIntegrationMcpServers,
  useMcpPolicy,
  useMcpServerConnections,
  useRemoveMcpServer,
  useUpdateMcpServer,
} from '../../hooks/useMcpServers'
import { usePermissions } from '../../hooks/usePermissions'
import { instanceOf } from '../permissions/AbilityContext'
import { ConfirmModal, Modal, SectionPanelSkeleton, URLTabs } from '../shared'
import {
  CardHeader,
  CardSection,
  Fact,
  FactGroup,
  Facts,
  NothingConnected,
  OnOffStrip,
  TechnicalDetails,
} from './CardSection'
import { EditMcpServerForm } from './EditMcpServerForm'
import {
  ConnectionFacts,
  IntegrationMark,
  StatusBadge,
  safeVendorUrl,
  TestOutcome,
  type TestResult,
} from './IntegrationCards'
import { McpToolPicker } from './McpToolPicker'
import { ShareOrganisationAccount } from './ShareOrganisationAccount'

/** A key goes in once, here, and is never shown again. */
function KeyModal({
  open,
  title,
  pending,
  onClose,
  onSubmit,
}: {
  open: boolean
  title: string
  pending: boolean
  onClose: () => void
  onSubmit: (key: string) => void | Promise<void>
}) {
  const [key, setKey] = useState('')
  const close = () => {
    setKey('')
    onClose()
  }
  return (
    <Modal
      open={open}
      onClose={close}
      dismissable={!pending}
      title={`Connect ${title}`}
      description="We keep the key safe and never show it again."
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={pending}>
            Cancel
          </button>
          <button
            type="submit"
            form="mcp-key-form"
            className="btn btn-primary"
            disabled={!key.trim() || pending}
          >
            Connect
          </button>
        </>
      }
    >
      <form
        id="mcp-key-form"
        className="flex flex-col gap-1"
        onSubmit={e => {
          e.preventDefault()
          if (key.trim()) void Promise.resolve(onSubmit(key.trim())).then(() => setKey(''))
        }}
      >
        <label htmlFor="mcp-key-input" className="text-sm font-medium">
          Key
        </label>
        <input
          id="mcp-key-input"
          className="input input-bordered w-full"
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          // biome-ignore lint/a11y/noAutofocus: the form just opened, and its one field is the point
          autoFocus
          value={key}
          onChange={e => setKey(e.target.value)}
        />
      </form>
    </Modal>
  )
}

export function McpServerCard({
  serverId,
  scope,
  returnTo,
}: {
  serverId: string
  scope: 'org' | 'mine'
  returnTo: string
}) {
  const { can } = usePermissions()
  const { user } = useAuth()
  const servers = useIntegrationMcpServers()
  const connectionsQuery = useMcpServerConnections(scope === 'org' ? 'all' : 'mine')
  const policy = useMcpPolicy()
  const connect = useConnectMcpServer()
  const test = useTestIntegrationConnection()
  const turnOff = useTurnOffIntegrationConnection()
  const remove = useRemoveMcpServer()
  const edit = useUpdateMcpServer(serverId, { showErrorToast: true })
  const [keyFor, setKeyFor] = useState<{ connectionId?: string; as?: 'org' | 'user' } | null>(null)
  const [confirming, setConfirming] = useState<'off' | 'remove' | null>(null)
  const [result, setResult] = useState<TestResult | null>(null)
  const [editing, setEditing] = useState(false)

  const server = servers.data?.items.find(s => s.id === serverId)
  if (servers.isLoading || connectionsQuery.isLoading || policy.isLoading) {
    return <SectionPanelSkeleton rows={3} />
  }
  if (!server) return null

  const owner = scope === 'org' ? 'org' : 'user'
  const stored = (connectionsQuery.data?.items ?? []).filter(
    c =>
      c.mcpServerId === server.id &&
      c.ownerType === owner &&
      (owner === 'org' || c.ownerUserId === (user?.id ?? null))
  )
  const connections = result
    ? stored.map(c => (c.id === result.connectionId ? { ...c, state: result.state } : c))
    : stored
  const status = cardStatus(connections)
  const rule = policy.data?.mcpServers ?? 'off'
  // Usable while the organisation's setting is on; each tool's own choice says how.
  const admitted = rule !== 'off'
  const allowedHere = server.ownership === 'both' || server.ownership === owner
  const mayManage = can(
    'manage',
    instanceOf('IntegrationConnection', {
      integrationId: MCP_INTEGRATION_ID,
      ownerType: owner,
      ownerUserId: owner === 'user' ? (user?.id ?? null) : null,
    })
  )
  const mcp = instanceOf('Integration', { integrationId: MCP_INTEGRATION_ID })
  const mayConfigure = scope === 'org' && can('update', mcp)
  const mayRemove = scope === 'org' && can('delete', mcp)
  const busy = connect.isPending || test.isPending || turnOff.isPending || remove.isPending
  const action = mainAction(status)
  const target = connectionToAct(connections, status)
  const live = connections.filter(c => c.state !== 'disconnected')
  const ready = admitted && allowedHere && mayManage
  const failed = result !== null && result.state !== 'healthy'
  const checkedAt =
    result?.checkedAt ??
    connections.reduce<Date | null>((latest, c) => {
      const at = c.healthCheckedAt
      return at && (!latest || at > latest) ? at : latest
    }, null)
  const checked = status === 'none' || status === 'disconnected' ? null : checkedSentence(checkedAt)
  const problem = status === 'none' ? null : problemSentence(server.title, status)
  const broken = status === 'needs_reconnect' || status === 'degraded' || status === 'error'
  const showProblem = !admitted ? false : !(failed && connections.length === 1)
  // A server where each person connects their own account: the admin who added it connects theirs
  // here too, so they can test it and load its tools without leaving the page.
  const ownOnly = scope === 'org' && server.ownership === 'user'
  const mine = ownOnly
    ? (connectionsQuery.data?.items ?? []).filter(
        c =>
          c.mcpServerId === server.id &&
          c.ownerType === 'user' &&
          c.ownerUserId === (user?.id ?? null) &&
          c.state !== 'disconnected'
      )
    : []
  const mayManageOwn =
    ownOnly &&
    can(
      'manage',
      instanceOf('IntegrationConnection', {
        integrationId: MCP_INTEGRATION_ID,
        ownerType: 'user',
        ownerUserId: user?.id ?? null,
      })
    )

  async function start(connectionId?: string, apiKey?: string, as: 'org' | 'user' = owner) {
    setResult(null)
    const answer = await connect.mutateAsync({
      serverId: (server as IntegrationMcpServer).id,
      body: {
        owner: as,
        ...(connectionId ? { connectionId } : {}),
        ...(apiKey ? { apiKey } : {}),
        returnTo,
      },
    })
    if (answer.kind === 'redirect') {
      const url = safeVendorUrl(answer.url)
      if (url) window.location.assign(url)
    }
  }

  function begin(connectionId?: string, as: 'org' | 'user' = owner) {
    if (server?.auth.kind === 'api_key') {
      setResult(null)
      setKeyFor({ connectionId, as })
    } else void start(connectionId, undefined, as)
  }

  function runTest(id: string) {
    setResult(null)
    test.mutate(id, {
      onSuccess: answer =>
        setResult({
          connectionId: id,
          state: answer.state,
          checkedAt: answer.checkedAt,
          durationMs: answer.durationMs,
        }),
    })
  }

  const reason = !admitted
    ? mayConfigure
      ? notAllowedSentence()
      : 'Your administrator has turned this one off for now.'
    : !allowedHere
      ? scope === 'org'
        ? 'Each person connects their own account, under My connections.'
        : 'Your administrator connects this one for everyone.'
      : null
  const mainLabel = action === 'test' && test.isPending ? TESTING_LABEL : ACTION_LABELS[action]
  const canMain = ready && (action !== 'test' || target)
  const description =
    scope === 'mine'
      ? `Your own account for ${server.title}. Agents use it when they act for you.`
      : offeredSentence(server.exposedToolCount, server.toolCount, server.toolsFetchedAt !== null)
  const sentence = showProblem && problem && broken ? problem : description

  if (editing && mayConfigure) {
    return (
      <li aria-label={server.title}>
        <EditMcpServerForm server={server} onDone={() => setEditing(false)} />
      </li>
    )
  }

  const turnOffAccount = live.length > 0 && mayManage && admitted && (
    <button
      type="button"
      className="btn btn-sm btn-outline pointer-coarse:min-h-11"
      disabled={busy}
      onClick={() => {
        setResult(null)
        setConfirming('off')
      }}
    >
      {TURN_OFF_LABEL}
    </button>
  )

  const actions = (
    <>
      {canMain && !reason && (
        <button
          type="button"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() =>
            action === 'test' && target
              ? runTest(target.id)
              : begin(action === 'reconnect' ? target?.id : disconnectedOf(connections)?.id)
          }
        >
          {mainLabel}
        </button>
      )}
      {reason && admitted && mayManageOwn && (
        <button
          type="button"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() => (mine[0] ? runTest(mine[0].id) : begin(undefined, 'user'))}
        >
          {mine[0]
            ? test.isPending
              ? TESTING_LABEL
              : 'Test your account'
            : 'Connect your own account'}
        </button>
      )}
      {scope === 'mine' && turnOffAccount}
      {mayConfigure && (
        <button
          type="button"
          className="btn btn-sm btn-outline pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() => setEditing(true)}
        >
          Edit
        </button>
      )}
      {mayRemove && (
        <button
          type="button"
          className="btn btn-sm btn-outline text-error pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() => setConfirming('remove')}
        >
          Remove
        </button>
      )}
    </>
  )

  // On when somebody can use it: the organisation's account is connected, or people bring their own.
  const on = admitted && (server.ownership !== 'org' || live.length > 0)
  const meaning = !admitted
    ? (reason ?? '')
    : ownOnly
      ? 'Each person connects their own account, under My connections.'
      : live.length > 0
        ? 'The organisation’s account is connected.'
        : on
          ? 'No account of the organisation is connected yet.'
          : 'Nobody can use it. Connecting an account turns it on.'

  const tools =
    mayConfigure && admitted ? (
      <McpToolPicker
        serverId={server.id}
        title={server.title}
        canRefresh={live.length > 0 || connections.length > 0 || mine.length > 0}
        policy={rule}
      />
    ) : scope === 'mine' && admitted && mayManage && live[0] ? (
      <McpToolPicker
        serverId={server.id}
        title={server.title}
        canRefresh={false}
        policy={rule}
        connectionId={live[0].id}
      />
    ) : null
  const technical = (
    <TechnicalDetails>
      <FactGroup>
        <Facts>
          <Fact name="Address">
            <span className="break-all">{server.url}</span>
          </Fact>
          <Fact name="Agents name its tools">
            <span className="break-all">{server.slug}_…</span>
          </Fact>
          <Fact name="Sign-in">
            {MCP_AUTH_CHOICES.find(c => c.value === server.auth.kind)?.label}
          </Fact>
          <Fact name="Whose account">
            {MCP_OWNERSHIP_CHOICES.find(c => c.value === server.ownership)?.label}
          </Fact>
          <Fact name="Protocol">Model Context Protocol (MCP)</Fact>
        </Facts>
      </FactGroup>
      {connections.length === 0 ? (
        <NothingConnected />
      ) : (
        connections.map(c => (
          <ConnectionFacts
            key={c.id}
            connection={c}
            heading={connections.length > 1 ? c.label : 'Connection'}
          />
        ))
      )}
    </TechnicalDetails>
  )
  const details =
    mayConfigure && server.ownership === 'both' ? (
      <div className="space-y-4">
        <CardSection title="Whose account is used">
          <ShareOrganisationAccount
            id={`mcp-${server.id}-share`}
            title={server.title}
            shared={server.shareOrganisationAccount === true}
            busy={edit.isPending}
            onSave={shareOrganisationAccount => edit.mutateAsync({ shareOrganisationAccount })}
          />
        </CardSection>
        {technical}
      </div>
    ) : (
      technical
    )

  return (
    <li className="space-y-4" aria-label={server.title}>
      <CardHeader
        mark={<IntegrationMark title={server.title} iconUrl={server.logo} />}
        title={server.title}
        subtitle={connectionKindLine(server.url)}
        status={
          <>
            {admitted && !ownOnly && <StatusBadge status={status} off={false} />}
            {!admitted && scope === 'mine' && (
              <span className="badge badge-neutral badge-soft shrink-0">
                {statusLabel('disconnected')}
              </span>
            )}
            {checked && admitted && <span className="text-xs text-muted">{checked}</span>}
          </>
        }
        sentence={
          <>
            <p
              className={`text-sm text-secondary ${showProblem && broken && problem ? 'flex items-start gap-2' : ''}`}
            >
              {showProblem && broken && problem && (
                <ExclamationTriangleIcon
                  className="mt-0.5 size-4 shrink-0 text-warning"
                  aria-hidden
                />
              )}
              <span>{admitted || scope === 'org' ? sentence : reason}</span>
            </p>
            {reason && admitted && scope === 'mine' && (
              <p className="text-sm text-muted">{reason}</p>
            )}
          </>
        }
        outcome={<TestOutcome title={server.title} result={result} />}
        actions={actions}
      >
        {scope === 'org' && (
          <OnOffStrip state={on ? 'on' : 'off'} words={meaning} action={turnOffAccount} />
        )}
      </CardHeader>

      {tools ? (
        <URLTabs
          param="view"
          keepMounted
          tabs={[
            { id: 'tools', label: 'Tools', content: tools },
            { id: 'details', label: 'Details', content: details },
          ]}
        />
      ) : (
        details
      )}

      <KeyModal
        open={keyFor !== null}
        title={server.title}
        pending={connect.isPending}
        onClose={() => setKeyFor(null)}
        onSubmit={async key => {
          await start(
            keyFor?.connectionId ??
              (keyFor?.as === 'user' ? undefined : disconnectedOf(connections)?.id),
            key,
            keyFor?.as ?? owner
          )
          setKeyFor(null)
        }}
      />
      <ConfirmModal
        isOpen={confirming === 'off'}
        title={`Turn off ${server.title}?`}
        message={`${server.title} stops working until someone connects it again.`}
        confirmText={TURN_OFF_LABEL}
        confirmButtonClass="btn-error"
        isLoading={turnOff.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() =>
          live[0] && turnOff.mutate(live[0].id, { onSuccess: () => setConfirming(null) })
        }
      />
      <ConfirmModal
        isOpen={confirming === 'remove'}
        title={`Remove ${server.title}?`}
        message="Agents can no longer use it. Its connections and your choices about its tools are deleted."
        confirmText="Remove"
        confirmButtonClass="btn-error"
        isLoading={remove.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => remove.mutate(server.id, { onSuccess: () => setConfirming(null) })}
      />
    </li>
  )
}

/** A connection that was turned off: connecting again revives it rather than making a second one. */
function disconnectedOf(connections: readonly IntegrationConnection[]) {
  return connections.find(c => c.state === 'disconnected')
}
