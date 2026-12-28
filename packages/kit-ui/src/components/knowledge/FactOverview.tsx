/**
 * What we know about an entity, at a glance: a line of counts, then one row per fact — its name,
 * the value, how many documents say so and when, and a mark only where it needs a person. The
 * evidence (documents, passages, the review buttons, past values) belongs to the selected row: in
 * a pane beside the list on a wide screen, in the kit's side panel on a narrow one.
 *
 * `?fact=<key>` is the selection, so a row can be linked to. With none, a wide screen starts on
 * the first row that needs a look and stays there once it is settled; a narrow one starts closed.
 * Beside the pane the rows are a vertical tab list (arrow keys, Home, End).
 */
import {
  CheckCircleIcon,
  DocumentTextIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/24/outline'
import type { Fact } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { type KeyboardEvent, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router'
import { formatDate, timeAgoShort } from '../../display/format'
import { Modal, SectionPanel, ShowMore } from '../shared'
import {
  FactDoubt,
  FactEvidence,
  FactStateBadge,
  FactValue,
  factValueLabel,
  validityLabel,
} from './FactParts'
import { type FactRow, factRow, firstRow, type KeyGroup, summarise } from './fact-rows'

/** Room for the pane beside the list: Tailwind's `xl`. */
const WIDE = '(min-width: 80rem)'

function useWide(): boolean {
  return useSyncExternalStore(
    onChange => {
      const query = window.matchMedia?.(WIDE)
      query?.addEventListener('change', onChange)
      return () => query?.removeEventListener('change', onChange)
    },
    () => window.matchMedia?.(WIDE).matches ?? true,
    () => true
  )
}

const DOUBT = { conflicting: 'Sources disagree', unconfirmed: 'Unconfirmed' } as const

/** One line: name, value, documents, when. The heading row uses the same columns. */
const COLUMNS =
  'grid items-center gap-x-4 px-5 grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[9.5rem_minmax(0,1fr)_2.5rem_4.25rem]'

export function FactOverview({ groups }: { groups: readonly KeyGroup[] }) {
  const rows = useMemo(() => groups.map(factRow), [groups])
  const summary = useMemo(() => summarise(groups, rows), [groups, rows])
  const wide = useWide()
  const paneId = useId()
  const [params, setParams] = useSearchParams()
  // Kept from the first render: settling a fact must not move the reader off its answer.
  const [start] = useState(() => firstRow(rows))
  const asked = rows.find(r => r.key === params.get('fact'))
  const selected = asked ?? (wide ? (rows.find(r => r.key === start) ?? rows[0]) : undefined)

  const select = (key: string | null) =>
    setParams(
      p => {
        const next = new URLSearchParams(p)
        if (key) next.set('fact', key)
        else next.delete('fact')
        return next
      },
      { replace: true, preventScrollReset: true }
    )

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!wide || !selected) return
    const at = rows.indexOf(selected)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key]
    const row = to === undefined ? undefined : rows[to]
    if (!row) return
    e.preventDefault()
    select(row.key)
    e.currentTarget.parentElement
      ?.querySelector<HTMLElement>(`[data-fact-key="${row.key}"]`)
      ?.focus()
  }

  return (
    <div className="mb-6 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_28rem]">
      <SectionPanel flush>
        <SummaryStrip summary={summary} />
        <div
          className={`${COLUMNS} border-y border-[color:var(--border-subtle)] py-1.5 text-xs font-semibold text-muted max-sm:hidden`}
          aria-hidden="true"
        >
          <span>Fact</span>
          <span>Value</span>
          <span title="Documents that say so">Docs</span>
          <span className="text-right">Seen</span>
        </div>
        {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: both roles take a name */}
        <div
          role={wide ? 'tablist' : 'group'}
          {...(wide ? { 'aria-orientation': 'vertical' as const } : {})}
          aria-label="Facts"
          className="divide-y divide-[color:var(--border-subtle)] max-sm:border-t max-sm:border-[color:var(--border-subtle)]"
        >
          {rows.map(row => {
            const on = row === selected
            return (
              <button
                key={row.key}
                type="button"
                data-fact-key={row.key}
                className={`${COLUMNS} w-full min-h-10 cursor-pointer py-1.5 text-left text-sm focus-visible:-outline-offset-2 pointer-coarse:min-h-11 ${
                  on ? 'bg-[var(--surface-active)]' : 'hover:bg-[var(--surface-hover)]'
                }`}
                onClick={() => select(row.key)}
                onKeyDown={onKeyDown}
                {...(wide
                  ? {
                      role: 'tab',
                      'aria-selected': on,
                      'aria-controls': paneId,
                      tabIndex: on ? 0 : -1,
                    }
                  : { 'aria-haspopup': 'dialog' as const })}
              >
                <RowCells row={row} />
              </button>
            )
          })}
        </div>
      </SectionPanel>

      {wide ? (
        selected && (
          <section
            id={paneId}
            role="tabpanel"
            aria-label={selected.label}
            className="surface-panel xl:sticky xl:top-18 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto"
          >
            <h2 className="text-sm text-secondary">{selected.label}</h2>
            <FactDetail key={selected.key} row={selected} />
          </section>
        )
      ) : (
        <Modal
          open={selected !== undefined}
          onClose={() => select(null)}
          title={selected?.label}
          placement="end"
        >
          {selected && <FactDetail row={selected} />}
        </Modal>
      )}
    </div>
  )
}

