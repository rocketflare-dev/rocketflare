/**
 * The document viewer's Facts tab (D43): the facts read from THIS document, grouped by the entity
 * they are about (`GET /api/knowledge/documents/:id/facts`, every state, labelled — as on the
 * entity page). The entity name opens its page; each fact is a row: key, value, the quote,
 * and its state when it is not simply accepted;
 * "Show in document" deep-links the quote (`?tab=document&offset=&end=`, marked in the Plain
 * view), and one in doubt offers Confirm, and Change, which opens it on its entity's page — nothing
 * here is a queue. Only rendered behind `KNOWLEDGE_FACTS_GUARD`; markdown-free.
 */
import { CubeIcon } from '@heroicons/react/24/outline'
import type { DocumentFactsStatus, DocumentStatus } from '@rocketflare/kit-contracts/ai/embeddings'
import {
  type DocumentFactGroup,
  entityPath,
  type Fact,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import {
  FACTS_TO_READ,
  InProgress,
  ReadFactsButton,
} from '@rocketflare/kit-ui/components/documents/DocumentProgress'
import { FACT_WAITING, FactActions } from '@rocketflare/kit-ui/components/knowledge/FactChange'
import {
  FactStateBadge,
  FactValue,
  factLabel,
  isOpenFact,
  useCanSettle,
  validityLabel,
} from '@rocketflare/kit-ui/components/knowledge/FactParts'
import {
  EmptyState,
  ProvenanceQuote,
  SectionPanel,
  SkeletonRows,
  sourceFromFact,
} from '@rocketflare/kit-ui/components/shared'
import { useDocumentFacts } from '@rocketflare/kit-ui/hooks/useKnowledge'
import { Link } from 'react-router'

export function DocumentFactsPanel({
  documentId,
  status,
  facts: standing,
}: {
  documentId: string
  status: DocumentStatus
  /** How reading its facts stands, as the document says. */
  facts?: DocumentFactsStatus
}) {
  const facts = useDocumentFacts(documentId, status === 'indexed')
  if (status === 'pending')
    return <Working note="Facts are read once the document is indexed.">Indexing</Working>
  if (status === 'failed')
    return (
      <SectionPanel>
        <EmptyState
          icon={CubeIcon}
          size="sm"
          message="No facts: this document could not be indexed"
        />
      </SectionPanel>
    )
  if (facts.isLoading)
    return (
      <SectionPanel>
        <SkeletonRows rows={4} />
      </SectionPanel>
    )
  if (facts.isError || !facts.data)
    return (
      <SectionPanel>
        <p className="text-sm text-error" role="alert">
          The facts could not be loaded.
        </p>
      </SectionPanel>
    )
  const { groups, entityTypesRegistered, reading } = facts.data
  const toRead = standing && FACTS_TO_READ[standing.state]
  const readAgain = reading?.waiting ? (
    <InProgress>
      <span title={DAILY_LIMIT}>Reading facts</span>
    </InProgress>
  ) : (
    reading?.mayAsk && (
      <ReadFactsButton documentId={documentId} className="btn btn-outline btn-sm">
        Read again
      </ReadFactsButton>
    )
  )
  if (groups.length === 0 && reading?.waiting)
    return <Working note={DAILY_LIMIT}>Reading facts</Working>
  if (groups.length === 0)
    return (
      <SectionPanel>
        <EmptyState
          action={readAgain}
          icon={CubeIcon}
          size="sm"
          message="No facts were read from this document"
          description={
            entityTypesRegistered === 0
              ? 'Fact extraction has no entity types to look for yet, so it reads nothing. A domain or plugin registers them (knowledgeEntityTypes).'
              : 'Facts are read when a document is indexed. This one named none of the entity types the workspace tracks, or it was indexed before extraction was turned on.'
          }
        />
      </SectionPanel>
    )
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-secondary">
          <p>
            {count(groups)} read from this document about {groups.length}{' '}
            {groups.length === 1 ? 'entity' : 'entities'}.
          </p>
          {toRead && !reading?.waiting && (
            <p>
              <span className="font-medium text-base-content">{toRead.label}.</span> {toRead.why}
            </p>
          )}
        </div>
        {readAgain}
      </div>
      {groups.map(group => (
        <EntityGroup
          key={`${group.entity.kind}:${group.entity.type}:${group.entity.id}`}
          group={group}
        />
      ))}
    </div>
  )
}

const DAILY_LIMIT =
  'They show here when it is done. At the daily limit it waits until the next day.'

/** What the tab says while there is nothing to show yet, and something is on its way. */
function Working({ note, children }: { note: string; children: string }) {
  return (
    <SectionPanel>
      <div className="py-4 text-center">
        <InProgress>{children}</InProgress>
        <p className="mt-1 text-xs text-muted">{note}</p>
      </div>
    </SectionPanel>
  )
}

function count(groups: DocumentFactGroup[]): string {
  const n = groups.reduce((sum, g) => sum + g.facts.length, 0)
  return `${n} ${n === 1 ? 'fact' : 'facts'}`
}

function EntityGroup({ group }: { group: DocumentFactGroup }) {
  const { entity } = group
  return (
    <SectionPanel
      flush
      title={
        <span className="inline-flex items-center gap-2 flex-wrap">
          <CubeIcon className="w-4 h-4 text-muted" aria-hidden="true" />
          <Link to={entityPath(entity.type, entity.id)} className="link link-primary">
            {entity.name}
          </Link>
          <span className="badge badge-ghost badge-sm font-normal">{entity.typeLabel}</span>
        </span>
      }
    >
      <ul
        className="divide-y divide-[color:var(--border-subtle)]"
        aria-label={`Facts about ${entity.name}`}
      >
        {group.facts.map(fact => (
          <DocumentFactRow key={fact.id} fact={fact} />
        ))}
      </ul>
    </SectionPanel>
  )
}

function DocumentFactRow({ fact }: { fact: Fact }) {
  const validity = validityLabel(fact)
  const canSettle = useCanSettle()
  const past = fact.state === 'superseded' || fact.state === 'rejected'
  return (
    <li
      className="grid items-start gap-x-4 gap-y-1 px-5 py-2.5 text-sm md:grid-cols-[10rem_minmax(0,2fr)_minmax(0,3fr)]"
      data-fact={fact.id}
    >
      <span className="text-secondary">{factLabel(fact)}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`break-words ${past ? 'text-secondary' : 'font-semibold'}`}>
            <FactValue fact={fact} />
          </span>
          {fact.state !== 'accepted' && <FactStateBadge state={fact.state} />}
          {validity && <span className="text-xs text-muted">{validity}</span>}
        </div>
        {isOpenFact(fact.state) &&
          (canSettle(fact.reviewerUserId) ? (
            <div className="mt-2">
              <FactActions
                facts={[fact]}
                to={`${entityPath(fact.entityType, fact.entityId)}?fact=${encodeURIComponent(fact.key)}`}
              />
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted">{FACT_WAITING}</p>
          ))}
      </div>
      <ProvenanceQuote
        quote={fact.source.quote}
        to={sourceFromFact(fact.source).quoteTo}
        className="mt-0! border-0 bg-transparent p-0!"
      />
    </li>
  )
}
