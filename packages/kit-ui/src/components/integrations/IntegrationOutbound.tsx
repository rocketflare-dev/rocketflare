/**
 * "Sends to <Vendor>", a section of an integration card: what this app tells the vendor, one dense
 * line each (what it sends, a switch with On or Off beside it, when it last sent, a plain status),
 * and under "Recent sends" what went out, the latest few with Show more, with Replay. The developer
 * declares each one; the only control an admin has over one is its switch (and Turn on again, which
 * is the same switch). Nothing here edits one.
 *
 * Words: the main lines never say webhook, payload, endpoint, HMAC or digest. Ids, the event and the
 * address are `IntegrationOutboundFacts`, in the card's "Technical details".
 */
import type {
  IntegrationDescriptor,
  IntegrationInstallation,
  IntegrationOutboundDelivery,
  IntegrationOutbound as OutboundLine,
} from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import { formatDateTime, timeAgo } from '../../display/format'
import {
  useIntegrationOutbound,
  useIntegrationOutboundDeliveries,
  useReplayIntegrationOutboundDelivery,
  useSetIntegrationOutbound,
} from '../../hooks/useIntegrations'
import { ConfirmModal, EmptyState, ShowMore, SkeletonRows } from '../shared'
import { CardBlock, CardSection, Fact, FactGroup, Facts, ROWS_CLASS } from './CardSection'

const PAGE = 10

/** The id of the address field on the card, so a line here can point at it. */
export const addressFieldId = (integrationId: string) => `integration-${integrationId}-address`

/** The switch, with its state in words beside it: On or Off. */
function OnOff({
  checked,
  label,
  busy,
  onChange,
}: {
  checked: boolean
  label: string
  busy: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className="flex shrink-0 items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="toggle toggle-sm toggle-primary"
        aria-label={label}
        checked={checked}
        disabled={busy}
        onChange={e => onChange(e.target.checked)}
      />
      <span className={`w-6 ${checked ? 'font-medium' : 'text-muted'}`} aria-hidden>
        {checked ? 'On' : 'Off'}
      </span>
    </label>
  )
}

function lastSentWords(line: OutboundLine): string {
  return line.lastSentAt ? `Last sent ${timeAgo(line.lastSentAt)}` : 'Not sent yet'
}

/** The plain status of a line, or null when there is nothing to say (it is simply off). */
function statusOf(line: OutboundLine): { words: string; bad: boolean } | null {
  if (!line.enabled && line.disabledReason) {
    return { words: `Turned off automatically: ${line.disabledReason}`, bad: true }
  }
  if (!line.enabled) return null
  if (line.lastError) return { words: `Failing: ${line.lastError}`, bad: true }
  return { words: 'Working', bad: false }
}

function OutboundRow({
  line,
  address,
  busy,
  onSet,
}: {
  line: OutboundLine
  /** What an admin-entered address is now, when this one sends to it. */
  address: string | null
  busy: boolean
  onSet: (on: boolean) => void
}) {
  const [missing, setMissing] = useState(false)
  const status = statusOf(line)
  const needsAddress = line.target !== 'hosts' && !address
  const turnOn = () => {
    if (needsAddress) {
      setMissing(true)
      return
    }
    setMissing(false)
    onSet(true)
  }
  return (
    <li className="py-2.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="min-w-0 flex-1 basis-48 truncate text-sm font-medium">{line.title}</p>
        <time
          className="shrink-0 text-sm text-muted"
          dateTime={line.lastSentAt?.toISOString()}
          title={line.lastSentAt ? formatDateTime(line.lastSentAt) : undefined}
        >
          {lastSentWords(line)}
        </time>
        <OnOff
          checked={line.enabled}
          label={line.title}
          busy={busy}
          onChange={on => (on ? turnOn() : onSet(false))}
        />
      </div>
      {(status || missing) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {status && (
            <span className={status.bad ? 'text-error' : 'text-muted'}>{status.words}</span>
          )}
          {!line.enabled && line.disabledReason && (
            <button
              type="button"
              className="btn btn-xs btn-outline pointer-coarse:min-h-11"
              disabled={busy}
              onClick={turnOn}
            >
              Turn on again
            </button>
          )}
          {missing && (
            <span role="status">
              Enter the address first.{' '}
              <button
                type="button"
                className="btn btn-xs btn-outline pointer-coarse:min-h-11"
                onClick={() => {
                  const field = document.getElementById(addressFieldId(line.integrationId))
                  field?.scrollIntoView?.({ block: 'center' })
                  field?.focus()
                }}
              >
                Go to the address
              </button>
            </span>
          )}
        </div>
      )}
    </li>
  )
}

function sendWords(d: IntegrationOutboundDelivery): { words: string; bad: boolean } {
  if (d.status === 'sent') return { words: 'Sent', bad: false }
  if (d.status === 'pending') return { words: 'Sending', bad: false }
  return { words: d.lastStatusCode ? `Failed (${d.lastStatusCode})` : 'Failed', bad: true }
}

