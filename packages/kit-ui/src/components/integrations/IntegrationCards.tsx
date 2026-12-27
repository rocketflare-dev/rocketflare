/**
 * The integration cards, in their two places: Settings → Integrations (the organisation's accounts,
 * for whoever the role matrix lets manage them) and My connections (the reader's own). One card per
 * integration: the vendor's mark, its name, ONE plain status and ONE main button. What a person may
 * do comes from `can()` over the role matrix, never a role name, and the words from
 * `display/integrations.ts`, so an app rewords or regates them without touching this file.
 *
 * A test answers inline, in a polite live region: a calm "Working" line, or the problem sentence with
 * the button that fixes it. One connection shows its actions once, on the card; several get a row each.
 *
 * `only` shows one integration's card, for its own page in Settings.
 *
 * Every section is visible under its own heading (who can connect, updates from and sends to the
 * vendor, the organisation's own app); a long list shows its latest few with Show more. Technical
 * detail (ids, granted permissions, the vendor's own message) is the last section, "Technical
 * details", apart from the plain words above. The sign-in redirect lands back here with `?connected=<id>` or `?integration_error=<code>`: both are
 * shown above the cards, in the page, and cleared from the address.
 */
import { CheckCircleIcon, ExclamationTriangleIcon, LinkIcon } from '@heroicons/react/24/outline'
import type {
  IntegrationConnection,
  IntegrationConnectionState,
  IntegrationOverviewItem,
} from '@rocketflare/kit-contracts/integrations'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  ACTION_LABELS,
  type CardStatus,
  type ConnectMethod,
  callbackErrorWords,
  cardStatus,
  checkedSentence,
  connectionToAct,
  connectMethods,
  type ErrorWords,
  mainAction,
  ownerOf,
  problemSentence,
  reconnectReason,
  statusLabel,
  statusTone,
  TESTING_LABEL,
  TURN_OFF_LABEL,
  takesPersonalAccount,
  testSuccessSentence,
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
import {
  ConfirmModal,
  EmptyState,
  SectionPanelSkeleton,
  SettingToggle,
  ShowMore,
  type TabConfig,
  URLTabs,
} from '../shared'
import { AllowedDomainsField } from './AllowedDomainsField'
import { ApiKeyForm } from './ApiKeyForm'
import { BaseUrlField } from './BaseUrlField'
import {
  CardBlock,
  CardHeader,
  CardSection,
  Fact,
  FactGroup,
  Facts,
  NothingConnected,
  OnOffStrip,
  ROWS_CLASS,
  TechnicalDetails,
} from './CardSection'
import { ConnectMethodChoice } from './ConnectMethodChoice'
import {
  addressFieldId,
  IntegrationOutbound,
  IntegrationOutboundFacts,
} from './IntegrationOutbound'
import { IntegrationProducts, IntegrationProductTools } from './IntegrationProducts'
import { IntegrationSettingsForm } from './IntegrationSettingsForm'
import { IntegrationUpdates, IntegrationUpdatesFacts } from './IntegrationUpdates'
import { McpToolPicker, ToolsTurnedOff } from './McpToolPicker'
import { OwnAppSection } from './OwnAppSection'
import { ShareOrganisationAccount } from './ShareOrganisationAccount'

export interface IntegrationCardsProps {
  /** `org`: the organisation's accounts. `mine`: the reader's own. */
  scope: 'org' | 'mine'
  /** Where the vendor sends the person back to: this page's path. */
  returnTo: string
  /** An app's own sentences for sign-in errors, by code, over the kit's. */
  errorWords?: Readonly<Record<string, ErrorWords>>
  /** Show only this integration's card (a page of its own); none = every card. */
  only?: string
  /** Say nothing when there is no card: a page that shows other connections below carries the words. */
  hideWhenEmpty?: boolean
}

type Item = IntegrationOverviewItem

/** Only a web address is ever followed: the vendor's sign-in page. */
export function safeVendorUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

