/**
 * `/knowledge/entities/:type/:id` (D43) — one entity and every fact about it the reader may see
 * (`GET /api/knowledge/entities/:type/:id`): what it is joined to (`EntityConnections`), whose links
 * carry the way back as breadcrumbs, then `FactOverview`, one line per fact with the evidence
 * and actions of the selected one beside it (`?fact=` names it).
 *
 * A staging entity also shows its possible match (Merge / Keep separate, from
 * `GET /review?kind=possibleMatch&entityId=`) and, where its type can be promoted, a Promote picker;
 * a merged or promoted one says where it went. Guard: `KNOWLEDGE_FACTS_GUARD` (the flag AND
 * `read KnowledgeFact`); everything here refreshes on the `['knowledge']` nudge.
 */
import { CubeIcon } from '@heroicons/react/24/outline'
import { type EntityCard, entityPath } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { ApiError } from '@rocketflare/kit-ui/api/api-client'
import {
  EntityConnections,
  trailOf,
} from '@rocketflare/kit-ui/components/knowledge/EntityConnections'
import { FactOverview } from '@rocketflare/kit-ui/components/knowledge/FactOverview'
import { useCanSettle } from '@rocketflare/kit-ui/components/knowledge/FactParts'
import { groupFactsByKey } from '@rocketflare/kit-ui/components/knowledge/fact-rows'
import { PossibleMatch } from '@rocketflare/kit-ui/components/knowledge/PossibleMatch'
import {
  EmptyState,
  PageHeader,
  SectionPanel,
  SkeletonRows,
} from '@rocketflare/kit-ui/components/shared'
import { useDebounce } from '@rocketflare/kit-ui/hooks/useDebounce'
import {
  isStaleItem,
  useEntityCard,
  useEntityConnections,
  usePromoteCandidates,
  usePromoteEntity,
  useReviewItems,
} from '@rocketflare/kit-ui/hooks/useKnowledge'
import { type ReactNode, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'

export default function EntityPage() {
  const { type = '', id = '' } = useParams()
  const card = useEntityCard(type, id)
  const connections = useEntityConnections(type, id)
  const trail = trailOf(useLocation().state).filter(s => s.to !== entityPath(type, id))
  const breadcrumbs = [
    { label: 'Knowledge', to: '/documents' },
    { label: 'Facts', to: '/documents?view=facts' },
    ...trail,
  ]

  if (card.isLoading) {
    return (
      <div>
        <PageHeader title="Facts" breadcrumbs={breadcrumbs} />
        <SectionPanel>
          <SkeletonRows rows={4} />
        </SectionPanel>
      </div>
    )
  }
  if (card.isError || !card.data) {
    const missing = card.error instanceof ApiError && card.error.status === 404
    return (
      <div>
        <PageHeader title="Facts" breadcrumbs={breadcrumbs} />
        <SectionPanel>
          <EmptyState
            icon={CubeIcon}
            message={missing ? 'Nothing found here' : 'This page could not be loaded'}
            description={
              missing
                ? 'It may have been merged away, or every document that mentions it is one you cannot open.'
                : undefined
            }
          />
        </SectionPanel>
      </div>
    )
  }
  return (
    <EntityView card={card.data} breadcrumbs={breadcrumbs}>
      {connections.isPending ? (
        <SectionPanel className="mb-6">
          <SkeletonRows rows={4} />
        </SectionPanel>
      ) : connections.data ? (
        <EntityConnections
          entity={card.data.entity}
          facts={groupFactsByKey(card.data.facts)}
          connections={connections.data}
          trail={trail}
        />
      ) : (
        <p className="mb-6 text-sm text-error" role="alert">
          What this is connected to could not be loaded.
        </p>
      )}
    </EntityView>
  )
}

function EntityView({
  card,
  breadcrumbs,
  children,
}: {
  card: EntityCard
  breadcrumbs: { label: string; to?: string }[]
  children: ReactNode
}) {
  const { entity, facts } = card
  const staging = entity.kind === 'staging'
  const open = !entity.mergedInto && !entity.promotedTo
  const matches = useReviewItems(
    { kind: 'possibleMatch', entityId: entity.id, pageSize: 5 },
    staging && open
  )
  const match = matches.data?.items.find(i => i.kind === 'possibleMatch')
  const groups = groupFactsByKey(facts)

  return (
    <div>
      <PageHeader
        title={entity.name}
        breadcrumbs={[...breadcrumbs, { label: entity.name }]}
        badge={<span className="badge badge-ghost badge-sm">{entity.typeLabel}</span>}
        description={
          entity.aliases.length > 0 ? `Also called ${entity.aliases.join(', ')}` : undefined
        }
      />

      {entity.mergedInto && (
        <div role="status" className="alert alert-info text-sm mb-6">
          <span>
            Merged into{' '}
            <Link to={entityPath(entity.type, entity.mergedInto)} className="link">
              another entity
            </Link>
            ; its facts are there now.
          </span>
        </div>
      )}
      {entity.promotedTo && (
        <div role="status" className="alert alert-info text-sm mb-6">
          <span>
            Linked to{' '}
            <Link to={entityPath(entity.promotedTo.type, entity.promotedTo.id)} className="link">
              a {entity.typeLabel.toLowerCase()} record
            </Link>
            ; its facts are there now.
          </span>
        </div>
      )}

      {match?.kind === 'possibleMatch' && (
        <SectionPanel className="mb-6" title="Might be the same as">
          <PossibleMatch
            entity={match.entity}
            candidates={match.candidates}
            reviewerUserId={match.reviewerUserId}
          />
        </SectionPanel>
      )}

      {children}

      {groups.length === 0 ? (
        <SectionPanel className="mb-6">
          <EmptyState
            icon={CubeIcon}
            message="No facts you can see"
            description="They are in documents you cannot open, or were moved."
          />
        </SectionPanel>
      ) : (
        <FactOverview groups={groups} fields={card.fields} />
      )}

      {staging && open && entity.promotable && (
        <PromotePanel
          entityId={entity.id}
          typeLabel={entity.typeLabel}
          reviewerUserId={entity.reviewerUserId}
        />
      )}
    </div>
  )
}

/**
 * "This is that record of ours": a search over the type's rows (`usePromoteCandidates`, the
 * entity's own name until something is typed), each match with its own Link button. Reviewer or
 * manager only.
 */
function PromotePanel({
  entityId,
  typeLabel,
  reviewerUserId,
}: {
  entityId: string
  typeLabel: string
  reviewerUserId: string | null
}) {
  const canSettle = useCanSettle()
  const allowed = canSettle(reviewerUserId)
  const promote = usePromoteEntity()
  const [search, setSearch] = useState('')
  const q = useDebounce(search, 250)
  const candidates = usePromoteCandidates(entityId, q, allowed)
  // A control only where the save would succeed; nobody else is shown a form they cannot use.
  if (!allowed) return null
  const rows = candidates.data?.candidates ?? []
  return (
    <SectionPanel
      className="mb-6"
      title={`Link to an existing ${typeLabel.toLowerCase()}`}
      description="The facts move onto that record. Nothing in the record itself is changed."
    >
      <div className="mb-3">
        <label htmlFor="promote-search" className="label flex text-sm font-medium">
          Find an existing {typeLabel.toLowerCase()}
        </label>
        {/* ui-allow hand-built-search: a labelled field in a form, not a list filter */}
        <input
          id="promote-search"
          type="search"
          className="input input-sm w-full sm:w-80 pointer-coarse:min-h-11"
          value={search}
          maxLength={200}
          placeholder={candidates.data?.query}
          onChange={e => setSearch(e.target.value)}
          disabled={promote.isPending}
        />
      </div>
      {candidates.isPending ? (
        <SkeletonRows rows={2} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">
          No {typeLabel.toLowerCase()} matches “{candidates.data?.query ?? q}”.
        </p>
      ) : (
        <ul className="divide-y divide-[color:var(--border-subtle)]">
          {rows.map(row => (
            <li key={row.id} className="flex items-center justify-between gap-3 py-2">
              <span className="text-sm">{row.label}</span>
              <button
                type="button"
                className="btn btn-sm btn-outline pointer-coarse:min-h-11"
                aria-label={`Link to ${row.label}`}
                disabled={promote.isPending}
                onClick={() => promote.mutate({ entityId, id: row.id })}
              >
                Link
              </button>
            </li>
          ))}
        </ul>
      )}
      {promote.isError && isStaleItem(promote.error) && (
        <p role="status" className="alert alert-info text-xs mt-2 py-1.5">
          {promote.error.message} — showing it as it stands now.
        </p>
      )}
    </SectionPanel>
  )
}