function LogRow({
  item,
  title,
  busy,
  onReplay,
}: {
  item: IntegrationOutboundDelivery
  title: string
  busy: boolean
  onReplay: () => void
}) {
  const at = item.createdAt
  const state = sendWords(item)
  return (
    <li className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5 text-sm">
      <time
        className="w-20 shrink-0 text-muted"
        dateTime={at.toISOString()}
        title={formatDateTime(at)}
      >
        {timeAgo(at)}
      </time>
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className={`shrink-0 ${state.bad ? 'text-error' : ''}`}>{state.words}</span>
      <span className="shrink-0 text-muted">
        {item.attempts} {item.attempts === 1 ? 'try' : 'tries'}
      </span>
      {item.status !== 'pending' && (
        <button
          type="button"
          className="btn btn-xs btn-outline pointer-coarse:min-h-11"
          disabled={busy}
          aria-label={`Replay the send from ${formatDateTime(at)}`}
          onClick={onReplay}
        >
          {busy ? 'Replaying…' : 'Replay'}
        </button>
      )}
    </li>
  )
}

export function IntegrationOutbound({
  integration,
  installation,
}: {
  integration: IntegrationDescriptor
  installation: IntegrationInstallation | null
}) {
  const [size, setSize] = useState(PAGE)
  const [replaying, setReplaying] = useState<IntegrationOutboundDelivery | null>(null)
  const lines = useIntegrationOutbound(integration.id)
  const log = useIntegrationOutboundDeliveries(
    integration.id,
    size,
    (lines.data?.items.length ?? 0) > 0
  )
  const set = useSetIntegrationOutbound()
  const replay = useReplayIntegrationOutboundDelivery()
  const items = lines.data?.items ?? []
  if (items.length === 0) return null

  const vendor = integration.title
  const titleOf = (key: string) => items.find(l => l.key === key)?.title ?? key
  const sends = log.data?.items ?? []
  const total = log.data?.pagination.total ?? sends.length
  const address = installation?.baseUrl ?? null
  const busyKey = set.isPending ? set.variables?.key : null
  const replayingId = replay.isPending ? replay.variables : null

  return (
    <CardSection
      title={`Sends to ${vendor}`}
      description={`What this app tells ${vendor}. Turn each one on or off.`}
    >
      <ul className={ROWS_CLASS} aria-label={`What is sent to ${vendor}`}>
        {items.map(line => (
          <OutboundRow
            key={line.key}
            line={line}
            address={address}
            busy={busyKey === line.key}
            onSet={enabled => set.mutate({ integrationId: integration.id, key: line.key, enabled })}
          />
        ))}
      </ul>

      <CardBlock title="Recent sends">
        {log.isPending ? (
          <SkeletonRows rows={3} />
        ) : sends.length === 0 ? (
          <EmptyState
            size="sm"
            message={`Nothing has been sent to ${vendor} yet.`}
            description="Each send appears here, with Replay."
          />
        ) : (
          <ShowMore
            items={sends}
            noun="recent sends"
            more={
              sends.length < total
                ? {
                    onMore: () => setSize(n => n + PAGE),
                    pending: log.isFetching,
                    count: Math.min(PAGE, total - sends.length),
                  }
                : undefined
            }
          >
            {shown => (
              <ul className={ROWS_CLASS} aria-label={`Recent sends to ${vendor}`}>
                {shown.map(item => (
                  <LogRow
                    key={item.id}
                    item={item}
                    title={titleOf(item.key)}
                    busy={replayingId === item.id}
                    onReplay={() => setReplaying(item)}
                  />
                ))}
              </ul>
            )}
          </ShowMore>
        )}
      </CardBlock>

      <ConfirmModal
        isOpen={replaying !== null}
        title="Send this again?"
        message={`This sends ${replaying ? titleOf(replaying.key).toLowerCase() : ''} to ${vendor} again, as it would be sent now.`}
        confirmText="Replay"
        isLoading={replay.isPending}
        onCancel={() => setReplaying(null)}
        onConfirm={() =>
          replaying && replay.mutate(replaying.id, { onSuccess: () => setReplaying(null) })
        }
      />
    </CardSection>
  )
}

/**
 * The sends' technical facts, for the card's "Technical details": each line's key, the event it
 * follows and where it goes, and the ids of the latest sends. It reads the same queries as the
 * section, so it asks the server for nothing more.
 */
export function IntegrationOutboundFacts({
  integration,
  installation,
}: {
  integration: IntegrationDescriptor
  installation: IntegrationInstallation | null
}) {
  const lines = useIntegrationOutbound(integration.id)
  const items = lines.data?.items ?? []
  const log = useIntegrationOutboundDeliveries(integration.id, PAGE, items.length > 0)
  if (items.length === 0) return null
  const address = installation?.baseUrl ?? null
  const sends = log.data?.items ?? []
  return (
    <FactGroup title={`Sends to ${integration.title}`}>
      <Facts>
        {items.map(l => (
          <Fact key={l.key} name={<span className="break-all">{l.key}</span>}>
            <span className="break-all">
              follows {l.event} · sends to{' '}
              {l.target !== 'hosts' ? (address ?? 'an address not entered yet') : 'the vendor'}
              {l.consecutiveFailures > 0 ? ` · ${l.consecutiveFailures} failed in a row` : ''}
            </span>
          </Fact>
        ))}
        {sends.length > 0 && (
          <Fact name="Recent send ids">
            <ShowMore items={sends} noun="send ids">
              {shown => (
                <ul className="space-y-0.5" aria-label={`Recent send ids for ${integration.title}`}>
                  {shown.map(s => (
                    <li key={s.id} className="break-all">
                      {s.id} · event {s.eventId}
                    </li>
                  ))}
                </ul>
              )}
            </ShowMore>
          </Fact>
        )}
      </Facts>
    </FactGroup>
  )
}
