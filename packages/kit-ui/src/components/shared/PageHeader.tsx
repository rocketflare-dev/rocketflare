import type { ReactNode } from 'react'
import { Link } from 'react-router'

export interface Breadcrumb {
  label: string
  to?: string
}

interface PageHeaderProps {
  title: ReactNode
  description?: ReactNode
  breadcrumbs?: Breadcrumb[]
  /** Small tags beside the title (status badge, count) — pass several as a fragment so each wraps */
  badge?: ReactNode
  /** Right-aligned controls — pass several as a fragment so each wraps */
  actions?: ReactNode
  className?: string
}

/** The trail above a page title, on its own for a surface with no `PageHeader` (an editor toolbar). */
export function Breadcrumbs({
  items,
  className = '',
}: {
  items: Breadcrumb[]
  className?: string
}) {
  return (
    <nav aria-label="Breadcrumb" className={`text-xs text-muted ${className}`}>
      <ol className="flex flex-wrap items-center gap-1 pointer-coarse:gap-2">
        {items.map((crumb, i) => (
          <li
            key={crumb.to ?? crumb.label}
            className="flex items-center gap-1 pointer-coarse:gap-2"
          >
            {i > 0 && <span aria-hidden="true">/</span>}
            {/* A 44px tap on a touch screen around a line of small text, which stays where it is. */}
            {crumb.to ? (
              <Link to={crumb.to} className="touch-target hover:underline">
                {crumb.label}
              </Link>
            ) : (
              <span>{crumb.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

/**
 * Page title row: breadcrumbs, a modest title (no enormous headings), description, actions.
 *
 * Nothing in it is ever cut off. The title WRAPS rather than truncating, at every width — a
 * record's name is the one thing its header must show whole, and an imported record's name can run
 * to 120 characters; the badges are a row of their own that sits beside the title while there is
 * room and drops under it (and wraps within itself) when there is not; the actions drop to a row of
 * their own the same way. So a phone shows "Northwind Trading Ltd." over its badges and buttons,
 * where a one-line row cut it to "Nort…", and a title that fits beside its badges reads as it
 * always did.
 *
 * `.page-header` (the block) and `.page-header-title` (the `h1`) are class hooks with no rules of
 * their own: an app restyles every page title from its `index.css`, never by editing this file.
 */
export function PageHeader({
  title,
  description,
  breadcrumbs,
  badge,
  actions,
  className = '',
}: PageHeaderProps) {
  return (
    <div className={`page-header mb-6 ${className}`}>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <Breadcrumbs items={breadcrumbs} className="mb-1.5" />
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* The title block takes the row and the actions keep its right end: a long description
            line no longer pushes them onto a row of their own. Only when the row is narrower than
            the block's basis (a phone) do they wrap, and `ml-auto` keeps them on the right. */}
        <div className="min-w-0 flex-1 basis-[28rem]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            {/* `min-w-0` lets an unbroken word shrink to the line too, where `break-words` splits it. */}
            <h1 className="page-header-title min-w-0 text-xl font-semibold tracking-tight break-words">
              {title}
            </h1>
            {badge && <div className="flex flex-wrap items-center gap-2">{badge}</div>}
          </div>
          {description && <p className="text-sm text-secondary mt-1">{description}</p>}
        </div>
        {/* `max-w-full`: never wider than the header — a set of actions wider than a phone wraps
            within it rather than running off the screen. Pass several controls as a fragment, so
            each is an item that wraps; one group wider than the row cannot. `justify-end-safe`:
            whatever still overflows does so to the RIGHT, where it can be scrolled to —
            `justify-end` pushed it off the left edge, out of reach. */}
        {actions && (
          <div className="ml-auto flex min-w-0 max-w-full shrink-0 flex-wrap items-center justify-end-safe gap-2">
            {actions}
          </div>
        )}
      </div>
    </div>
  )
}
