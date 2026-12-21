/** The board while it loads: six columns of card-shaped blocks, so nothing jumps when it lands. */

import { LEAD_STAGES } from '@rocketflare/kit-examples/example-sales/shared'

const CARDS = [3, 2, 2, 1, 1, 1]

export function LeadBoardSkeleton() {
  return (
    <div
      className="grid animate-pulse auto-cols-[minmax(13rem,1fr)] grid-flow-col gap-3 overflow-hidden"
      role="status"
      aria-busy="true"
      aria-label="Loading the pipeline"
    >
      {LEAD_STAGES.map((stage, i) => (
        <div
          key={stage}
          className="min-h-48 rounded-[var(--radius-panel)] border border-[color:var(--border-subtle)] bg-[var(--surface-inset)] p-2"
        >
          <div className="mx-1 mb-3 mt-1 h-4 w-20 rounded bg-[var(--surface-hover)]" />
          <div className="flex flex-col gap-2">
            {Array.from({ length: CARDS[i] ?? 1 }, (_, n) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: placeholders with no identity
                key={n}
                className="h-20 rounded-[var(--radius-control)] border border-[color:var(--border-subtle)] bg-[var(--surface-panel)]"
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
