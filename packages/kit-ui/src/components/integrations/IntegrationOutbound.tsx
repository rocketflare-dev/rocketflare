/**
 * "Sends to <Vendor>", under an integration card's Details: what this app tells the vendor, one
 * dense line each (what it sends, a switch with On or Off beside it, when it last sent, a plain
 * status), and under "Recent sends" what went out, with Replay. The developer declares each one;
 * the only control an admin has over one is its switch (and Turn on again, which is the same
 * switch). Nothing here edits one.
 *
 * Words: the main lines never say webhook, payload, endpoint, HMAC or digest. Ids and the event
 * sit behind "Technical details".
 */
import { InformationCircleIcon } from '@heroicons/react/24/outline'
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
import { ConfirmModal } from '../shared'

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
  vendor,
  address,
  busy,
  onSet,
}: {
  line: OutboundLine
  vendor: string
  /** What an admin-entered address is now, when this one sends to it. */
  address: string | null
  busy: boolean
  onSet: (on: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [missing, setMissing] = useState(false)
  const status = statusOf(line)
  const needsAddress = line.target !== 'hosts' && !address
  const panel = `outbound-${line.integrationId}-${line.key}-about`
  const turnOn = () => {
    if (needsAddress) {
      setMissing(true)
      return
    }
    setMissing(false)
    onSet(true)
  }
  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 truncate text-sm">{line.title}</p>
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-circle shrink-0 text-muted pointer-coarse:min-h-11"
          aria-label={`About ${line.title}`}
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen(o => !o)}
        >
          <InformationCircleIcon className="size-4" aria-hidden />
        </button>
        <span className="flex-1" />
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
              className="btn btn-xs btn-ghost pointer-coarse:min-h-11"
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
                className="link"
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
      {open && (
        <div id={panel} className="surface-inset mt-1 space-y-1 px-3 py-2 text-sm">
          <p className="text-secondary">
            {vendor} is told: {line.title.charAt(0).toLowerCase()}
            {line.title.slice(1)}.
          </p>
          {line.target !== 'hosts' && (
            <p className="break-all text-muted">
              {address ? `It goes to ${address}.` : 'It goes to the address you enter above.'}
            </p>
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
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5 text-sm">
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
          className="btn btn-xs btn-ghost pointer-coarse:min-h-11"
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
    <section className="space-y-3" aria-label={`Sends to ${vendor}`}>
      <h4 className="text-sm font-semibold">Sends to {vendor}</h4>
      <ul
        className="divide-y divide-[color:var(--border-subtle)]"
        aria-label={`What is sent to ${vendor}`}
      >
        {items.map(line => (
          <OutboundRow
            key={line.key}
            line={line}
            vendor={vendor}
            address={address}
            busy={busyKey === line.key}
            onSet={enabled => set.mutate({ integrationId: integration.id, key: line.key, enabled })}
          />
        ))}
      </ul>

      <details>
        <summary className="cursor-pointer text-sm text-muted">Recent sends</summary>
        <div className="mt-1 space-y-2">
          {log.isPending ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : sends.length === 0 ? (
            <p className="text-sm text-muted">Nothing has been sent to {vendor} yet.</p>
          ) : (
            <ul
              className="divide-y divide-[color:var(--border-subtle)]"
              aria-label={`Recent sends to ${vendor}`}
            >
              {sends.map(item => (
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
          {sends.length < total && (
            <button
              type="button"
              className="btn btn-xs btn-ghost pointer-coarse:min-h-11"
              disabled={log.isFetching}
              onClick={() => setSize(n => n + PAGE)}
            >
              Show more
            </button>
          )}
          <details>
            <summary className="cursor-pointer text-xs text-muted">Technical details</summary>
            <ul className="mt-1 space-y-0.5 text-xs text-muted">
              {items.map(l => (
                <li key={l.key} className="break-all">
                  {l.key} · follows {l.event} · sends to{' '}
                  {l.target !== 'hosts' ? (address ?? 'an address not entered yet') : 'the vendor'}
                  {l.consecutiveFailures > 0 ? ` · ${l.consecutiveFailures} failed in a row` : ''}
                </li>
              ))}
              {sends.map(s => (
                <li key={s.id} className="break-all">
                  {s.id} · event {s.eventId}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </details>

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
    </section>
  )
}