function RowCells({ row }: { row: FactRow }) {
  const [lead, ...others] = row.values
  return (
    <>
      <span className="truncate text-secondary max-sm:col-start-1 max-sm:text-xs" title={row.label}>
        {row.label}
      </span>
      <span className="flex min-w-0 items-center gap-2 max-sm:col-start-1">
        {lead ? (
          <span className="truncate font-semibold" title={lead.text}>
            {lead.text}
          </span>
        ) : (
          <span className="text-muted">No current value</span>
        )}
        {row.confirmed && (
          <>
            <CheckCircleIcon className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <span className="sr-only">Confirmed by a person</span>
          </>
        )}
        {others.map(value => (
          <span
            key={value.text}
            className={`min-w-0 truncate ${value.conflicting ? 'font-medium text-warning' : 'text-muted'}`}
            title={value.text}
          >
            <span className="sr-only">{value.conflicting ? 'or ' : 'also '}</span>
            {value.text}
          </span>
        ))}
        {row.history.length > 0 && (
          <span className="shrink-0 text-xs text-muted max-sm:hidden">
            {row.history.length} past
          </span>
        )}
        {row.doubt && (
          <span className="status-badge ml-auto max-sm:hidden" data-status="awaiting-review">
            {DOUBT[row.doubt]}
          </span>
        )}
      </span>
      <span className="inline-flex items-center gap-1 text-xs text-secondary tabular-nums max-sm:hidden">
        <DocumentTextIcon className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
        {row.documents}
        <span className="sr-only">{row.documents === 1 ? ' document' : ' documents'}</span>
      </span>
      <span className="whitespace-nowrap text-right text-xs text-secondary max-sm:col-start-2 max-sm:row-start-1 max-sm:row-span-2 max-sm:self-center">
        {row.doubt && (
          <span className="sm:hidden">
            <ExclamationTriangleIcon
              className="mr-2 inline h-4 w-4 text-warning"
              aria-hidden="true"
            />
            <span className="sr-only">{DOUBT[row.doubt]}</span>
          </span>
        )}
        {timeAgoShort(row.seen)}
      </span>
    </>
  )
}

