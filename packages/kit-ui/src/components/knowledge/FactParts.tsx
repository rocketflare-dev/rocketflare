/**
 * The pieces every knowledge-facts surface shows a fact with — the entity page, the review
 * list on the Knowledge page, and (the badge alone) the chat's entity cards:
 *
 * - `FactStateBadge` — the state, in `.status-badge` tones;
 * - `FactItem` — one fact to decide on: value, buttons, source and passage;
 * - `FactEvidence` — the document a fact was read from and the passage;
 * - `factValueLabel` / `factLabel` — the value and its key as a person writes them;
 * - `FactDoubt` — the inline "Is this still right?": Confirm, Not right (reject) and, on a
 *   conflicting fact, Use this one (prefer) and, on the latest side, It changed to this (replace). Only for the item's reviewer or a manager; anyone
 *   else gets one sentence, never a disabled control. No success toast — the item updates in
 *   place when the `['knowledge']` family refetches; a 409 is `alert-info`.
 *
 * Markdown-free (a quote is document text: rendered verbatim), and NOT in the eager
 * `components/shared` barrel — every importer is a lazy page.
 */
import { ArrowPathIcon, CheckIcon, HandThumbUpIcon, XMarkIcon } from '@heroicons/react/24/outline'
import {
  entityPath,
  type Fact,
  type FactReviewAction,
  type FactState,
  factStart,
  OPEN_REVIEW_FACT_STATES,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { format } from 'date-fns'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { formatDate } from '../../display/format'
import { useAuth } from '../../hooks/useAuth'
import { isStaleItem, useReviewFact } from '../../hooks/useKnowledge'
import { usePermissions } from '../../hooks/usePermissions'
import { Provenance, ProvenanceQuote, sourceFromFact } from '../shared'

const STATE_LABELS: Record<FactState, string> = {
  accepted: 'Accepted',
  unconfirmed: 'Unconfirmed',
  conflicting: 'Conflicting',
  superseded: 'Superseded',
  rejected: 'Rejected',
}

/** `.status-badge` tones from styles/kit.css: open states are "waiting for a person", history is grey. */
const STATE_TONE: Record<FactState, string> = {
  accepted: 'accepted',
  unconfirmed: 'awaiting-review',
  conflicting: 'awaiting-review',
  superseded: 'archived',
  rejected: 'rejected',
}

export function FactStateBadge({ state }: { state: FactState }) {
  return (
    <span className="status-badge" data-status={STATE_TONE[state]}>
      {STATE_LABELS[state]}
    </span>
  )
}

/** `monthly_fee_gbp` → "Monthly fee gbp". */
export function factKeyLabel(key: string): string {
  const words = key.replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** `monthly_fee_gbp` ends in the currency its number is in. */
const MONEY_KEY = /_(gbp|usd|eur|aud|cad|chf|nzd|sek|nok|dkk|jpy)$/
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** The currency a key's amounts are in (`monthly_fee_gbp` → `GBP`). */
export const currencyOf = (key: string) => MONEY_KEY.exec(key)?.[1]?.toUpperCase()

const moneyOf = (fact: Pick<Fact, 'key' | 'value'>) =>
  typeof fact.value === 'number' ? currencyOf(fact.key) : undefined

/** The value as a person writes it: "14 Mar 2027", "£285", "Yes"; anything else as it was read. */
export function factValueLabel(fact: Pick<Fact, 'key' | 'value' | 'valueText'>): string {
  const { value, valueText } = fact
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  const currency = moneyOf(fact)
  if (currency && typeof value === 'number')
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      trailingZeroDisplay: 'stripIfInteger',
    } as Intl.NumberFormatOptions).format(value)
  const day = DAY.exec(valueText)
  if (day) {
    // A calendar day has no time zone: built from its parts, never parsed as midnight UTC.
    const date = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    if (date.getDate() === Number(day[3])) return format(date, 'd MMM yyyy')
  }
  return valueText
}

/** The key's name beside {@link factValueLabel}: a currency the value already shows is left out. */
export function factLabel(fact: Pick<Fact, 'key' | 'value'>): string {
  return factKeyLabel(moneyOf(fact) ? fact.key.replace(MONEY_KEY, '') : fact.key)
}

