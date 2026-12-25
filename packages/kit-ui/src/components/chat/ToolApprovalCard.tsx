/**
 * The card a gated tool wrote for the person (`Tool.approvalCard`): its warnings, its rows, and how to
 * undo it. Every word is plain text, whole and wrapped, each value isolated so one in another writing
 * direction cannot reorder its neighbours. A long card scrolls in place, and says so, which keeps
 * Approve and Cancel under it in reach.
 */

import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import type { ChatApproval } from '@rocketflare/kit-contracts/ai/chat'
import { useEffect, useRef, useState } from 'react'

type Card = NonNullable<ChatApproval['card']>
type Row = NonNullable<Card['rows']>[number]

const TEXT = 'min-w-0 whitespace-pre-line [overflow-wrap:anywhere]'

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
              <p key={i} className="flex gap-2">
                <ExclamationTriangleIcon
                  className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                  aria-hidden="true"
                />
                <span className={TEXT}>
                  <span className="sr-only">Warning: </span>
                  <bdi>{warning}</bdi>
                </span>
              </p>
            ))}
            {rows.length > 0 && (
              <dl className="space-y-2">
                {rows.map((row, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: fixed data, never reordered
                  <div key={i}>
                    <dt dir="auto" className={`text-xs text-muted ${TEXT}`}>
                      {row.label}
                    </dt>
                    <RowValue row={row} />
                  </div>
                ))}
              </dl>
            )}
            {undo !== false && (
              <p className={TEXT}>
                <span className="text-muted">To undo it: </span>
                <bdi>{undo}</bdi>
              </p>
            )}
          </section>
          {scrolls && <p className="pt-1 text-xs text-muted">Scroll to read it all.</p>}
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
        <Value lead="Now: " text={row.before} />
        <Value lead="After: " text={row.after} />
      </>
    )
  }
  if (typeof row.value === 'string') return <Value text={row.value} />
  return (
    <dd>
      <ul className="list-disc space-y-0.5 pl-4">
        {row.value.map((entry, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed data, never reordered
          <li key={i} dir="auto" className={TEXT}>
            {entry || '(empty)'}
          </li>
        ))}
      </ul>
    </dd>
  )
}

function Value({ lead, text }: { lead?: string; text: string | null }) {
  return (
    <dd className={TEXT}>
      {lead && <span className="text-muted">{lead}</span>}
      <bdi>{text === null ? '(none)' : text || '(empty)'}</bdi>
    </dd>
  )
}
