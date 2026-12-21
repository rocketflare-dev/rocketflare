/**
 * Where leads drop out: for each pipeline stage, how many leads reached it or got past it, with a
 * thin bar as a share of every lead, and the lost ones apart. Numbers first; the bar only scales
 * them. The counts are the server's one grouped read (`GET /leads/funnel`).
 */

import { LEAD_STAGE_LABELS, type LeadFunnel } from '@rocketflare/kit-examples/example-sales/shared'
import { funnelShare } from '../board'

export function FunnelStrip({ funnel }: { funnel: LeadFunnel }) {
  return (
    <section aria-labelledby="sales-funnel-title" className="surface-panel">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="sales-funnel-title" className="text-base font-semibold">
          Funnel
        </h2>
        <p className="text-sm text-muted">
          Leads that reached each stage or got past it, of{' '}
          <span className="tabular-nums">{funnel.total}</span>
        </p>
      </div>
      <ol className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
        {funnel.stages.map(row => (
          <li key={row.stage} className="min-w-0">
            <FunnelCell
              label={LEAD_STAGE_LABELS[row.stage]}
              count={row.reached}
              share={funnelShare(row.reached, funnel.total)}
              detail={`${row.current} here now`}
            />
          </li>
        ))}
        <li className="min-w-0 lg:border-l lg:border-[color:var(--border-subtle)] lg:pl-6">
          <FunnelCell
            label={LEAD_STAGE_LABELS.lost}
            count={funnel.lost}
            share={funnelShare(funnel.lost, funnel.total)}
            detail="left the pipeline"
            quiet
          />
        </li>
      </ol>
    </section>
  )
}

function FunnelCell({
  label,
  count,
  share,
  detail,
  quiet = false,
}: {
  label: string
  count: number
  share: number
  detail: string
  quiet?: boolean
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-sm ${quiet ? 'text-muted' : 'text-secondary'}`}>{label}</span>
        <span className="text-lg font-semibold tabular-nums">{count}</span>
      </div>
      <div
        className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--surface-inset)]"
        role="meter"
        aria-label={`${label}: ${count}, ${share}% of leads`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share}
      >
        <div
          className={`h-full rounded-full ${quiet ? 'bg-[var(--border-strong)]' : 'bg-primary'}`}
          style={{ width: `${share}%` }}
        />
      </div>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </div>
  )
}