export const isOpenFact = (state: FactState) =>
  (OPEN_REVIEW_FACT_STATES as readonly FactState[]).includes(state)

/** "from 1 Jan 2026", "until …", "1 Jan 2026 – 31 Dec 2026", or null when the source gave none. */
export function validityLabel(fact: Pick<Fact, 'validFrom' | 'validTo'>): string | null {
  const { validFrom, validTo } = fact
  if (validFrom && validTo) return `${formatDate(validFrom)} – ${formatDate(validTo)}`
  if (validFrom) return `from ${formatDate(validFrom)}`
  if (validTo) return `until ${formatDate(validTo)}`
  return null
}

/** May the signed-in person settle an item addressed to `reviewerUserId`? The route's own rule. */
export function useCanSettle() {
  const { user } = useAuth()
  const { can } = usePermissions()
  const manager = can('manage', 'KnowledgeFact')
  const updater = can('update', 'KnowledgeFact')
  return (reviewerUserId: string | null) =>
    updater && (manager || (reviewerUserId !== null && reviewerUserId === user?.id))
}

/** A button in these lists: the kit's small size, a fingertip high on a touch screen. */
export const FACT_BUTTON = 'btn btn-sm gap-1.5 pointer-coarse:min-h-11'

/**
 * Could the others have been true until this one was? Offered on the side that starts last. On two
 * of one day it is a person's call, so both offer it.
 */
export function mayHaveReplaced(fact: Fact, others: readonly Fact[]): boolean {
  const sides = others.filter(o => fact.conflictsWith.includes(o.id))
  return sides.length > 0 && sides.every(o => factStart(o) <= factStart(fact))
}

