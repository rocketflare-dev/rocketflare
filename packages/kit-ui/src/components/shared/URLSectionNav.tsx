import { useId } from 'react'
import { useSearchParams } from 'react-router'
import type { TabConfig } from './URLTabs'

/** A heading in the section nav and the tabs under it, in order. */
export interface TabGroup {
  label: string
  tabs: TabConfig[]
}

interface URLSectionNavProps {
  groups: TabGroup[]
  defaultTab?: string
  /** Query parameter name (default `tab`), as `URLTabs`: a link to a section is the same. */
  param?: string
  /** The nav's accessible name ("Settings sections"). */
  label: string
}

/**
 * Sections in a left column, grouped under headings, with the active one's content beside it —
 * for a page with more sections than a tab row holds (Settings). The active section lives in
 * `?tab=` exactly as in `URLTabs`, so links and back/forward behave the same. Each group is a
 * vertical tab list named by its heading; below `lg` the column becomes one select of the same
 * groups, so a phone gets a single control rather than a wall of links.
 */
export function URLSectionNav({ groups, defaultTab, param = 'tab', label }: URLSectionNavProps) {
  const [searchParams, setSearchParams] = useSearchParams()
  const baseId = useId()
  const tabs = groups.flatMap(g => g.tabs)
  const activeId = searchParams.get(param) ?? defaultTab ?? tabs[0]?.id
  const active = tabs.find(t => t.id === activeId) ?? tabs[0]

  const select = (id: string) => {
    const next = new URLSearchParams(searchParams)
    next.set(param, id)
    setSearchParams(next, { replace: true })
  }

  return (
    <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
      <div className="lg:hidden mb-6">
        <label htmlFor={`${baseId}-select`} className="sr-only">
          {label}
        </label>
        <select
          id={`${baseId}-select`}
          className="select select-sm w-full pointer-coarse:min-h-11"
          value={active?.id ?? ''}
          onChange={e => select(e.target.value)}
        >
          {groups.map(group => (
            <optgroup key={group.label} label={group.label}>
              {group.tabs.map(tab => (
                <option key={tab.id} value={tab.id}>
                  {tab.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      <nav aria-label={label} className="hidden lg:block">
        <div className="sticky top-4 space-y-5">
          {groups.map((group, g) => {
            const headingId = `${baseId}-group-${g}`
            return (
              <div key={group.label}>
                <h2 id={headingId} className="px-3 pb-1.5 text-xs font-medium text-muted">
                  {group.label}
                </h2>
                <div
                  role="tablist"
                  aria-orientation="vertical"
                  aria-labelledby={headingId}
                  className="flex flex-col gap-0.5"
                >
                  {group.tabs.map(tab => {
                    const selected = tab.id === active?.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-controls={`${baseId}-panel`}
                        className={`flex items-center gap-2.5 rounded-field px-3 py-1.5 text-left text-sm motion-safe:transition-colors pointer-coarse:min-h-11 ${
                          selected
                            ? 'bg-base-200 font-semibold text-base-content'
                            : 'text-secondary hover:bg-base-200 hover:text-base-content'
                        }`}
                        onClick={() => select(tab.id)}
                      >
                        {tab.icon && (
                          <span className="shrink-0 [&>svg]:w-4 [&>svg]:h-4">{tab.icon}</span>
                        )}
                        <span className="flex-1 min-w-0 truncate">{tab.label}</span>
                        {tab.badge != null && tab.badge !== false && ' '}
                        {typeof tab.badge === 'string' || typeof tab.badge === 'number' ? (
                          <span className="badge badge-sm">{tab.badge}</span>
                        ) : (
                          tab.badge
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </nav>

      <div id={`${baseId}-panel`} role="tabpanel" className="min-w-0">
        {active?.content}
      </div>
    </div>
  )
}

/**
 * Tabs grouped under their headings, in the order each heading first appears: the core groups
 * first because their tabs come first, then each unit's. A tab naming no group takes `fallback`.
 */
export function groupTabs(
  tabs: readonly (TabConfig & { group?: string })[],
  fallback: string
): TabGroup[] {
  const groups: TabGroup[] = []
  for (const { group, ...tab } of tabs) {
    const label = group ?? fallback
    const existing = groups.find(g => g.label === label)
    if (existing) existing.tabs.push(tab)
    else groups.push({ label, tabs: [tab] })
  }
  return groups
}
