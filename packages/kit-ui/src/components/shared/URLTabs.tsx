import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'

export interface TabConfig {
  id: string
  label: string
  content: ReactNode
  icon?: ReactNode
  /**
   * A count beside the label — drawn as a small badge — or a node that draws its own (a tab that
   * shows two counts, each in its own colour and words).
   */
  badge?: ReactNode
}

interface URLTabsProps {
  tabs: TabConfig[]
  defaultTab?: string
  /** Query parameter name (default `tab`) */
  param?: string
  className?: string
  /** Rendered at the end of the tab bar */
  actions?: ReactNode
  /**
   * Keep every tab's content mounted and hide the inactive ones, so what a tab holds — an unsaved
   * edit — outlives a switch to another tab. Off by default: only the active tab renders.
   */
  keepMounted?: boolean
}

/** Tabs whose active state lives in `?tab=`, so deep links and back/forward work. */
export function URLTabs({
  tabs,
  defaultTab,
  param = 'tab',
  className = '',
  actions,
  keepMounted = false,
}: URLTabsProps) {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeId = searchParams.get(param) ?? defaultTab ?? tabs[0]?.id
  const active = tabs.find(t => t.id === activeId) ?? tabs[0]

  const selectTab = (id: string) => {
    const next = new URLSearchParams(searchParams)
    next.set(param, id)
    setSearchParams(next, { replace: true })
  }

  return (
    <div className={className}>
      <div className="flex items-center border-b border-[color:var(--border-default)] mb-6">
        <div role="tablist" className="tabs tabs-border flex-1">
          {tabs.map(tab => {
            const selected = tab.id === active?.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`tab gap-2 ${selected ? 'tab-active font-semibold' : ''}`}
                onClick={() => selectTab(tab.id)}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {/* A text node, so the tab's name reads "Documents 3", not "Documents3": a name is
                    its children's text joined as written, with no space between two spans. */}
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
        {actions && <div className="shrink-0 pb-1">{actions}</div>}
      </div>
      {keepMounted ? (
        tabs.map(tab => (
          <div key={tab.id} role="tabpanel" hidden={tab.id !== active?.id}>
            {tab.content}
          </div>
        ))
      ) : (
        <div role="tabpanel">{active?.content}</div>
      )}
    </div>
  )
}