export function FactDoubt({
  fact,
  others = [],
  className = 'mt-2',
  question = true,
}: {
  fact: Fact
  /** What it may disagree with, where the page has it: what "It changed to this" is about. */
  others?: readonly Fact[]
  className?: string
  /** False where the item around it already says what is in doubt: the buttons alone. */
  question?: boolean
}) {
  const canSettle = useCanSettle()
  const review = useReviewFact()
  const [changing, setChanging] = useState(false)
  if (!isOpenFact(fact.state)) return null
  if (!canSettle(fact.reviewerUserId)) {
    return (
      <p className={`text-xs text-muted ${className}`}>
        Waiting for the person who added its document to check it.
      </p>
    )
  }
  const busy = review.isPending && review.variables?.factId === fact.id
  const act = (action: FactReviewAction) => review.mutate({ factId: fact.id, action })
  const conflicting = fact.state === 'conflicting'
  const replaces = conflicting && mayHaveReplaced(fact, others)
  return (
    <div className={className} data-testid={`fact-doubt-${fact.id}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {question && <span className="text-xs text-secondary">Is this still right?</span>}
        <span className="flex flex-wrap items-center gap-1">
          {conflicting ? (
            <button
              type="button"
              className={`${FACT_BUTTON} btn-outline`}
              disabled={busy}
              onClick={() => act('prefer')}
            >
              <HandThumbUpIcon className="w-4 h-4" />
              Use this one
            </button>
          ) : (
            <button
              type="button"
              className={`${FACT_BUTTON} btn-outline`}
              disabled={busy}
              onClick={() => act('confirm')}
            >
              <CheckIcon className="w-4 h-4" />
              Confirm
            </button>
          )}
          {replaces && (
            <button
              type="button"
              className={`${FACT_BUTTON} btn-outline`}
              disabled={busy}
              aria-expanded={changing}
              title="The other was right until this one was"
              onClick={() => setChanging(open => !open)}
            >
              <ArrowPathIcon className="w-4 h-4" />
              It changed to this
            </button>
          )}
          <button
            type="button"
            className={`${FACT_BUTTON} btn-ghost`}
            disabled={busy}
            onClick={() => act('reject')}
          >
            <XMarkIcon className="w-4 h-4" />
            Not right
          </button>
        </span>
      </div>
      {replaces && changing && (
        <ChangedSince
          start={factStart(fact)}
          busy={busy}
          onSave={since => review.mutate({ factId: fact.id, action: 'replace', since })}
          onCancel={() => setChanging(false)}
        />
      )}
      {review.isError && isStaleItem(review.error) && review.variables?.factId === fact.id && (
        <p role="status" className="alert alert-info text-xs mt-2 py-1.5">
          {review.error.message} — showing it as it stands now.
        </p>
      )}
    </div>
  )
}

/** Since when the new value holds: its source's date to start from, for a person to correct. */
function ChangedSince({
  start,
  busy,
  onSave,
  onCancel,
}: {
  start: string
  busy: boolean
  onSave: (since: string) => void
  onCancel: () => void
}) {
  const id = useId()
  const [since, setSince] = useState(start)
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={e => {
        e.preventDefault()
        if (since) onSave(since)
      }}
    >
      <label htmlFor={id} className="text-xs text-secondary">
        Since
      </label>
      <input
        id={id}
        type="date"
        className="input input-sm w-40 pointer-coarse:min-h-11"
        value={since}
        onChange={e => setSince(e.target.value)}
        required
      />
      <button type="submit" className={`${FACT_BUTTON} btn-primary`} disabled={busy || !since}>
        Save
      </button>
      <button type="button" className={`${FACT_BUTTON} btn-ghost`} onClick={onCancel}>
        Cancel
      </button>
    </form>
  )
}

/** A fact's value, linked to its page when it names something we keep facts about. */
export function FactValue({ fact }: { fact: Fact }) {
  const label = factValueLabel(fact)
  if (!fact.valueEntity) return label
  return (
    <Link to={entityPath(fact.valueEntity.type, fact.valueEntity.id)} className="link link-primary">
      {label}
    </Link>
  )
}

/** Where one fact was read: its document and date, then the passage; or who set it by hand. */
export function FactEvidence({ fact, brief = false }: { fact: Fact; brief?: boolean }) {
  const source = sourceFromFact(fact.source, formatDate(fact.observedAt))
  if (fact.source.setBy) {
    return (
      <p className="text-sm text-secondary">
        Set by {fact.source.setBy.name}, {formatDate(fact.observedAt)}
      </p>
    )
  }
  return (
    <div className="min-w-0">
      {/* Brief: two lines of the passage, and the document's name opens it there. */}
      <Provenance
        layout="inline"
        sources={[{ ...source, quote: null, to: (brief && source.quoteTo) || source.to }]}
      />
      <ProvenanceQuote
        quote={source.quote}
        to={brief ? null : source.quoteTo}
        className={`mt-0.5! border-0 bg-transparent p-0! ${brief ? '[&_blockquote]:line-clamp-2' : ''}`}
      />
    </div>
  )
}

/**
 * One fact to decide on, value first: the value with its buttons, and the passage it was read
 * from. Wide, that is one line of three columns; where its own box is narrow (one side of a
 * disagreement beside the other) the passage goes under the value. A side of a disagreement has up to
 * three buttons, so they always sit in a row under it, at one height on both sides.
 */
export function FactItem({
  fact,
  others,
  showKey = false,
}: {
  fact: Fact
  /** The other sides of its disagreement. */
  others?: readonly Fact[]
  showKey?: boolean
}) {
  const validity = validityLabel(fact)
  const oneOfSeveral = Boolean(others?.length)
  return (
    <div className="@container" data-fact={fact.id}>
      <div
        className={`grid items-start gap-x-4 gap-y-1 ${
          oneOfSeveral
            ? ''
            : '@sm:grid-cols-[minmax(0,1fr)_auto] @2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]'
        }`}
      >
        <div className="min-w-0">
          {showKey && <p className="text-xs text-muted">{factLabel(fact)}</p>}
          <p className="text-base font-semibold break-words">
            <FactValue fact={fact} />
          </p>
          {validity && <p className="text-xs text-muted">{validity}</p>}
        </div>
        <FactDoubt
          fact={fact}
          others={others}
          question={false}
          className={
            oneOfSeveral
              ? 'order-last mt-1'
              : 'max-w-60 @max-sm:order-last @2xl:col-start-3 @2xl:row-start-1'
          }
        />
        <div
          className={`min-w-0 ${
            oneOfSeveral ? '' : '@sm:col-span-2 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1'
          }`}
        >
          <FactEvidence fact={fact} brief />
        </div>
      </div>
    </div>
  )
}
