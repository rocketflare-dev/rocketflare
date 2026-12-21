/** The pipeline as a table, inside a flush `SectionPanel`: one row per lead, each linking to its page. */

import type { LeadListResponse } from '@rocketflare/kit-examples/example-sales/shared'
import { PaginationControls, timeAgo } from '@rocketflare/kit-sdk/ui-kit'
import { Link } from 'react-router'
import { OwnerAvatar } from './OwnerAvatar'
import { StageBadge } from './StageBadge'

export function LeadsTable({
  list,
  onPageChange,
}: {
  list: LeadListResponse
  onPageChange: (page: number) => void
}) {
  return (
    <>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Lead</th>
              <th scope="col">Company</th>
              <th scope="col">Stage</th>
              <th scope="col">Owner</th>
              <th scope="col" className="text-right">
                Score
              </th>
              <th scope="col">Updated</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map(lead => (
              <tr key={lead.id}>
                <td>
                  <Link to={`/example-sales/${lead.id}`} className="font-medium hover:underline">
                    {lead.name}
                  </Link>
                </td>
                <td className="text-secondary">{lead.company || '—'}</td>
                <td>
                  <StageBadge stage={lead.stage} />
                </td>
                <td>
                  <OwnerAvatar owner={lead.owner} withName />
                </td>
                <td className="text-right tabular-nums">{lead.score ?? '—'}</td>
                <td className="text-muted">{timeAgo(lead.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="px-5 pb-5">
        <PaginationControls pagination={list.pagination} onPageChange={onPageChange} />
      </div>
    </>
  )
}
