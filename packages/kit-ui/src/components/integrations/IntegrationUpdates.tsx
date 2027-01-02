/**
 * "Updates from <Vendor>", a section of an integration card: the address to give the vendor, with
 * Copy; where the vendor is told by the app, whether updates are on; Rotate secret; and under
 * "Recent updates" what the vendor has sent, newest first, the latest few with Show more, one dense
 * line each (when, a plain status, what it became). Replay runs a finished or failed update again,
 * for whoever may change the integration.
 *
 * Words: the main lines never say webhook, endpoint, payload, signature or subscription. Ids and the
 * vendor's own details are `IntegrationUpdatesFacts`, in the card's "Technical details". A secret is
 * shown once, in the answer to Rotate secret, and never again.
 */
import type {
  IntegrationConnection,
  IntegrationDescriptor,
  IntegrationInboxItem,
  IntegrationWebhookEndpoint,
} from '@rocketflare/kit-contracts/integrations'
import { integrationWebhookAppPath } from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import { Link } from 'react-router'
import { formatDateTime, timeAgo } from '../../display/format'
import { useFlash } from '../../hooks/useFlash'
import {
  useIntegrationDeliveries,
  useIntegrationDelivery,
  useIntegrationWebhookEndpoints,
  useReplayIntegrationDelivery,
  useRotateIntegrationWebhookSecret,
} from '../../hooks/useIntegrations'
import { ConfirmModal, EmptyState, ShowMore, SkeletonRows } from '../shared'
import { CardBlock, CardSection, Fact, FactGroup, Facts, ROWS_CLASS } from './CardSection'

const PAGE = 10

/** How long a rotated-out secret keeps working, in the words the confirmation uses. */
const OVERLAP = '24 hours'

/** A button that copies `value` and says so in place, for a moment. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, flashCopied] = useFlash<true>()
  return (
    <button
      type="button"
      className="btn btn-sm btn-outline pointer-coarse:min-h-11"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          flashCopied(true)
        } catch {
          // The text is selectable beside the button.
        }
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

/** What the update became, from its thread: the runs it started, each a link. */
function BecameCell({ item }: { item: IntegrationInboxItem }) {
  const wantsRuns = item.status === 'processed' && item.eventCount > 0
  const thread = useIntegrationDelivery(item.id, wantsRuns)
  if (item.status === 'failed') return <span className="text-muted">No action</span>
  if (item.status === 'received') return <span className="text-muted">Working on it</span>
  if (!wantsRuns) return <span className="text-muted">No action</span>
  if (!thread.data) return <span className="text-muted">…</span>
  const runs = thread.data.runIds
  if (runs.length === 0) return <span className="text-muted">No action</span>
  if (runs.length === 1) {
    return (
      <Link className="link" to={`/agents/runs/${runs[0]}`}>
        Started 1 run
      </Link>
    )
  }
  return (
    <span>
      Started {runs.length} runs:{' '}
      {runs.map((id, i) => (
        <Link
          key={id}
          className="link mr-1"
          to={`/agents/runs/${id}`}
          aria-label={`Open run ${i + 1}`}
        >
          {i + 1}
        </Link>
      ))}
    </span>
  )
}

function statusWords(item: IntegrationInboxItem): string {
  if (item.status === 'processed') return 'Done'
  if (item.status === 'failed')
    return item.failureReason ? `Failed: ${item.failureReason}` : 'Failed'
  return 'Received'
}

function UpdateRow({
  item,
  canReplay,
  onReplay,
  busy,
}: {
  item: IntegrationInboxItem
  canReplay: boolean
  onReplay: () => void
  busy: boolean
}) {
  const at = item.receivedAt
  return (
    <li className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5 text-sm">
      <time
        className="w-20 shrink-0 text-muted"
        dateTime={at.toISOString()}
        title={formatDateTime(at)}
      >
        {timeAgo(at)}
      </time>
      <span className={item.status === 'failed' ? 'min-w-0 flex-1 text-error' : 'min-w-0 flex-1'}>
        {statusWords(item)}
      </span>
      <span className="shrink-0">
        <BecameCell item={item} />
      </span>
      {canReplay && item.status !== 'received' && (
        <button
          type="button"
          className="btn btn-xs btn-outline pointer-coarse:min-h-11"
          disabled={busy}
          aria-label={`Replay the update from ${formatDateTime(at)}`}
          onClick={onReplay}
        >
          Replay
        </button>
      )}
    </li>
  )
}

