/**
 * The left sub-nav of Settings → Domains: "Overview" first, then "Agents and tools" (the unit
 * inventory, `?view=inventory`), then the app's domains, then its plugins, each a link to
 * `?tab=domains&unit=<id>` (the overview drops `unit`), so a unit is
 * linkable and the back button walks the selections. The current entry carries
 * `aria-current="page"`; each entry shows the unit's state markers (off, groups granted a role,
 * a lowered budget), and its `aria-label` says them in words.
 *
 * Below `lg` the list is hidden and a select above the content does the same job: one control,
 * not a column squeezed beside the settings.
 *
 * The rows follow the Groups tab's type list (`bg-primary/10 text-primary` for the current one)
 * inside a `SectionPanel`; the kit has no shared sub-nav component.
 */
import {
  BanknotesIcon,
  Squares2X2Icon,
  UserGroupIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import type { DomainUnit } from '@rocketflare/shared/domain-grants'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { SectionPanel } from '@/ui/components/shared'

/** What the nav shows beside a unit's name. */
export interface UnitMarkers {
  off: boolean
  grants: number
  budgetLowered: boolean
}

/** The `view` that shows the agents-and-tools inventory instead of a unit. */
export const INVENTORY_VIEW = 'inventory'
/** The select's value for the inventory: a unit id never holds a colon. */
const INVENTORY_OPTION = 'view:inventory'

/**
 * The search string that selects `unit` (null = the overview, `{ view: 'inventory' }` = the
 * agents-and-tools inventory), keeping the other params.
 */
export function useUnitHref() {
  const [params] = useSearchParams()
  return (unit: string | null | { view: typeof INVENTORY_VIEW }) => {
    const next = new URLSearchParams(params)
    next.set('tab', 'domains')
    next.delete('view')
    if (typeof unit === 'string') next.set('unit', unit)
    else next.delete('unit')
    if (unit && typeof unit === 'object') next.set('view', unit.view)
    return `?${next.toString()}`
  }
}

export function DomainNav({
  units,
  selected,
  markers,
  traced,
  inventory = false,
}: {
  units: readonly DomainUnit[]
  /** The unit shown, or null for the overview. */
  selected: string | null
  markers: (id: string) => UnitMarkers
  /** The unit traced in the diagram, outlined here too. */
  traced: string | null
  /** The agents-and-tools inventory is shown. */
  inventory?: boolean
}) {
  const href = useUnitHref()
  const navigate = useNavigate()
  const domains = units.filter(u => u.kind === 'domain')
  const plugins = units.filter(u => u.kind !== 'domain')
  const groups = [
    { key: 'domain', label: 'App domains', items: domains },
    { key: 'plugin', label: 'Plugins', items: plugins },
  ].filter(g => g.items.length > 0)

  return (
    <>
      <div className="lg:hidden">
        <label htmlFor="domain-unit-select" className="sr-only">
          Domain or plugin to show
        </label>
        <select
          id="domain-unit-select"
          className="select select-bordered w-full"
          value={inventory ? INVENTORY_OPTION : (selected ?? '')}
          onChange={e =>
            navigate(
              href(
                e.target.value === INVENTORY_OPTION
                  ? { view: INVENTORY_VIEW }
                  : e.target.value || null
              )
            )
          }
        >
          <option value="">Overview</option>
          <option value={INVENTORY_OPTION}>Agents and tools</option>
          {groups.map(g => (
            <optgroup key={g.label} label={g.label}>
              {g.items.map(u => (
                <option key={u.id} value={u.id}>
                  {u.id}
                  {markers(u.id).off ? ' (off)' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      <nav aria-label="Domains and plugins" className="hidden lg:block">
        <SectionPanel className="p-3">
          <ul className="space-y-0.5">
            <li>
              <NavRow to={href(null)} current={selected === null && !inventory}>
                <span className="flex items-center gap-2">
                  <Squares2X2Icon className="h-4 w-4 text-muted" aria-hidden="true" />
                  Overview
                </span>
              </NavRow>
            </li>
            <li>
              <NavRow to={href({ view: INVENTORY_VIEW })} current={inventory}>
                <span className="flex items-center gap-2">
                  <WrenchScrewdriverIcon className="h-4 w-4 text-muted" aria-hidden="true" />
                  Agents and tools
                </span>
              </NavRow>
            </li>
          </ul>
          {groups.map(g => (
            <div key={g.label} className="mt-4">
              <h3 id={`domain-nav-${g.key}`} className="px-2 pb-1 text-xs font-medium text-muted">
                {g.label}
              </h3>
              <ul className="space-y-0.5" aria-labelledby={`domain-nav-${g.key}`}>
                {g.items.map(u => (
                  <li key={u.id}>
                    <NavRow
                      to={href(u.id)}
                      current={selected === u.id}
                      traced={traced === u.id}
                      off={markers(u.id).off}
                      label={markersLabel(u.id, markers(u.id))}
                    >
                      <span className="truncate">{u.id}</span>
                      <Markers {...markers(u.id)} />
                    </NavRow>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </SectionPanel>
      </nav>
    </>
  )
}

function NavRow({
  to,
  current,
  traced = false,
  off = false,
  label,
  children,
}: {
  to: string
  current: boolean
  traced?: boolean
  off?: boolean
  /** The link's name when the markers need saying in words. */
  label?: string
  children: React.ReactNode
}) {
  return (
    <Link
      to={to}
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      data-traced={traced || undefined}
      className={`flex min-w-0 items-center justify-between gap-2 rounded-btn px-2 py-1.5 text-sm transition-colors duration-150 ${
        current ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-base-200'
      } ${off && !current ? 'text-secondary' : ''} ${
        traced ? 'outline-2 outline-offset-1 outline-[var(--focus-ring)]' : ''
      }`}
    >
      {children}
    </Link>
  )
}

/** "hr, 2 groups granted, budget lowered, off": the markers in words, for the link's name. */
function markersLabel(id: string, { off, grants, budgetLowered }: UnitMarkers): string {
  return [
    id,
    grants > 0 && `${grants} ${grants === 1 ? 'group' : 'groups'} granted`,
    budgetLowered && 'budget lowered',
    off && 'off',
  ]
    .filter(Boolean)
    .join(', ')
}

/** The visible markers; the link's `aria-label` says them in words. */
function Markers({ off, grants, budgetLowered }: UnitMarkers) {
  if (!off && grants === 0 && !budgetLowered) return null
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
      {grants > 0 && (
        <span className="flex items-center gap-0.5 tabular-nums" title="Groups with a role">
          <UserGroupIcon className="h-3.5 w-3.5" />
          {grants}
        </span>
      )}
      {budgetLowered && (
        <span title="Budget lowered">
          <BanknotesIcon className="h-3.5 w-3.5" />
        </span>
      )}
      {off && (
        <span className="status-badge no-dot" data-status="inactive">
          Off
        </span>
      )}
    </span>
  )
}
