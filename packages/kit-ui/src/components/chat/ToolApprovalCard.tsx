/**
 * The card a gated tool wrote for the person (`Tool.approvalCard`): its warnings, its rows, and how to
 * undo it. Every word is plain text, whole and wrapped, each value isolated so one in another writing
 * direction cannot reorder its neighbours. Values sit in an inset box and every line break in one
 * shows as a mark, so no text can draw a row, a second entry or a line of the kit's own. A long card
 * scrolls in place, and says so, which keeps Approve and Cancel under it in reach.
 */

import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import type { ChatApproval } from '@rocketflare/kit-contracts/ai/chat'
import { Fragment, useEffect, useRef, useState } from 'react'

type Card = NonNullable<ChatApproval['card']>
type Row = NonNullable<Card['rows']>[number]

const TEXT = 'min-w-0 [overflow-wrap:anywhere]'
/** Text the kit draws with no box of its own: read in the direction of its own words, names set apart. */
export const SENTENCE = '[unicode-bidi:plaintext]'
const BOX = 'surface-inset min-w-0 px-2 py-1'

export function ToolApprovalCard({ card }: { card: Card }) {
  const box = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setScrolls(el.scrollHeight > el.clientHeight + 1))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const { rows = [], warnings = [], undo } = card
  return (
    <>
      {(rows.length > 0 || warnings.length > 0 || undo !== false) && (
        <div>
          <section
            ref={box}
            aria-label="What will happen"
            tabIndex={scrolls ? 0 : undefined}
            className="max-h-[min(20rem,45dvh)] space-y-2 overflow-y-auto overscroll-contain pr-2 text-sm"
          >
            {warnings.map((warning, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed data, never reordered
              <p key={i} className={`flex gap-2 ${BOX}`}>
                <ExclamationTriangleIcon
                  className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="sr-only">Warning: </span>
                  <Words text={warning} />
                </span>
              </p>
            ))}
            {rows.length > 0 && (
              <dl className="space-y-2">
                {rows.map((row, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: fixed data, never reordered
                  <div key={i} className="space-y-1">
                    <dt className={`text-xs text-muted ${SENTENCE} ${TEXT}`}>{row.label}</dt>
                    <RowValue row={row} />
                  </div>
                ))}
              </dl>
            )}
            {undo !== false && (
              <div className="space-y-1">
                <p className="text-xs text-muted">To undo it</p>
                <p className={BOX}>
                  <Words text={undo} />
                </p>
              </div>
            )}
          </section>
          {scrolls && <p className="pt-1 text-xs text-muted">Scroll to read it all.</p>}
          {card.altered && (
            <p className="pt-1 text-xs text-muted">
              Some of this text held hidden characters or long gaps. They are marked where they
              were.
            </p>
          )}
        </div>
      )}
      {undo === false && <p className="text-sm font-semibold">This cannot be undone.</p>}
    </>
  )
}

function RowValue({ row }: { row: Row }) {
  if ('before' in row) {
    return (
      <>
        <Value lead="Now" text={row.before} />
        <Value lead="After" text={row.after} />
        {onlySpaces(row.before, row.after) && (
          <dd className="text-xs text-muted">These two differ only in their spaces.</dd>
        )}
      </>
    )
  }
  if (typeof row.value === 'string') return <Value text={row.value} />
  if (row.value.length === 0) return <Value text={null} />
  return (
    <dd className={BOX}>
      <ul className="divide-y divide-base-300">
        {row.value.map((entry, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed data, never reordered
          <li key={i} className="py-1 first:pt-0 last:pb-0">
            <Words text={entry} />
          </li>
        ))}
      </ul>
    </dd>
  )
}

function Value({ lead, text }: { lead?: string; text: string | null }) {
  return (
    <dd className="flex items-baseline gap-2">
      {lead && <span className="w-9 shrink-0 text-xs text-muted">{lead}</span>}
      {text === null ? (
        <Words text={null} />
      ) : (
        <span className={`flex-1 ${BOX}`}>
          <Words text={text} />
        </span>
      )}
    </dd>
  )
}

/** Do both say the same but for spaces and line breaks? */
function onlySpaces(before: string | null, after: string | null): boolean {
  if (before === null || after === null || before === after) return false
  return before.replace(/\s+/g, ' ').trim() === after.replace(/\s+/g, ' ').trim()
}

/** Something the kit marks in a text, which is no part of it. */
const Mark = ({ children }: { children: string }) => (
  <span className="select-none text-muted" aria-hidden="true">
    {children}
  </span>
)

/**
 * One text as it was written, a mark where each of its lines ends and for each space at the end of
 * one. `null`: there is none, said in no box, where no text of a tool's stands.
 */
function Words({ text }: { text: string | null }) {
  if (!text?.trim()) {
    const nothing = text === null ? '(none)' : text === '' ? '(empty)' : '(only spaces)'
    return <span className="text-muted italic">{nothing}</span>
  }
  const lines = text.split('\n')
  return (
    <bdi className={`block ${SENTENCE} whitespace-pre-wrap ${TEXT}`}>
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed data, never reordered
        <Fragment key={i}>
          {line.trimEnd()}
          <Mark>{'␣'.repeat(line.length - line.trimEnd().length)}</Mark>
          {i < lines.length - 1 && (
            <>
              <Mark>{'\u00a0↵'}</Mark>
              {'\n'}
            </>
          )}
        </Fragment>
      ))}
    </bdi>
  )
}