/** One address, with whether the vendor is sending to it and Rotate secret. */
function AddressBlock({
  vendor,
  address,
  connectionLabel,
  state,
  onRotate,
  rotating,
}: {
  vendor: string
  address: string
  connectionLabel: string | null
  state: string | null
  onRotate: (() => void) | null
  rotating: boolean
}) {
  return (
    <div className="space-y-2 text-sm">
      {connectionLabel && <p className="font-medium">{connectionLabel}</p>}
      {state && <p className="text-secondary">{state}</p>}
      <div className="space-y-1">
        <p className="text-muted">Address for {vendor}</p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="surface-inset min-w-0 flex-1 basis-64 break-all px-2.5 py-1.5 text-xs">
            {address}
          </code>
          <CopyButton value={address} label={`Copy the address for ${vendor}`} />
          {onRotate && (
            <button
              type="button"
              className="btn btn-sm btn-outline pointer-coarse:min-h-11"
              disabled={rotating}
              onClick={onRotate}
            >
              Rotate secret
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Whether the vendor is sending, in plain words, and what to do when it is not. */
function sendingWords(
  vendor: string,
  subscribes: boolean,
  endpoint: IntegrationWebhookEndpoint
): string {
  if (!subscribes) {
    return `Give this address to ${vendor}, in its own settings, so it can send updates.`
  }
  const lapsed =
    endpoint.subscriptionExpiresAt !== null && endpoint.subscriptionExpiresAt <= new Date()
  return endpoint.subscriptionId && !lapsed
    ? 'Updates on, renews automatically'
    : `Not sending updates yet. Use Test connection above to ask ${vendor} again.`
}

export function IntegrationUpdates({
  integration,
  connections,
  canReplay,
  canRotate,
}: {
  integration: IntegrationDescriptor
  connections: readonly IntegrationConnection[]
  canReplay: boolean
  canRotate: boolean
}) {
  const hooks = integration.webhooks
  const [size, setSize] = useState(PAGE)
  const [replaying, setReplaying] = useState<IntegrationInboxItem | null>(null)
  const [rotating, setRotating] = useState<IntegrationWebhookEndpoint | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const list = useIntegrationDeliveries(integration.id, size, hooks !== null)
  const endpoints = useIntegrationWebhookEndpoints(integration.id, hooks?.mode === 'endpoint')
  const replay = useReplayIntegrationDelivery()
  const rotate = useRotateIntegrationWebhookSecret()
  if (!hooks) return null

  const vendor = integration.title
  const labelOf = (id: string) => connections.find(c => c.id === id)?.label ?? null
  const items = list.data?.items ?? []
  const total = list.data?.pagination.total ?? items.length
  const eps = endpoints.data?.items ?? []
  const origin = typeof window === 'undefined' ? '' : window.location.origin

  return (
    <CardSection
      title={`Updates from ${vendor}`}
      description={`What ${vendor} tells this app, and what each update started.`}
    >
      {hooks.mode === 'app' ? (
        <AddressBlock
          vendor={vendor}
          address={`${origin}${integrationWebhookAppPath(integration.id)}`}
          connectionLabel={null}
          state={`${vendor} sends every organisation's updates to this one address.`}
          onRotate={null}
          rotating={false}
        />
      ) : (
        eps.map(endpoint => (
          <AddressBlock
            key={endpoint.id}
            vendor={vendor}
            address={endpoint.url}
            connectionLabel={eps.length > 1 ? labelOf(endpoint.connectionId) : null}
            state={sendingWords(vendor, hooks.subscribes, endpoint)}
            onRotate={canRotate ? () => setRotating(endpoint) : null}
            rotating={rotate.isPending}
          />
        ))
      )}

      {fresh && (
        <div className="surface-inset space-y-2 px-3 py-3 text-sm" role="status">
          <p className="font-medium">Your new secret</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 basis-64 break-all text-xs">{fresh}</code>
            <CopyButton value={fresh} label="Copy the new secret" />
            <button
              type="button"
              className="btn btn-sm btn-primary pointer-coarse:min-h-11"
              onClick={() => setFresh(null)}
            >
              Done
            </button>
          </div>
          <p className="text-muted">Give it to {vendor} now. You won't see this again.</p>
        </div>
      )}

      <CardBlock title="Recent updates">
        {list.isPending ? (
          <SkeletonRows rows={3} />
        ) : items.length === 0 ? (
          <EmptyState
            size="sm"
            message={`Nothing has arrived from ${vendor} yet.`}
            description="Each update appears here, with what it started."
          />
        ) : (
          <ShowMore
            items={items}
            noun="recent updates"
            more={
              items.length < total
                ? {
                    onMore: () => setSize(n => n + PAGE),
                    pending: list.isFetching,
                    count: Math.min(PAGE, total - items.length),
                  }
                : undefined
            }
          >
            {shown => (
              <ul className={ROWS_CLASS} aria-label={`Recent updates from ${vendor}`}>
                {shown.map(item => (
                  <UpdateRow
                    key={item.id}
                    item={item}
                    canReplay={canReplay}
                    busy={replay.isPending}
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
        title="Run this update again?"
        message={`${vendor}'s update from ${replaying ? formatDateTime(replaying.receivedAt) : ''} is processed again, and anything it started starts again.`}
        confirmText="Replay"
        isLoading={replay.isPending}
        onCancel={() => setReplaying(null)}
        onConfirm={() =>
          replaying && replay.mutate(replaying.id, { onSuccess: () => setReplaying(null) })
        }
      />
      <ConfirmModal
        isOpen={rotating !== null}
        title="Make a new secret?"
        message={`The old secret keeps working for ${OVERLAP}, so there is time to give ${vendor} the new one.`}
        confirmText="Rotate secret"
        isLoading={rotate.isPending}
        onCancel={() => setRotating(null)}
        onConfirm={() =>
          rotating &&
          rotate.mutate(rotating.id, {
            onSuccess: answer => {
              setRotating(null)
              setFresh(answer.secret)
            },
          })
        }
      />
    </CardSection>
  )
}

/**
 * The updates' technical facts, for the card's "Technical details": each address's id, the vendor's
 * reference and when it runs out, and the ids of the latest updates. It reads the same queries as
 * the section, so it asks the server for nothing more.
 */
export function IntegrationUpdatesFacts({ integration }: { integration: IntegrationDescriptor }) {
  const hooks = integration.webhooks
  const list = useIntegrationDeliveries(integration.id, PAGE, hooks !== null)
  const endpoints = useIntegrationWebhookEndpoints(integration.id, hooks?.mode === 'endpoint')
  if (!hooks) return null
  const eps = endpoints.data?.items ?? []
  const items = list.data?.items ?? []
  if (eps.length === 0 && items.length === 0) return null
  return (
    <FactGroup title={`Updates from ${integration.title}`}>
      <Facts>
        {eps.map(e => (
          <Fact key={e.id} name="Address id">
            <span className="break-all">
              {e.id}
              {e.subscriptionId ? ` · vendor reference ${e.subscriptionId}` : ''}
              {e.subscriptionExpiresAt
                ? ` · runs until ${formatDateTime(e.subscriptionExpiresAt)}`
                : ''}
              {e.previousSecretValidUntil
                ? ` · the old secret works until ${formatDateTime(e.previousSecretValidUntil)}`
                : ''}
            </span>
          </Fact>
        ))}
        {items.length > 0 && (
          <Fact name="Recent update ids">
            <ShowMore items={items} noun="update ids">
              {shown => (
                <ul
                  className="space-y-0.5"
                  aria-label={`Recent update ids from ${integration.title}`}
                >
                  {shown.map(i => (
                    <li key={i.id} className="break-all">
                      {i.deliveryId} · {i.eventCount} {i.eventCount === 1 ? 'event' : 'events'}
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
