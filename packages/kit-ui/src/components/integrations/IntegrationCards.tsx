/**
 * The integration cards, in their two places: Settings → Integrations (the organisation's accounts,
 * for whoever the role matrix lets manage them) and My connections (the reader's own). One card per
 * integration: the vendor's mark, its name, ONE plain status and ONE main button. What a person may
 * do comes from `can()` over the role matrix, never a role name, and the words from
 * `display/integrations.ts`, so an app rewords or regates them without touching this file.
 *
 * Technical detail (ids, granted permissions, the vendor's own message) sits behind "Details". The
 * sign-in redirect lands back here with `?connected=<id>` or `?integration_error=<code>`: both are
 * shown above the cards, in the page, and cleared from the address.
 */
import { CheckCircleIcon, ExclamationTriangleIcon, LinkIcon } from '@heroicons/react/24/outline'
import type {
  IntegrationConnection,
  IntegrationOverviewItem,
} from '@rocketflare/kit-contracts/integrations'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { timeAgo } from '../../display/format'
import {
  ACTION_LABELS,
  type CardStatus,
  callbackErrorWords,
  cardStatus,
  connectionToAct,
  type ErrorWords,
  mainAction,
  ownerOf,
  problemSentence,
  statusLabel,
  statusTone,
  TURN_OFF_LABEL,
} from '../../display/integrations'
import { useAuth } from '../../hooks/useAuth'
import {
  useConnectIntegration,
  useIntegrationOverview,
  useTestIntegrationConnection,
  useTurnOffIntegrationConnection,
  useUpdateIntegrationInstallation,
} from '../../hooks/useIntegrations'
import { usePermissions } from '../../hooks/usePermissions'
import { instanceOf } from '../permissions/AbilityContext'
import { ConfirmModal, EmptyState, SectionPanelSkeleton } from '../shared'
import { ApiKeyForm } from './ApiKeyForm'
import { OwnAppSection } from './OwnAppSection'

export interface IntegrationCardsProps {
  /** `org`: the organisation's accounts. `mine`: the reader's own. */
  scope: 'org' | 'mine'
  /** Where the vendor sends the person back to: this page's path. */
  returnTo: string
  /** An app's own sentences for sign-in errors, by code, over the kit's. */
  errorWords?: Readonly<Record<string, ErrorWords>>
}

type Item = IntegrationOverviewItem

/** Only a web address is ever followed: the vendor's sign-in page. */
function safeVendorUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

function Mark({ title, iconUrl }: { title: string; iconUrl: string | null }) {
  const [broken, setBroken] = useState(false)
  if (iconUrl && !broken) {
    return (
      <img
        src={iconUrl}
        alt=""
        className="size-10 shrink-0 rounded-lg object-contain"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    )
  }
  return (
    <span
      aria-hidden
      className="surface-inset grid size-10 shrink-0 place-items-center rounded-lg text-base font-semibold"
    >
      {title.slice(0, 1).toUpperCase()}
    </span>
  )
}

function StatusBadge({ status, off }: { status: CardStatus; off: boolean }) {
  const tone = statusTone(status)
  const cls = tone === 'neutral' ? 'badge-neutral badge-soft' : `badge-${tone} badge-soft`
  return <span className={`badge ${cls} shrink-0`}>{statusLabel(status, off)}</span>
}

/** The line under the name: what is wrong and what to do, or what the integration is for. */
function Sentence({ item, status }: { item: Item; status: CardStatus }) {
  const problem = status === 'none' ? null : problemSentence(item.integration.title, status)
  const broken = status === 'needs_reconnect' || status === 'degraded' || status === 'error'
  return (
    <p className={`text-sm ${broken ? 'flex items-start gap-2 text-secondary' : 'text-secondary'}`}>
      {broken && (
        <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      )}
      <span>{problem && status !== 'disconnected' ? problem : item.integration.description}</span>
    </p>
  )
}