/**
 * The vendor's mark, or a letter tile when it has none or it will not load. `small` is the size of
 * a navigation icon (a settings sidebar item), the default the card's.
 */
export function IntegrationMark({
  title,
  iconUrl,
  small = false,
}: {
  title: string
  iconUrl: string | null
  small?: boolean
}) {
  const [broken, setBroken] = useState(false)
  if (iconUrl && !broken) {
    return (
      <img
        src={iconUrl}
        alt=""
        className={`${small ? 'size-4 rounded' : 'size-10 rounded-lg'} shrink-0 object-contain`}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    )
  }
  return (
    <span
      aria-hidden
      className={`surface-inset grid shrink-0 place-items-center font-semibold ${
        small ? 'size-4 rounded text-xs' : 'size-10 rounded-lg text-base'
      }`}
    >
      {title.slice(0, 1).toUpperCase()}
    </span>
  )
}

export function StatusBadge({ status, off }: { status: CardStatus; off: boolean }) {
  const tone = statusTone(status)
  const cls = tone === 'neutral' ? 'badge-neutral badge-soft' : `badge-${tone} badge-soft`
  return <span className={`badge ${cls} shrink-0`}>{statusLabel(status, off)}</span>
}

/** What a test just answered, for one connection. It stays until the person's next action. */
export interface TestResult {
  connectionId: string
  state: IntegrationConnectionState
  checkedAt: Date
  durationMs?: number
}

/** The line under the name: what is wrong and what to do, or what the integration is for. */
function Sentence({
  item,
  status,
  problemCode,
  showProblem,
}: {
  item: Item
  status: CardStatus
  problemCode?: string
  showProblem: boolean
}) {
  const problem =
    status === 'none' ? null : problemSentence(item.integration.title, status, problemCode)
  const broken = status === 'needs_reconnect' || status === 'degraded' || status === 'error'
  const showing = showProblem && problem && status !== 'disconnected'
  return (
    <p className={`text-sm ${showing && broken ? 'flex items-start gap-2' : ''} text-secondary`}>
      {showing && broken && (
        <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      )}
      <span>{showing ? problem : item.integration.description}</span>
    </p>
  )
}

/**
 * The answer to "Test connection", in the page and never a toast. The region is always there, so a
 * screen reader announces the line when it appears. A failure says what happened; the button that
 * fixes it is the card's (or the row's) own, which follows the same state.
 */
export function TestOutcome({ title, result }: { title: string; result: TestResult | null }) {
  const failed = result !== null && result.state !== 'healthy'
  return (
    <div role="status" aria-live="polite" className="text-sm">
      {result && !failed && (
        <p className="flex items-start gap-2 text-success">
          <CheckCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{testSuccessSentence(title, result.checkedAt, result.durationMs)}</span>
        </p>
      )}
      {result && failed && (
        <p className="flex items-start gap-2 text-secondary">
          <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span>{problemSentence(title, result.state)}</span>
        </p>
      )}
    </div>
  )
}

/** Why a connection that works must still be made again. */
function Owed({ words }: { words: string | null }) {
  return (
    <p className="flex items-start gap-2 text-sm text-secondary">
      <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <span>{words}</span>
    </p>
  )
}

