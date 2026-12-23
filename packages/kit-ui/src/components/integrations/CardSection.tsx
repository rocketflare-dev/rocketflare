import { type ReactNode, useId } from 'react'

/**
 * One section of a card, always visible: a divider, a clear heading and its content, lined up with
 * the card's name. `quiet` is for "Technical details", the last section, where ids, addresses and
 * the vendor's own errors sit apart from the plain words above.
 */
export function CardSection({
  title,
  quiet = false,
  children,
}: {
  title: ReactNode
  quiet?: boolean
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="ml-[3.25rem] space-y-2 border-t border-[color:var(--border-subtle)] pt-3"
    >
      <h4 id={id} className={`text-sm font-semibold ${quiet ? 'text-muted' : ''}`}>
        {title}
      </h4>
      {children}
    </section>
  )
}

/** The card's last section: what support or a developer reads, never needed to use the card. */
export function TechnicalDetails({ children }: { children: ReactNode }) {
  return (
    <CardSection title="Technical details" quiet>
      <div className="space-y-3 text-sm text-muted">{children}</div>
    </CardSection>
  )
}