function ConnectionDetail({
  connection,
  canAct,
  busy,
  onTest,
  onReconnect,
  onTurnOff,
  canReconnect,
}: {
  connection: IntegrationConnection
  canAct: boolean
  busy: boolean
  onTest: () => void
  onReconnect: () => void
  onTurnOff: () => void
  canReconnect: boolean
}) {
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          {connection.label}{' '}
          <span className="font-normal text-muted">· {statusLabel(connection.state)}</span>
        </p>
        {canAct && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-xs btn-ghost" disabled={busy} onClick={onTest}>
              {ACTION_LABELS.test}
            </button>
            {canReconnect && (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={busy}
                onClick={onReconnect}
              >
                {ACTION_LABELS.reconnect}
              </button>
            )}
            {connection.state !== 'disconnected' && (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={busy}
                onClick={onTurnOff}
              >
                {TURN_OFF_LABEL}
              </button>
            )}
          </div>
        )}
      </div>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm text-muted">
        <dt>Connection id</dt>
        <dd className="break-all">{connection.id}</dd>
        {connection.externalAccountId && (
          <>
            <dt>Account id</dt>
            <dd className="break-all">{connection.externalAccountId}</dd>
          </>
        )}
        <dt>Last checked</dt>
        <dd>{connection.healthCheckedAt ? timeAgo(connection.healthCheckedAt) : 'Not yet'}</dd>
        {connection.scopes.length > 0 && (
          <>
            <dt>Granted</dt>
            <dd className="break-all">{connection.scopes.join(', ')}</dd>
          </>
        )}
        {connection.lastProblem && (
          <>
            <dt>Last error</dt>
            <dd className="break-words">
              {connection.lastProblem.code}: {connection.lastProblem.message}
            </dd>
          </>
        )}
      </dl>
    </li>
  )
}