/** One of several connections: its name and state, its own result and its own buttons. */
function ConnectionRow({
  title,
  connection,
  owed,
  result,
  canAct,
  busy,
  testing,
  onTest,
  onReconnect,
  onTurnOff,
  canReconnect,
}: {
  title: string
  connection: IntegrationConnection
  /** Why it must be connected again, or null (`reconnectReason`). */
  owed: string | null
  result: TestResult | null
  canAct: boolean
  busy: boolean
  testing: boolean
  onTest: () => void
  onReconnect: () => void
  onTurnOff: () => void
  canReconnect: boolean
}) {
  const state = result?.state ?? connection.state
  const checked = checkedSentence(result?.checkedAt ?? connection.healthCheckedAt)
  return (
    <li className="space-y-1.5 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{connection.label}</p>
          <p className="text-sm text-muted">
            {statusLabel(state)}
            {checked && ` · ${checked}`}
          </p>
        </div>
        {canAct && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline pointer-coarse:min-h-11"
              disabled={busy}
              onClick={onTest}
            >
              {testing ? TESTING_LABEL : ACTION_LABELS.test}
            </button>
            {canReconnect && (
              <button
                type="button"
                className="btn btn-sm btn-outline pointer-coarse:min-h-11"
                disabled={busy}
                onClick={onReconnect}
              >
                {ACTION_LABELS.reconnect}
              </button>
            )}
            {state !== 'disconnected' && (
              <button
                type="button"
                className="btn btn-sm btn-outline pointer-coarse:min-h-11"
                disabled={busy}
                onClick={onTurnOff}
              >
                {TURN_OFF_LABEL}
              </button>
            )}
          </div>
        )}
      </div>
      {owed && <Owed words={owed} />}
      <TestOutcome title={title} result={result} />
    </li>
  )
}

/** Where a tool is offered, in words. */
const SURFACE_WORDS: Readonly<Record<string, string>> = {
  chat: 'chat',
  agents: 'agent runs',
  mcp: 'other AI apps',
}

