/**
 * Changing a fact by hand, the same in the entity page's pane and on To review:
 *
 * - `FactActions`: the quiet Change button, and Confirm where nobody has checked an unsure value;
 * - `FactForm`: "What is it now?" for one value, "Which is right now?" where sources disagree, then
 *   what the old value was, and in words what Save does;
 * - `FactSetBy`: who set it and when, with Undo.
 *
 * Only shown to those who may settle every value it sets aside (`useCanSettle`): the server's own
 * rule, so nobody is given a form that is refused. A 409 is information, said beside the buttons.
 */
import { CheckIcon, PencilSquareIcon } from '@heroicons/react/24/outline'
import {
  type Fact,
  type FactField,
  type FactReviewRequest,
  factStart,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { formatDate, timeAgo } from '../../display/format'
import { isStaleItem, useReviewFact } from '../../hooks/useKnowledge'
import { type EntityChoice, EntityCombobox } from './EntityCombobox'
import { currencyOf, FACT_BUTTON, FactEvidence, factLabel, factValueLabel } from './FactParts'
import type { FactDecided, ValueGroup } from './fact-rows'

const CHOICE =
  'flex items-start gap-2.5 py-1 text-sm pointer-coarse:min-h-11 pointer-coarse:items-center'
const FIELD = 'input input-sm w-full pointer-coarse:min-h-11'
const QUESTION = 'mb-1.5 text-sm font-semibold'

const today = () => new Date().toISOString().slice(0, 10)
/** A calendar day, as the facts beside it are written. */
const dayLabel = (day: string) => factValueLabel({ key: '', value: day, valueText: day })
const listOf = (texts: readonly string[]) => new Intl.ListFormat('en-GB').format(texts)

function Stale({ review }: { review: ReturnType<typeof useReviewFact> }) {
  if (!review.isError || !isStaleItem(review.error)) return null
  return (
    <p role="status" className="alert alert-info mt-2 py-1.5 text-xs">
      {review.error.message}. This is how it stands now.
    </p>
  )
}

const change = (
  <>
    <PencilSquareIcon className="h-4 w-4" aria-hidden="true" />
    Change
  </>
)

/** Beside a fact nobody present may settle. */
export const FACT_WAITING =
  'Waiting for the person who added its document, or an admin, to check it.'

export function FactActions({
  facts,
  onChange,
  to,
  buttonRef,
}: {
  /** Every current fact of the value. */
  facts: readonly Fact[]
  /** Open the form here, or go `to` where it is. */
  onChange?: () => void
  to?: string
  buttonRef?: Ref<HTMLButtonElement>
}) {
  const review = useReviewFact()
  const unsure = facts.filter(f => f.state === 'unconfirmed')
  return (
    <div className="shrink-0">
      <div className="flex flex-wrap items-center gap-2">
        {unsure.length > 0 && (
          <button
            type="button"
            className={`${FACT_BUTTON} btn-outline`}
            disabled={review.isPending}
            onClick={() => {
              for (const fact of unsure) review.mutate({ factId: fact.id, action: 'confirm' })
            }}
          >
            <CheckIcon className="h-4 w-4" aria-hidden="true" />
            Confirm
          </button>
        )}
        {to ? (
          <Link to={to} className={`${FACT_BUTTON} btn-outline`}>
            {change}
          </Link>
        ) : (
          <button
            ref={buttonRef}
            type="button"
            className={`${FACT_BUTTON} btn-outline`}
            onClick={onChange}
          >
            {change}
          </button>
        )}
      </div>
      <Stale review={review} />
    </div>
  )
}

/** "Set by Olivia Brown, 5 minutes ago. Undo" */
export function FactSetBy({ decided, mayUndo }: { decided: FactDecided; mayUndo: boolean }) {
  const review = useReviewFact()
  return (
    <div className="text-sm text-secondary">
      <p>
        Set by {decided.name}, {timeAgo(decided.at)}.
        {mayUndo && (
          <>
            {' '}
            <button
              type="button"
              className="link link-primary pointer-coarse:min-h-11"
              disabled={review.isPending}
              onClick={() => review.mutate({ factId: decided.factId, action: 'undo' })}
            >
              Undo
            </button>
          </>
        )}
      </p>
      <Stale review={review} />
    </div>
  )
}

/** What the person has said so far. `side` is the index of a value, `other` the one they type. */
interface Answer {
  side: number | 'other' | 'unknown' | null
  typed: string
  /** Who a name means; null while it is only typed, which is no answer yet. */
  picked: EntityChoice | null
  until: boolean
  since: string
}

export function FactForm({
  values,
  disagree,
  field = { input: 'text' },
  unknown = false,
  onDone,
}: {
  /** The values that stand now: one, or the sides of a disagreement. Never empty. */
  values: readonly ValueGroup[]
  disagree: boolean
  /** How the value is typed. */
  field: FactField | undefined
  /** Nothing is known now: `values` is what it was last, and is not asked about again. */
  unknown?: boolean
  /** Saved or cancelled. Only one value's form can be cancelled. */
  onDone?: () => void
}) {
  const name = useId()
  const review = useReviewFact()
  const first = values[0]?.facts[0]
  const currency = field.input === 'number' && first ? currencyOf(first.key) : undefined
  // One value is changed from what it is; between two, neither is a start for a third.
  const now = first && !disagree && !unknown ? asTyped(field, first, currency) : ''
  const [answer, setAnswer] = useState<Answer>({
    side: disagree ? null : 'other',
    typed: now,
    picked: null,
    until: false,
    since: today(),
  })
  if (!first) return null

  const { side, until, since, picked } = answer
  const typed = answer.typed.trim()
  const patch = (next: Partial<Answer>) => setAnswer(was => ({ ...was, ...next }))
  const chosen = typeof side === 'number' ? values[side] : undefined
  const old = listOf(values.filter(v => v !== chosen).map(v => v.text))
  const was = values.length - (chosen ? 1 : 0) > 1 ? 'Were' : 'Was'
  const value = typedValue(field, typed)
  const changed =
    field.input === 'entity'
      ? picked === 'new' || (picked !== null && picked.id !== first.valueEntity?.id)
      : value !== undefined && value !== typedValue(field, now)
  const answered = chosen !== undefined || (side === 'other' && changed)
  const ready = side === 'unknown' || (answered && (!until || since !== ''))

  /** The side that begins last was probably a change; any other was probably right all along. */
  const choose = (index: number) => {
    const start = (v: ValueGroup) => v.facts.map(factStart).sort().at(-1) ?? ''
    const mine = values[index]
    const begins = mine ? start(mine) : ''
    const last = values.every(v => v === mine || start(v) < begins)
    patch({ side: index, until: last, since: last ? begins : today() })
  }

  const save = () => {
    const request = ((): { factId: string } & FactReviewRequest => {
      if (chosen) {
        const fact = chosen.facts.find(f => f.state === 'conflicting') ?? first
        return until
          ? { factId: fact.id, action: 'replace', since }
          : { factId: fact.id, action: 'prefer' }
      }
      if (side === 'unknown') return { factId: first.id, action: 'change', value: null }
      return {
        factId: first.id,
        action: 'change',
        value: value ?? typed,
        ...(until && { since }),
        ...(picked && picked !== 'new' && { valueEntity: picked }),
      }
    })()
    review.mutate(request, { onSuccess: onDone })
  }

  const input = (
    <ValueInput
      field={field}
      name={`${name}-value`}
      label={disagree ? 'The right value' : 'What is it now?'}
      value={answer.typed}
      onChange={(next, choice = null) => patch({ typed: next, picked: choice })}
      currency={currency}
    />
  )
  const label = factLabel(first)
  const willBe = chosen?.text ?? factValueLabel({ key: first.key, value, valueText: typed })

  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        if (ready && !review.isPending) save()
      }}
    >
      <fieldset className="min-w-0">
        <legend className={QUESTION}>{disagree ? 'Which is right now?' : 'What is it now?'}</legend>
        {disagree ? (
          <>
            {values.map((value, i) => (
              <div key={value.facts[0]?.id} className="py-1">
                <Radio name={`${name}-side`} checked={side === i} onSelect={() => choose(i)}>
                  <span className="font-semibold break-words">{value.text}</span>
                </Radio>
                <ul className="ml-6.5 space-y-2">
                  {value.facts.map(fact => (
                    <li key={fact.id} data-fact={fact.id}>
                      <FactEvidence fact={fact} brief />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <Radio
              name={`${name}-side`}
              checked={side === 'other'}
              onSelect={() => patch({ side: 'other', until: false, since: today() })}
            >
              Something else
            </Radio>
            {side === 'other' && <div className="ml-6.5 max-w-sm">{input}</div>}
          </>
        ) : (
          <>
            {side !== 'unknown' && <div className="max-w-sm">{input}</div>}
            <label className={`${CHOICE} mt-1 cursor-pointer`}>
              <input
                type="checkbox"
                className="checkbox checkbox-xs mt-0.5 shrink-0 rounded-sm"
                checked={side === 'unknown'}
                onChange={e => patch({ side: e.target.checked ? 'unknown' : 'other' })}
              />
              <span>I don’t know, but this is wrong</span>
            </label>
          </>
        )}
      </fieldset>

      {answered && !unknown && (
        <fieldset className="mt-4 min-w-0">
          <legend className={QUESTION}>And {old}?</legend>
          <Radio name={`${name}-old`} checked={!until} onSelect={() => patch({ until: false })}>
            {was} never right
          </Radio>
          <Radio name={`${name}-old`} checked={until} onSelect={() => patch({ until: true })}>
            {was} right until it changed on
          </Radio>
          {until && (
            <input
              type="date"
              aria-label="The day it changed"
              className={`${FIELD} mt-1 ml-6.5 max-w-44`}
              value={since}
              onChange={e => patch({ since: e.target.value })}
              required
            />
          )}
        </fieldset>
      )}

      {ready && (
        <p className="mt-4 max-w-prose text-sm text-secondary">
          {side === 'unknown' ? (
            `${label} will be blank until another document gives it.`
          ) : (
            <>
              {label} will be <strong className="font-semibold">{willBe}</strong>
              {until
                ? ` from ${dayLabel(since)}. ${old} ${was === 'Were' ? 'stay' : 'stays'} in the history.`
                : '. The documents stay as they are; reading them again won’t undo this.'}
            </>
          )}
        </p>
      )}
      <div className="mt-3.5 flex gap-2">
        <button
          type="submit"
          className={`${FACT_BUTTON} btn-primary`}
          disabled={!ready || review.isPending}
        >
          Save
        </button>
        {onDone && (
          <button type="button" className={`${FACT_BUTTON} btn-ghost`} onClick={onDone}>
            Cancel
          </button>
        )}
      </div>
      <Stale review={review} />
    </form>
  )
}

function Radio({
  name,
  checked,
  onSelect,
  children,
}: {
  name: string
  checked: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <label className={`${CHOICE} cursor-pointer`}>
      <input
        type="radio"
        name={name}
        className="radio radio-xs mt-0.5 shrink-0"
        checked={checked}
        onChange={onSelect}
      />
      <span className="min-w-0">{children}</span>
    </label>
  )
}

/** "2900", "2,900" or "2,900.50". A comma anywhere else is not read as a number at all. */
const AMOUNT = /^-?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/

const asAmount = (amount: number) =>
  new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(amount)

/** The value a fact has, as its field holds it. */
function asTyped(field: FactField, fact: Fact, currency: string | undefined): string {
  if (field.input === 'number' && typeof fact.value === 'number')
    return currency ? asAmount(fact.value) : String(fact.value)
  if (field.input === 'boolean') return String(fact.value === true)
  return field.input === 'date' ? fact.valueText.slice(0, 10) : fact.valueText
}

/** The typed text as the API takes it; undefined for none, or one that is no number. */
function typedValue(field: FactField, typed: string): string | number | boolean | undefined {
  if (typed === '') return undefined
  if (field.input === 'boolean') return typed === 'true'
  if (field.input !== 'number') return typed
  return AMOUNT.test(typed) ? Number(typed.replaceAll(',', '')) : undefined
}

function ValueInput({
  field,
  name,
  label,
  value,
  onChange,
  currency,
}: {
  field: FactField
  name: string
  label: string
  value: string
  onChange: (value: string, choice?: EntityChoice | null) => void
  /** Set for an amount of money: it is typed with its sign, not in a number field. */
  currency: string | undefined
}) {
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null)
  useEffect(() => {
    const control: HTMLElement | null = ref.current
    control?.focus()
    // What it is now, ready to be typed over.
    if (control instanceof HTMLInputElement && control.type === 'text') control.select()
  }, [])
  const common = { ref, name, 'aria-label': label, value }
  if (field.input === 'entity') {
    return (
      <EntityCombobox
        entityType={field.entityType}
        label={label}
        value={value}
        onChange={onChange}
      />
    )
  }
  if (field.input === 'choice' || field.input === 'boolean') {
    const options =
      field.input === 'choice'
        ? field.options.map(o => [o, o] as const)
        : ([
            ['true', 'Yes'],
            ['false', 'No'],
          ] as const)
    return (
      <select
        {...common}
        className="select select-sm w-full pointer-coarse:min-h-11"
        onChange={e => onChange(e.target.value)}
      >
        <option value="" disabled>
          Choose one
        </option>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    )
  }
  if (currency) {
    return (
      <label className={`${FIELD} flex items-center gap-1.5`}>
        <span className="text-secondary" aria-hidden="true">
          {signOf(currency)}
        </span>
        <input
          {...common}
          type="text"
          inputMode="decimal"
          className="grow tabular-nums"
          maxLength={30}
          autoComplete="off"
          onChange={e => onChange(e.target.value.replace(/[^\d.,-]/g, ''))}
          onBlur={() => {
            const amount = typedValue(field, value.trim())
            if (typeof amount === 'number') onChange(asAmount(amount))
          }}
        />
      </label>
    )
  }
  return (
    <input
      {...common}
      className={FIELD}
      type={field.input === 'date' || field.input === 'number' ? field.input : 'text'}
      step={field.input === 'number' ? 'any' : undefined}
      maxLength={2000}
      autoComplete="off"
      onChange={e => onChange(e.target.value)}
    />
  )
}

/** £ for GBP; the code itself where a currency has no sign of its own. */
const signOf = (currency: string) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0)
    .find(part => part.type === 'currency')?.value ?? currency

/** What became of a past value: "never right", "until 11 Jun 2026". */
export function pastLabel(fact: Fact): string {
  if (fact.state === 'rejected') return 'never right'
  return fact.validTo ? `until ${formatDate(fact.validTo)}` : 'replaced'
}