function Card({ item, scope, returnTo }: { item: Item; scope: 'org' | 'mine'; returnTo: string }) {
  const { can } = usePermissions()
  const { user } = useAuth()
  const connect = useConnectIntegration()
  const test = useTestIntegrationConnection()
  const turnOff = useTurnOffIntegrationConnection()
  const update = useUpdateIntegrationInstallation()
  const [keyFormFor, setKeyFormFor] = useState<{ connectionId?: string } | null>(null)
  const [confirming, setConfirming] = useState<IntegrationConnection | null>(null)

  const { integration, installation } = item
  const connections = ownerOf(item, scope)
  const status = cardStatus(connections)
  const off = installation?.enabled === false
  const owner = scope === 'org' ? 'org' : 'user'
  const allowedHere = integration.ownership === 'both' || integration.ownership === owner
  // The connection this card would make, as the rules see it: a person manages their own and, by
  // role, the organisation's. Never a check by name, which answers yes when any record could match.
  const mayManage = can(
    'manage',
    instanceOf('IntegrationConnection', {
      integrationId: integration.id,
      ownerType: owner,
      ownerUserId: owner === 'user' ? (user?.id ?? null) : null,
    })
  )
  const mayConfigure =
    scope === 'org' && can('manage', instanceOf('Integration', { integrationId: integration.id }))
  const busy = connect.isPending || test.isPending || turnOff.isPending || update.isPending
  const action = mainAction(status)
  const target = connectionToAct(connections, status)
  const usesKey = !integration.auth.includes('oauth2') && integration.auth.includes('api_key')
  const ready = integration.available && allowedHere && mayManage

  /** Connecting an integration an admin turned off turns it back on first. */
  async function ensureOn() {
    if (scope === 'org' && mayConfigure && installation?.enabled === false) {
      await update.mutateAsync({ integrationId: integration.id, body: { enabled: true } })
    }
  }

  async function start(connectionId?: string) {
    if (usesKey) return setKeyFormFor({ connectionId })
    await ensureOn()
    const body = integration.auth.includes('oauth2')
      ? ({ method: 'oauth2', owner, connectionId, returnTo } as const)
      : ({ method: 'none', owner } as const)
    const answer = await connect.mutateAsync({ integrationId: integration.id, body })
    if (answer.kind === 'redirect') {
      const url = safeVendorUrl(answer.url)
      if (url) window.location.assign(url)
    }
  }

  function runMain() {
    if (action === 'test') return target && test.mutate(target.id)
    return start(action === 'reconnect' ? target?.id : undefined)
  }

  const active = connections.filter(c => c.state !== 'disconnected')
  const mainLabel = ACTION_LABELS[action]
  const canMain = action === 'test' ? mayManage || scope === 'mine' : ready
  const reason = !integration.available
    ? 'The person who runs this app has not set this one up yet.'
    : !allowedHere
      ? scope === 'org'
        ? 'Each person connects their own account, under My connections.'
        : 'Your administrator connects this one for everyone.'
      : null

  return (
    <li className="surface-panel space-y-3" aria-label={integration.title}>
      <div className="flex items-start gap-3">
        <Mark title={integration.title} iconUrl={integration.iconUrl} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">{integration.title}</h3>
            <StatusBadge status={status} off={off} />
          </div>
          <Sentence item={item} status={status} />
        </div>
      </div>

      {integration.permissions.length > 0 && (
        <ul className="space-y-0.5 pl-[3.25rem] text-sm text-muted">
          {integration.permissions.map(p => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 pl-[3.25rem]">
        {canMain && !reason ? (
          <button
            type="button"
            className="btn btn-sm btn-primary pointer-coarse:min-h-11"
            disabled={busy || (action === 'test' && !target)}
            onClick={() => void runMain()}
          >
            {mainLabel}
          </button>
        ) : (
          reason && <p className="text-sm text-muted">{reason}</p>
        )}
        {active.length > 0 && mayManage && !reason && (
          <button
            type="button"
            className="btn btn-sm btn-ghost pointer-coarse:min-h-11"
            disabled={busy}
            onClick={() => setConfirming(active[0] as IntegrationConnection)}
          >
            {TURN_OFF_LABEL}
          </button>
        )}
      </div>

      <details className="pl-[3.25rem]">
        <summary className="cursor-pointer text-sm text-muted">Details</summary>
        <div className="mt-2 space-y-3">
          <p className="text-sm text-muted">
            Integration id <span className="break-all">{integration.id}</span>
            {integration.oauthFlows.length > 0 && (
              <> · Sign-in: {integration.oauthFlows.join(', ')}</>
            )}
          </p>
          {connections.length === 0 ? (
            <p className="text-sm text-muted">Nothing is connected yet.</p>
          ) : (
            <ul className="divide-y divide-[color:var(--border-subtle)]">
              {connections.map(c => (
                <ConnectionDetail
                  key={c.id}
                  connection={c}
                  canAct={mayManage && ready}
                  busy={busy}
                  canReconnect={integration.auth.some(a => a !== 'none')}
                  onTest={() => test.mutate(c.id)}
                  onReconnect={() => void start(c.id)}
                  onTurnOff={() => setConfirming(c)}
                />
              ))}
            </ul>
          )}
          {integration.many && ready && connections.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={busy}
              onClick={() => void start()}
            >
              Add another account
            </button>
          )}
          {mayConfigure && integration.auth.includes('oauth2') && (
            <OwnAppSection
              integration={integration}
              installation={installation}
              busy={busy}
              onSave={body => update.mutateAsync({ integrationId: integration.id, body })}
            />
          )}
          {mayConfigure && integration.ownership !== 'org' && installation && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={installation.policy.allowUserConnections}
                disabled={busy}
                onChange={e =>
                  update.mutate({
                    integrationId: integration.id,
                    body: { policy: { allowUserConnections: e.target.checked } },
                  })
                }
              />
              Let people connect their own account
            </label>
          )}
        </div>
      </details>

      <ApiKeyForm
        open={keyFormFor !== null}
        integration={integration}
        pending={connect.isPending}
        onClose={() => setKeyFormFor(null)}
        onSubmit={async (fields, label) => {
          await ensureOn()
          connect.mutate(
            {
              integrationId: integration.id,
              body: {
                method: 'api_key',
                owner,
                fields,
                label,
                connectionId: keyFormFor?.connectionId,
              },
            },
            { onSuccess: () => setKeyFormFor(null) }
          )
        }}
      />
      <ConfirmModal
        isOpen={confirming !== null}
        title={`Turn off ${integration.title}?`}
        message={`${integration.title} stops working until someone connects it again. What it already collected stays.`}
        confirmText={TURN_OFF_LABEL}
        confirmButtonClass="btn-error"
        isLoading={turnOff.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() =>
          confirming && turnOff.mutate(confirming.id, { onSuccess: () => setConfirming(null) })
        }
      />
    </li>
  )
}

/** What the redirect said, once, above the cards. */
function Outcome({
  connectedName,
  error,
  errorWords,
  onDismiss,
}: {
  connectedName: string | null
  error: string | null
  errorWords?: IntegrationCardsProps['errorWords']
  onDismiss: () => void
}) {
  if (error) {
    const words = errorWords?.[error] ?? callbackErrorWords(error)
    return (
      <div role="alert" className="alert alert-warning mb-4 flex items-start justify-between gap-3">
        <span className="flex items-start gap-2">
          <ExclamationTriangleIcon className="size-5 shrink-0" aria-hidden />
          {words.text}
        </span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    )
  }
  if (connectedName) {
    return (
      <div
        role="status"
        className="alert alert-success mb-4 flex items-start justify-between gap-3"
      >
        <span className="flex items-start gap-2">
          <CheckCircleIcon className="size-5 shrink-0" aria-hidden />
          {connectedName} is connected.
        </span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    )
  }
  return null
}

export function IntegrationCards({ scope, returnTo, errorWords }: IntegrationCardsProps) {
  const { data, isLoading } = useIntegrationOverview()
  const [params, setParams] = useSearchParams()
  const [outcome, setOutcome] = useState<{ connected: string | null; error: string | null }>({
    connected: null,
    error: null,
  })
  const connectedParam = params.get('connected')
  const errorParam = params.get('integration_error')
  useEffect(() => {
    if (!connectedParam && !errorParam) return
    setOutcome({ connected: connectedParam, error: errorParam })
    const next = new URLSearchParams(params)
    next.delete('connected')
    next.delete('integration_error')
    setParams(next, { replace: true })
  }, [connectedParam, errorParam, params, setParams])

  if (isLoading || !data) return <SectionPanelSkeleton rows={3} />
  const items = data.items.filter(item =>
    scope === 'org'
      ? true
      : (item.integration.ownership === 'user' || item.integration.ownership === 'both') &&
        item.installation?.enabled !== false &&
        item.installation?.policy.allowUserConnections !== false
  )
  const connectedItem = outcome.connected
    ? data.items.find(
        i =>
          i.integration.id === outcome.connected ||
          [...i.organisationConnections, ...i.myConnections].some(c => c.id === outcome.connected)
      )
    : undefined
  return (
    <>
      <Outcome
        connectedName={
          outcome.connected ? (connectedItem?.integration.title ?? 'The account') : null
        }
        error={outcome.error}
        errorWords={errorWords}
        onDismiss={() => setOutcome({ connected: null, error: null })}
      />
      {items.length === 0 ? (
        <EmptyState
          icon={LinkIcon}
          message="Nothing to connect yet"
          description={
            scope === 'mine'
              ? 'When your administrator allows it, the accounts you can connect appear here.'
              : 'This app has no integrations to connect.'
          }
        />
      ) : (
        <ul className="space-y-3">
          {items.map(item => (
            <Card key={item.integration.id} item={item} scope={scope} returnTo={returnTo} />
          ))}
        </ul>
      )}
    </>
  )
}