/** The technical facts of one connection, in a card's "Technical details". */
export function ConnectionFacts({
  connection,
  heading,
}: {
  connection: IntegrationConnection
  heading: string | null
}) {
  return (
    <FactGroup title={heading ?? undefined}>
      <Facts>
        <Fact name="Connection id">
          <span className="break-all">{connection.id}</span>
        </Fact>
        {connection.externalAccountId && (
          <Fact name="Account id">
            <span className="break-all">{connection.externalAccountId}</span>
          </Fact>
        )}
        {connection.environment && <Fact name="Environment">{connection.environment}</Fact>}
        {connection.scopes.length > 0 && (
          <Fact name="Granted">
            <ShowMore items={connection.scopes} noun="granted permissions">
              {shown => <p className="break-all">{shown.join(', ')}</p>}
            </ShowMore>
          </Fact>
        )}
        {connection.lastProblem && (
          <Fact name="Last error">
            {connection.lastProblem.code}: {connection.lastProblem.message}
          </Fact>
        )}
      </Facts>
    </FactGroup>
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
  const [choosingFor, setChoosingFor] = useState<{ connectionId?: string } | null>(null)
  const [confirming, setConfirming] = useState<IntegrationConnection | null>(null)
  const [confirmingOff, setConfirmingOff] = useState(false)
  const [result, setResult] = useState<TestResult | null>(null)

  const { integration, installation } = item
  const stored = ownerOf(item, scope)
  // What the last test answered counts at once, until the refetch brings the same word.
  const connections = result
    ? stored.map(c => (c.id === result.connectionId ? { ...c, state: result.state } : c))
    : stored
  const status = cardStatus(connections)
  const off = installation?.enabled === false
  const on = installation?.enabled === true
  // Nothing of the organisation's to connect: its card says whether people may use it.
  const peopleOnly = scope === 'org' && item.integration.ownership === 'user'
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
  // Replay and Rotate secret are what the server asks `update` of, on the integration.
  const mayChangeUpdates = can(
    'update',
    instanceOf('Integration', { integrationId: integration.id })
  )
  const busy = connect.isPending || test.isPending || turnOff.isPending || update.isPending
  const why = (c: IntegrationConnection) =>
    reconnectReason(integration.title, c, installation?.policy.allowedDomains)
  const owed = connections.find(c => why(c) !== null)
  const testingId = test.isPending ? test.variables : null
  const action = owed ? 'reconnect' : mainAction(status)
  const target = owed ?? connectionToAct(connections, status)
  const methods = connectMethods(integration, installation?.policy.allowedDomains)
  // An integration that lives at the organisation's own address cannot connect before it is entered.
  const needsAddress = integration.baseUrl !== null && !installation?.baseUrl
  const ready =
    integration.available && !item.needsSetting && methods.length > 0 && allowedHere && mayManage
  // Its sign-in needs an app only this organisation can supply, and whoever is reading may.
  const needsApp = integration.needsOwnApp === true && !integration.available && mayConfigure
  // One connection is the common case: its actions live on the card, once. Several get a row each.
  const several = connections.length > 1
  const failed = result !== null && result.state !== 'healthy'
  const checkedAt =
    result?.checkedAt ??
    connections.reduce<Date | null>((latest, c) => {
      const at = c.healthCheckedAt
      return at && (!latest || at > latest) ? at : latest
    }, null)
  const checked = status === 'none' || status === 'disconnected' ? null : checkedSentence(checkedAt)

  /**
   * An admin turning off the organisation's last working account turns the integration off too:
   * otherwise one people may connect themselves stays offered in chat, with a Connect card.
   */
  function turnsIntegrationOff(connection: IntegrationConnection | null): boolean {
    if (!connection || scope !== 'org' || !mayConfigure || off) return false
    return !connections.some(c => c.id !== connection.id && c.state !== 'disconnected')
  }

  /** Connecting turns the integration on first: one an admin turned off, or one never set up. */
  async function ensureOn() {
    if (scope === 'org' && mayConfigure && !installation?.enabled) {
      await update.mutateAsync({ integrationId: integration.id, body: { enabled: true } })
    }
  }

  async function start(connectionId?: string, chosen?: ConnectMethod) {
    setResult(null)
    if (!chosen && methods.length > 1) return setChoosingFor({ connectionId })
    const method = chosen ?? methods[0]
    if (method === 'api_key') return setKeyFormFor({ connectionId })
    await ensureOn()
    const body =
      method === 'oauth2'
        ? ({ method: 'oauth2', owner, connectionId, returnTo } as const)
        : ({ method: 'none', owner } as const)
    const answer = await connect.mutateAsync({ integrationId: integration.id, body })
    if (answer.kind === 'redirect') {
      const url = safeVendorUrl(answer.url)
      if (url) window.location.assign(url)
    }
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

  function runMain() {
    if (action === 'test') return target && runTest(target.id)
    return start(action === 'reconnect' ? target?.id : undefined)
  }

  const active = connections.filter(c => c.state !== 'disconnected')
  const permissions = [
    ...integration.permissions,
    ...(item.products ?? []).filter(p => p.on).flatMap(p => p.permissions),
  ]
  const mainLabel = action === 'test' && test.isPending ? TESTING_LABEL : ACTION_LABELS[action]
  const canMain = action === 'test' ? mayManage || scope === 'mine' : ready
  // With several connections each row has its own buttons; the card keeps only "Connect".
  // A key for the provider chosen in the settings is given there, with the choice, and not twice.
  const keyWithSettings =
    scope === 'org' &&
    mayConfigure &&
    mayManage &&
    allowedHere &&
    integration.available &&
    !several &&
    item.settingsForm?.keyFollows !== undefined &&
    methods.length === 1 &&
    methods[0] === 'api_key'
  const showMain =
    canMain && (!several || action === 'connect') && !(keyWithSettings && action !== 'test')
  const reason =
    needsApp || peopleOnly
      ? null
      : !integration.available
        ? 'The person who runs this app has not set this one up yet.'
        : !allowedHere
          ? scope === 'org'
            ? 'Each person connects their own account, under My connections.'
            : 'Your administrator connects this one for everyone.'
          : needsAddress
            ? scope === 'org' && mayConfigure
              ? 'Enter the address first'
              : 'Your administrator has not entered the address yet.'
            : item.needsSetting
              ? scope === 'org' && mayConfigure
                ? `Choose “${item.needsSetting}” first`
                : 'Your administrator has not finished setting this one up yet.'
              : null

  const turnOffAccount = !several && active.length > 0 && mayManage && !reason && (
    <button
      type="button"
      className="btn btn-sm btn-outline pointer-coarse:min-h-11"
      disabled={busy}
      onClick={() => {
        setResult(null)
        setConfirming(active[0] as IntegrationConnection)
      }}
    >
      {TURN_OFF_LABEL}
    </button>
  )

  const actions = (
    <>
      {showMain && !reason && (
        <button
          type="button"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={busy || (action === 'test' && !target)}
          onClick={() => void runMain()}
        >
          {mainLabel}
        </button>
      )}
      {integration.many && ready && connections.length > 0 && (
        <button
          type="button"
          className="btn btn-sm btn-outline pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() => void start()}
        >
          Add another account
        </button>
      )}
      {/* In Settings it is in the strip that says whether the integration is on. */}
      {scope === 'mine' && turnOffAccount}
    </>
  )

  const people = `Each person connects their own account, under My connections.`
  const meaning = needsApp
    ? `Add your ${integration.title} app below, then turn it on.`
    : !integration.available
      ? 'The person who runs this app has not set this one up yet.'
      : !on
        ? allowedHere
          ? keyWithSettings
            ? 'Nobody can use it. Adding a key under Configuration turns it on.'
            : 'Nobody can use it. Connecting an account turns it on.'
          : 'Nobody can use it until it is turned on.'
        : peopleOnly
          ? installation?.policy.allowUserConnections === false
            ? 'Nobody may connect their account yet. Allow it under Configuration.'
            : people
          : active.length === 0
            ? 'No account of the organisation is connected yet.'
            : 'The organisation’s account is connected.'
  const onOrOff = scope === 'org' && (
    <OnOffStrip
      state={!integration.available ? 'setup' : on ? 'on' : 'off'}
      words={meaning}
      action={
        <>
          {/* Not on, where the admin has no Connect of their own that would turn it back on. */}
          {!installation?.enabled && mayConfigure && !allowedHere && integration.available && (
            <button
              type="button"
              className="btn btn-sm btn-primary pointer-coarse:min-h-11"
              disabled={busy}
              onClick={() =>
                update.mutate({ integrationId: integration.id, body: { enabled: true } })
              }
            >
              Turn on
            </button>
          )}
          {turnOffAccount}
          {/* Nothing of the organisation's to turn off, and still on: people may connect their own. */}
          {active.length === 0 && mayConfigure && on && integration.ownership !== 'org' && (
            <button
              type="button"
              className="btn btn-sm btn-outline pointer-coarse:min-h-11"
              disabled={busy}
              onClick={() => {
                setResult(null)
                setConfirmingOff(true)
              }}
            >
              {TURN_OFF_LABEL}
            </button>
          )}
        </>
      }
    />
  )

  // A choice or key still owed is under Configuration, so the page opens there, and stays once saved.
  const [openedOn] = useState(() =>
    scope === 'org' && (item.needsSetting || (keyWithSettings && action !== 'test'))
      ? 'configuration'
      : undefined
  )
  // Its tools are a long list of their own, so a card that has them is in tabs; any other is short.
  const configurable = mayConfigure && installation ? item.declaredTools : undefined
  const tabs: TabConfig[] = []
  if (configurable && item.products) {
    const shared = { integrationId: integration.id, title: integration.title }
    tabs.push(
      {
        id: 'products',
        label: 'Products',
        content: (
          <IntegrationProducts
            {...shared}
            products={item.products}
            signsIn={integration.auth.includes('oauth2')}
          />
        ),
      },
      {
        id: 'tools',
        label: 'Tools',
        content: (
          <IntegrationProductTools {...shared} products={item.products} tools={configurable} />
        ),
      }
    )
  } else if (configurable) {
    tabs.push({
      id: 'tools',
      label: 'Tools',
      content: (
        <McpToolPicker
          title={integration.title}
          policy={configurable.policy}
          declared={{ integrationId: integration.id, list: configurable }}
        />
      ),
    })
  }

  // On a person's own page they choose for the account they connected.
  if (scope === 'mine' && item.declaredTools && active.length > 0) {
    const its = item.declaredTools
    tabs.push({
      id: 'tools',
      label: 'Tools',
      content: item.products ? (
        <IntegrationProductTools
          integrationId={integration.id}
          title={integration.title}
          products={item.products}
          tools={its}
          own
        />
      ) : (
        <McpToolPicker
          title={integration.title}
          policy={its.policy}
          declared={{ integrationId: integration.id, list: its, own: true }}
        />
      ),
    })
  }

  const ownApp = mayConfigure &&
    integration.auth.includes('oauth2') &&
    !integration.discoversSignIn && (
      <OwnAppSection
        integration={integration}
        installation={installation}
        busy={busy}
        onSave={body => update.mutateAsync({ integrationId: integration.id, body })}
      />
    )

  const configuration = (
    <div className="space-y-4">
      {scope === 'org' && item.settingsForm && (
        <IntegrationSettingsForm
          title={integration.title}
          form={item.settingsForm}
          stored={installation?.settings ?? {}}
          busy={busy}
          keyFields={keyWithSettings ? integration.credentialFields : []}
          hasKey={action === 'test'}
          onSave={async (settings, key) => {
            setResult(null)
            if (settings) {
              await update.mutateAsync({
                integrationId: integration.id,
                body: { settings, ...(key && { enabled: true }) },
              })
            } else await ensureOn()
            if (!key) return
            await connect.mutateAsync({
              integrationId: integration.id,
              body: {
                method: 'api_key',
                owner: 'org',
                fields: key,
                connectionId: active[0]?.id,
              },
            })
          }}
        />
      )}
      {mayConfigure && integration.ownership !== 'org' && installation && (
        <CardSection title="Who can connect">
          {/* One child: each row brings its own padding, and the section would space them apart again. */}
          <div>
            <SettingToggle
              id={`integration-${integration.id}-people-connect`}
              label="Let people connect their own account"
              description="Each person connects theirs under My connections."
              checked={installation.policy.allowUserConnections}
              disabled={busy}
              onChange={checked => {
                setResult(null)
                update.mutate({
                  integrationId: integration.id,
                  body: { policy: { allowUserConnections: checked } },
                })
              }}
            />
            {integration.ownership === 'both' && (
              <ShareOrganisationAccount
                id={`integration-${integration.id}-share`}
                title={integration.title}
                shared={installation.policy.shareOrganisationAccount === true}
                busy={busy}
                onSave={shareOrganisationAccount =>
                  update.mutateAsync({
                    integrationId: integration.id,
                    body: { policy: { shareOrganisationAccount } },
                  })
                }
              />
            )}
            {integration.limitsAccounts && (
              <AllowedDomainsField
                title={integration.title}
                domains={installation.policy.allowedDomains ?? []}
                busy={busy}
                onSave={allowedDomains =>
                  update.mutateAsync({
                    integrationId: integration.id,
                    body: { policy: { allowedDomains } },
                  })
                }
              />
            )}
          </div>
        </CardSection>
      )}

      {scope === 'org' && mayManage && mayChangeUpdates && integration.webhooks && (
        <IntegrationUpdates
          integration={integration}
          connections={connections}
          canReplay={mayChangeUpdates}
          canRotate={mayChangeUpdates}
        />
      )}
      {scope === 'org' && mayChangeUpdates && (
        <IntegrationOutbound integration={integration} installation={installation} />
      )}
      {!needsApp && ownApp}

      <TechnicalDetails>
        <FactGroup>
          <Facts>
            <Fact name="Integration id">
              <span className="break-all">{integration.id}</span>
            </Fact>
            {integration.oauthFlows.length > 0 && (
              <Fact name="Sign-in">{integration.oauthFlows.join(', ')}</Fact>
            )}
            {!item.declaredTools &&
              integration.usedWithoutAsking &&
              integration.usedWithoutAsking.length > 0 && (
                <Fact name="Used without asking in">
                  <ShowMore items={integration.usedWithoutAsking} noun="tools used without asking">
                    {shown => (
                      <ul className="space-y-0.5">
                        {shown.map(u => (
                          <li key={u.tool}>
                            <span className="break-all">{u.tool}</span> (
                            {u.surfaces.map(s => SURFACE_WORDS[s] ?? s).join(', ')})
                          </li>
                        ))}
                      </ul>
                    )}
                  </ShowMore>
                </Fact>
              )}
          </Facts>
        </FactGroup>
        {connections.length === 0 ? (
          <NothingConnected />
        ) : (
          connections.map(c => (
            <ConnectionFacts key={c.id} connection={c} heading={several ? c.label : 'Connection'} />
          ))
        )}
        {scope === 'org' && mayManage && mayChangeUpdates && integration.webhooks && (
          <IntegrationUpdatesFacts integration={integration} />
        )}
        {scope === 'org' && mayChangeUpdates && (
          <IntegrationOutboundFacts integration={integration} installation={installation} />
        )}
      </TechnicalDetails>
    </div>
  )

  return (
    <li className="space-y-4" aria-label={integration.title}>
      <CardHeader
        mark={<IntegrationMark title={integration.title} iconUrl={integration.iconUrl} />}
        title={integration.title}
        status={
          <>
            {!peopleOnly && !needsApp && <StatusBadge status={status} off={off} />}
            {checked && <span className="text-xs text-muted">{checked}</span>}
          </>
        }
        sentence={
          <>
            <Sentence
              item={item}
              status={status}
              problemCode={connectionToAct(connections, status)?.lastProblem?.code}
              showProblem={!(failed && !several)}
            />
            {owed && !several && <Owed words={why(owed)} />}
            {reason && <p className="text-sm text-muted">{reason}</p>}
          </>
        }
        outcome={several ? undefined : <TestOutcome title={integration.title} result={result} />}
        actions={actions}
      >
        {onOrOff}
        {/* The Products tab says it of each product. */}
        {permissions.length > 0 && !(configurable && item.products) && (
          <CardBlock title="What it can do">
            <ul className="list-disc space-y-0.5 pl-5 text-sm text-secondary">
              {permissions.map(p => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </CardBlock>
        )}
        {mayConfigure && integration.baseUrl && (
          <div className="border-t border-[color:var(--border-subtle)] pt-4">
            <BaseUrlField
              field={integration.baseUrl}
              installation={installation}
              busy={busy}
              inputId={addressFieldId(integration.id)}
              onSave={baseUrl =>
                update.mutateAsync({ integrationId: integration.id, body: { baseUrl } })
              }
            />
          </div>
        )}
        {several && (
          <CardBlock title="Connected accounts">
            <ul className={ROWS_CLASS}>
              {connections.map(c => (
                <ConnectionRow
                  key={c.id}
                  title={integration.title}
                  connection={c}
                  owed={why(c)}
                  result={result?.connectionId === c.id ? result : null}
                  canAct={mayManage && ready}
                  busy={busy}
                  testing={testingId === c.id}
                  canReconnect={integration.auth.some(a => a !== 'none')}
                  onTest={() => runTest(c.id)}
                  onReconnect={() => void start(c.id)}
                  onTurnOff={() => {
                    setResult(null)
                    setConfirming(c)
                  }}
                />
              ))}
            </ul>
          </CardBlock>
        )}
      </CardHeader>

      {/* Nothing else can be used before it: it comes first, and joins Configuration once saved. */}
      {needsApp && ownApp}
      {/* Over every tab: the page may say On, and open on Products, while no tool reaches anybody. */}
      {installation?.enabled && configurable?.policy === 'off' && (
        <ToolsTurnedOff title={integration.title} />
      )}
      {tabs.length > 0 ? (
        // Kept mounted: a half-typed domain or App ID outlives a look at another tab.
        <URLTabs
          param="view"
          defaultTab={openedOn}
          keepMounted
          tabs={[
            ...tabs,
            {
              id: 'configuration',
              label: scope === 'mine' ? 'Details' : 'Configuration',
              content: configuration,
            },
          ]}
        />
      ) : (
        configuration
      )}

      <ConnectMethodChoice
        open={choosingFor !== null}
        title={integration.title}
        methods={methods}
        onClose={() => setChoosingFor(null)}
        onChoose={method => {
          setChoosingFor(null)
          void start(choosingFor?.connectionId, method)
        }}
      />
      {!keyWithSettings && (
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
      )}
      <ConfirmModal
        isOpen={confirmingOff}
        title={`Turn off ${integration.title}?`}
        message={`${integration.title} is turned off for everyone, and its tools leave chat and agents, until an admin connects it again. What it already collected stays.`}
        confirmText={TURN_OFF_LABEL}
        confirmButtonClass="btn-error"
        isLoading={update.isPending}
        onCancel={() => setConfirmingOff(false)}
        onConfirm={() =>
          update.mutate(
            { integrationId: integration.id, body: { enabled: false } },
            { onSuccess: () => setConfirmingOff(false) }
          )
        }
      />
      <ConfirmModal
        isOpen={confirming !== null}
        title={`Turn off ${integration.title}?`}
        message={
          turnsIntegrationOff(confirming)
            ? `${integration.title} is turned off for everyone, and its tools leave chat and agents, until an admin connects it again. What it already collected stays.`
            : `${integration.title} stops working until someone connects it again. What it already collected stays.`
        }
        confirmText={TURN_OFF_LABEL}
        confirmButtonClass="btn-error"
        isLoading={turnOff.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (!confirming) return
          const offForEveryone = turnsIntegrationOff(confirming)
          turnOff.mutate(confirming.id, {
            onSuccess: async () => {
              if (offForEveryone) {
                await update.mutateAsync({
                  integrationId: integration.id,
                  body: { enabled: false },
                })
              }
              setConfirming(null)
            },
          })
        }}
      />
    </li>
  )
}

/** What the redirect said, once, above the cards. */
export function Outcome({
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

/**
 * What the sign-in redirect said (`?connected=<id>` or `?integration_error=<code>`), kept in the
 * page and cleared from the address, so a reload does not show it again.
 */
export function useRedirectOutcome() {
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
  return { outcome, dismiss: () => setOutcome({ connected: null, error: null }) }
}

export function IntegrationCards({
  scope,
  returnTo,
  errorWords,
  only,
  hideWhenEmpty,
}: IntegrationCardsProps) {
  const { data, isLoading } = useIntegrationOverview()
  const { outcome, dismiss } = useRedirectOutcome()
  if (isLoading || !data) return <SectionPanelSkeleton rows={3} />
  const items = data.items.filter(item =>
    only !== undefined && item.integration.id !== only
      ? false
      : scope === 'org'
        ? true
        : takesPersonalAccount(item)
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
        onDismiss={dismiss}
      />
      {items.length === 0 ? (
        hideWhenEmpty ? null : (
          <EmptyState
            icon={LinkIcon}
            message="Nothing to connect yet"
            description={
              scope === 'mine'
                ? 'When your administrator allows it, the accounts you can connect appear here.'
                : only !== undefined
                  ? 'This integration is not available.'
                  : 'This app has no integrations to connect.'
            }
          />
        )
      ) : (
        <ul className="space-y-10">
          {items.map(item => (
            <Card key={item.integration.id} item={item} scope={scope} returnTo={returnTo} />
          ))}
        </ul>
      )}
    </>
  )
}