/** The counts, and the bar that shows how much of it a person has checked or still has to. */
function SummaryStrip({ summary }: { summary: ReturnType<typeof summarise> }) {
  const { facts, confirmed, needsLook, documents, changed } = summary
  const parts = [
    { label: 'to check', count: needsLook, bar: 'bg-warning' },
    { label: 'confirmed', count: confirmed, bar: 'bg-success' },
    {
      label: 'read, not checked',
      count: facts - needsLook - confirmed,
      bar: 'bg-[var(--border-strong)]',
    },
  ].filter(p => p.count > 0)
  return (
    <div className="space-y-2.5 px-5 py-3.5">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm text-secondary">
        <h2 className="text-base font-semibold text-base-content tabular-nums">
          {facts} {facts === 1 ? 'fact' : 'facts'}
        </h2>
        <span className="tabular-nums">
          {documents} {documents === 1 ? 'document' : 'documents'}
        </span>
        {changed && <span>Changed {timeAgoShort(changed)}</span>}
        <ul className="flex flex-wrap gap-x-4 gap-y-1 sm:ml-auto">
          {parts.map(p => (
            <li key={p.label} className="inline-flex items-center gap-1.5 tabular-nums">
              <span className={`h-2 w-2 rounded-full ${p.bar}`} aria-hidden="true" />
              {p.count} {p.label}
            </li>
          ))}
        </ul>
      </div>
      {parts.length > 0 && (
        <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
          {parts.map(p => (
            <span key={p.label} className={p.bar} style={{ flexGrow: p.count }} />
          ))}
        </div>
      )}
    </div>
  )
}

/** The selected row: each value with every document that says it, then what it used to be. */
function FactDetail({ row }: { row: FactRow }) {
  const current = row.values.flatMap(value => value.facts)
  return (
    <div className="space-y-4">
      {row.values.map((value, i) => (
        <div
          key={value.text}
          className={i > 0 ? 'border-t border-[color:var(--border-subtle)] pt-4' : ''}
        >
          <p className={`font-semibold break-words ${i === 0 ? 'text-xl' : 'text-base'}`}>
            {value.facts[0] && <FactValue fact={value.facts[0]} />}
          </p>
          <ul className="mt-2 space-y-3">
            {value.facts.map(fact => (
              <Reading key={fact.id} fact={fact} others={current} />
            ))}
          </ul>
        </div>
      ))}
      {row.history.length > 0 && (
        <div className="border-t border-[color:var(--border-subtle)] pt-3">
          <h3 className="text-xs font-semibold text-muted">Past values</h3>
          <ShowMore items={row.history} noun="past values">
            {shown => (
              <ul className="mt-1.5 space-y-2.5">
                {shown.map(fact => (
                  <Past key={fact.id} fact={fact} />
                ))}
              </ul>
            )}
          </ShowMore>
        </div>
      )}
    </div>
  )
}

/** One document's say: its state only where it is not simply accepted. */
function Reading({ fact, others }: { fact: Fact; others: readonly Fact[] }) {
  const validity = validityLabel(fact)
  const notes = [
    validity,
    fact.confirmedAt ? `confirmed ${formatDate(fact.confirmedAt)}` : null,
  ].filter(Boolean)
  return (
    <li data-fact={fact.id}>
      {fact.state !== 'accepted' && (
        <p className="mb-1">
          <FactStateBadge state={fact.state} />
        </p>
      )}
      <FactEvidence fact={fact} />
      {notes.length > 0 && <p className="mt-0.5 text-xs text-muted">{notes.join(' · ')}</p>}
      <FactDoubt fact={fact} others={others} />
    </li>
  )
}

function Past({ fact }: { fact: Fact }) {
  const validity = validityLabel(fact)
  return (
    <li className="text-sm" data-fact={fact.id}>
      <p className="text-secondary">
        <span className="break-words">{factValueLabel(fact)}</span>
        <span className="text-xs text-muted">
          {' '}
          · {fact.state === 'rejected' ? 'rejected' : 'replaced'}
          {validity && ` · ${validity}`}
        </span>
      </p>
      <FactEvidence fact={fact} brief />
    </li>
  )
}
