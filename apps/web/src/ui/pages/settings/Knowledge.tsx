/**
 * Settings → Knowledge → Facts: whether facts are read from documents, with the organisation's own switch,
 * what they are collected about, and what that has cost. Shown only where Admin has facts on; the
 * switch is off limits, and says why, where a global admin forced them on for this organisation.
 * Turning facts on asks first, and so does reading the documents already stored, once or again:
 * all cost model calls.
 */

import { BookOpenIcon } from '@heroicons/react/24/outline'
import {
  ConfirmModal,
  EmptyState,
  SectionPanel,
  SettingToggle,
  SkeletonRows,
} from '@rocketflare/kit-ui/components/shared'
import { formatCost } from '@rocketflare/kit-ui/hooks/useAiUsage'
import {
  useKnowledgeSettings,
  useReadStoredDocuments,
  useUpdateKnowledgeFacts,
} from '@rocketflare/kit-ui/hooks/useKnowledgeSettings'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import { useState } from 'react'
import { Link } from 'react-router'

const documents = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'document' : 'documents'}`
const about = (microcents: number | null) =>
  microcents === null
    ? 'Each section of each document costs a model call. This model has no known price, so the total is not known.'
    : `This costs about ${formatCost(microcents)} in model calls, estimated from list prices.`
const words = (key: string) => key.replace(/_/g, ' ')

export default function KnowledgeSettings() {
  const { data, isLoading, isError } = useKnowledgeSettings()
  const update = useUpdateKnowledgeFacts()
  const readStored = useReadStoredDocuments()
  const org = useOrgWords()
  const [asking, setAsking] = useState<'on' | 'read' | 'again' | null>(null)
  if (isLoading) return <SkeletonRows rows={4} />
  if (isError || !data) {
    return (
      <p className="text-sm text-error" role="alert">
        Knowledge settings could not be loaded.
      </p>
    )
  }
  const { facts, spend } = data
  const nothingToCollect = facts.entityTypes.length === 0
  const { total, unread, waiting, unreadCostMicrocents, allCostMicrocents } = facts.documents
  const limit =
    spend.dailyLimitUsd === null
      ? 'No daily limit is set'
      : `$${spend.dailyLimitUsd.toFixed(2)} a day`
  const reading = asking === 'read' || asking === 'again'
  const stops =
    spend.dailyLimitUsd === null
      ? 'No daily limit is set, so nothing stops it at a certain amount.'
      : `It stops for the day at $${spend.dailyLimitUsd.toFixed(2)}${reading ? ', and carries on the next day' : ''}.`
  const question = {
    on: {
      title: 'Read facts from documents?',
      message: 'Every new or changed document will cost one model call per section.',
      confirm: 'Turn on',
    },
    read: {
      title: `Read ${documents(unread)} for facts?`,
      message: about(unreadCostMicrocents),
      confirm: 'Read them',
    },
    again: {
      title: `Read all ${documents(total)} again?`,
      message: `${about(allCostMicrocents)} Facts a person confirmed or rejected stay as they are.`,
      confirm: 'Read all again',
    },
  }[asking ?? 'on']
  return (
    <div className="space-y-6">
      <SectionPanel
        title="Facts from documents"
        description="Reads prices, contacts, dates and similar details out of each document, with the sentence each came from. Chat uses them, and doubtful ones wait under Knowledge → To review."
      >
        <SettingToggle
          id="knowledge-facts"
          label="Read facts from documents"
          description={
            facts.decidedBy === 'organisation'
              ? 'Reads new and changed documents from now on.'
              : `Whoever runs this app decided this for your ${org.organisation}.`
          }
          checked={facts.enabled}
          disabled={facts.decidedBy !== 'organisation' || update.isPending}
          onChange={on => (on ? setAsking('on') : update.mutate({ enabled: false }))}
        />
        {facts.enabled && !nothingToCollect && total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
            <div>
              <p className="text-sm font-medium">Documents already here</p>
              <p className="text-sm text-secondary" role="status">
                {waiting > 0
                  ? `Reading ${documents(waiting)}. This carries on if you leave the page.`
                  : unread > 0
                    ? `${documents(unread)} of ${total.toLocaleString()} not read with today's model and fact types.`
                    : 'All read.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {waiting === 0 && unread < total && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={readStored.isPending}
                  onClick={() => setAsking('again')}
                >
                  Read all again
                </button>
              )}
              {unread > 0 && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={readStored.isPending}
                  onClick={() => setAsking('read')}
                >
                  Read {documents(unread)}
                </button>
              )}
            </div>
          </div>
        )}
      </SectionPanel>

      <SectionPanel title="What facts are collected about">
        {nothingToCollect ? (
          <EmptyState
            icon={BookOpenIcon}
            message="Nothing yet"
            description="Facts need something to be about, such as customers or suppliers. Whoever builds this app adds those; until then, turning facts on reads nothing."
          />
        ) : (
          <dl className="divide-y divide-[var(--border-subtle)]">
            {facts.entityTypes.map(type => (
              <div key={type.type} className="py-3 first:pt-0 last:pb-0">
                <dt className="text-sm font-medium">{type.label}</dt>
                <dd className="mt-1 text-sm text-secondary">
                  {type.facts.map(f => words(f.key)).join(', ')}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </SectionPanel>

      <SectionPanel title="Cost" description="Each section of a document is one model call.">
        <dl className="grid gap-4 sm:grid-cols-3">
          <Figure
            label="Facts, last 30 days"
            value={
              formatCost(spend.factsLast30DaysMicrocents) ??
              (spend.factsUnpricedCalls > 0 ? 'Unknown' : '$0.0000')
            }
          />
          <Figure
            label="All knowledge, today"
            value={formatCost(spend.knowledgeTodayMicrocents) ?? '$0.0000'}
          />
          <Figure label="Daily limit" value={limit} />
        </dl>
        <p className="mt-3 text-xs text-muted">
          Estimated from list prices, not a bill.
          {spend.factsUnpricedCalls > 0 &&
            ` ${spend.factsUnpricedCalls.toLocaleString()} call(s) use a model with no known price and are not included.`}
          {spend.dailyLimitUsd !== null &&
            ' At the limit, reading facts waits until the next day; search and indexing carry on.'}{' '}
          <Link className="link" to="/settings?tab=usage">
            See all AI usage
          </Link>
        </p>
      </SectionPanel>

      <ConfirmModal
        isOpen={asking !== null}
        title={question.title}
        message={`${question.message} ${stops}`}
        confirmText={question.confirm}
        onConfirm={() => {
          if (reading) readStored.mutate({ again: asking === 'again' })
          else update.mutate({ enabled: true })
          setAsking(null)
        }}
        onCancel={() => setAsking(null)}
      />
    </div>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-secondary">{label}</dt>
      <dd className="text-base font-medium tabular-nums">{value}</dd>
    </div>
  )
}
