import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  LinkIcon,
  PowerIcon,
} from '@heroicons/react/24/outline'
import { type ReactNode, useId } from 'react'
import { EmptyState, SectionPanel } from '../shared'

/**
 * The integration settings panels' building blocks, on the kit's `SectionPanel`: a card is a stack
 * of panels (`CardHeader`, then one `CardSection` per section, `TechnicalDetails` last), each with
 * its heading, its description and its buttons on the right, and its content on the panel's own
 * left edge. A panel is a named region, so a screen reader lists it and a test finds it by name.
 */
export function CardSection({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode
  description?: ReactNode
  /** Right-aligned buttons: the section's own, never more than one primary. */
  actions?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <div role="region" aria-labelledby={id}>
      <SectionPanel
        title={<span id={id}>{title}</span>}
        description={description}
        actions={actions}
      >
        <div className="space-y-4">{children}</div>
      </SectionPanel>
    </div>
  )
}

/**
 * A block inside a panel under its own smaller heading ("Recent sends", "Connected accounts"),
 * divided from what is above it by a rule. `actions` sit on the heading's line, at the right.
 */
export function CardBlock({
  title,
  actions,
  children,
}: {
  title: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="space-y-2 border-t border-[color:var(--border-subtle)] pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-sm font-semibold">
          {title}
        </h3>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

/** A list of rows inside a panel: one line each, a hairline between them. */
export const ROWS_CLASS = 'divide-y divide-[color:var(--border-subtle)]'

/** Read-only facts, one per row: the name on the left, the value on the right (stacked when narrow). */
export function Facts({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <dl aria-label={label} className={`${ROWS_CLASS} text-sm`}>
      {children}
    </dl>
  )
}

export function Fact({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-0.5 py-2 first:pt-0 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
      <dt className="text-muted">{name}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

/**
 * One group of facts in "Technical details" (the integration's, one account's, its updates'), under
 * a small heading when there are several, a rule between groups.
 */
export function FactGroup({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-[color:var(--border-subtle)] pt-4 first:border-t-0 first:pt-0">
      {title && <h3 className="text-sm font-semibold">{title}</h3>}
      {children}
    </section>
  )
}

/** "Technical details" before anything is connected: where the account's details will appear. */
export function NothingConnected() {
  return (
    <FactGroup>
      <EmptyState
        size="sm"
        icon={LinkIcon}
        message="Nothing is connected yet."
        description="Once it is connected, its account details appear here."
      />
    </FactGroup>
  )
}

/**
 * The card's first panel: the vendor's mark, its name with the status beside it, a quiet line
 * under it, the sentence that says what is wrong or what it is for, and the card's buttons on the
 * right. The mark's indent is this header's alone; `children` (an address field, the accounts) sit
 * below it on the panel's own left edge.
 */
export function CardHeader({
  mark,
  title,
  subtitle,
  status,
  sentence,
  outcome,
  actions,
  children,
}: {
  mark: ReactNode
  title: string
  /** A quiet line under the name: what kind of connection it is. */
  subtitle?: ReactNode
  /** The status badge and when it was last checked. */
  status: ReactNode
  /** What is wrong and what to do, or what it is for. */
  sentence: ReactNode
  /** The answer to Test connection: a live region, always there. */
  outcome?: ReactNode
  /** The card's buttons, the one primary first. */
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <section className="surface-panel space-y-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-1 basis-80 items-start gap-3">
          {mark}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-base font-semibold leading-6">{title}</h2>
              {status}
            </div>
            {subtitle && <p className="truncate text-sm text-muted">{subtitle}</p>}
            {sentence}
            {outcome}
          </div>
        </div>
        {actions && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>
        )}
      </div>
      {children}
    </section>
  )
}

/**
 * Whether an integration or an AI tool connection is on for the organisation, in one line across
 * its card with the button that changes it: a mark, the word, and what it means for people. The
 * account's own health is the badge beside the name.
 */
export function OnOffStrip({
  state,
  words,
  action,
}: {
  state: 'on' | 'off' | 'setup'
  words: string
  action?: ReactNode
}) {
  const look = {
    on: { label: 'On', Icon: CheckCircleIcon, tone: 'text-success' },
    off: { label: 'Off', Icon: PowerIcon, tone: 'text-muted' },
    setup: { label: 'Not set up', Icon: ExclamationTriangleIcon, tone: 'text-warning' },
  }[state]
  return (
    <div
      role="group"
      aria-label="On or off"
      className="surface-inset flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[var(--radius-control)] px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
        <look.Icon className={`size-6 shrink-0 ${look.tone}`} aria-hidden />
        <p className="text-sm text-secondary">
          <strong className="mr-2 text-base font-semibold text-[color:var(--text-primary)]">
            {look.label}
          </strong>
          {words}
        </p>
      </div>
      {action}
    </div>
  )
}

/** The card's last panel: what support or a developer reads, never needed to use the card. */
export function TechnicalDetails({ children }: { children: ReactNode }) {
  return (
    <CardSection
      title="Technical details"
      description="Ids, addresses and the service's own messages, for support or a developer."
    >
      <div className="text-sm">{children}</div>
    </CardSection>
  )
}
