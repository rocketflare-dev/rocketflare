/**
 * `example-sales`' section on `example-hr`'s leave requests (the slot `example-hr.leave-request`):
 * what approving one means for sales. A section on another domain's page needs that domain in
 * `dependsOn` (`example-sales` lists `example-hr`); it receives the slot and the record's type and
 * id, never the record, and renders inside the host's error boundary and `Suspense`.
 */
import { Link } from 'react-router'
import type { UnitSectionProps } from '@/plugins/api/ui'

export default function LeaveLeadsSection({ recordId }: UnitSectionProps) {
  return (
    <p className="text-xs text-muted" data-leave-request={recordId}>
      Sales: approving hands this person's open leads back to the pool.{' '}
      <Link className="link" to="/example-sales">
        Leads
      </Link>
    </p>
  )
}
