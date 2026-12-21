/**
 * The chat card for `example-sales.lead`, the card the leads tool makes of one lead (`Tool.cards`).
 * It narrows the value with the domain's own schema and renders nothing for one that does not
 * parse. Registered in `chatCards` in the UI half; it ships in its own chunk.
 */

import { LEAD_STAGE_LABELS, leadCardSchema } from '@rocketflare/kit-examples/example-sales/shared'
import type { ChatCardProps } from '@rocketflare/kit-sdk/ui-kit'
import { Link } from 'react-router'

export default function LeadCard({ value }: ChatCardProps) {
  const lead = leadCardSchema.safeParse(value)
  if (!lead.success) return null
  return (
    <div className="rounded-box border border-[color:var(--border-subtle)] p-2 text-xs">
      <Link className="link font-medium" to={`/example-sales/${lead.data.id}`}>
        {lead.data.name}
      </Link>
      <span className="text-muted">
        {' '}
        · {lead.data.company} · {LEAD_STAGE_LABELS[lead.data.stage]}
      </span>
    </div>
  )
}
