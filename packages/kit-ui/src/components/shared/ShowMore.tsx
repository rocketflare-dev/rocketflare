import { type ReactNode, useState } from 'react'

/** How many items a long list shows before "Show more". */
export const SHOW_MORE_INITIAL = 5

export interface ShowMoreProps<T> {
  items: readonly T[]
  /** How many show before "Show more"; the default is `SHOW_MORE_INITIAL`. */
  initial?: number
  /** Renders the items to show now: the first few, or all of them. */
  children: (shown: readonly T[]) => ReactNode
  /** What the items are, for the buttons' names: "recent sends" reads "Show more recent sends". */
  noun?: string
  /** The server holds more than `items`: "Show more" past the end asks for them. */
  more?: { onMore: () => void; pending?: boolean }
}

/**
 * A long list in place: its first few items, then "Show more" for the rest and "Show less" to fold
 * it back. The section around it stays visible with its heading; only the list's length changes.
 */
export function ShowMore<T>({
  items,
  initial = SHOW_MORE_INITIAL,
  children,
  noun,
  more,
}: ShowMoreProps<T>) {
  const [expanded, setExpanded] = useState(false)
  const long = items.length > initial
  const shown = expanded || !long ? items : items.slice(0, initial)
  const canMore = (long && !expanded) || more !== undefined
  const name = (verb: string) => (noun ? `${verb} ${noun}` : undefined)
  return (
    <>
      {children(shown)}
      {(canMore || (expanded && long)) && (
        <div className="flex flex-wrap gap-2">
          {canMore && (
            <button
              type="button"
              className="btn btn-xs btn-ghost pointer-coarse:min-h-11"
              aria-label={name('Show more')}
              disabled={more?.pending === true && (expanded || !long)}
              onClick={() => {
                if (long && !expanded) setExpanded(true)
                else {
                  setExpanded(true)
                  more?.onMore()
                }
              }}
            >
              Show more
            </button>
          )}
          {expanded && long && (
            <button
              type="button"
              className="btn btn-xs btn-ghost pointer-coarse:min-h-11"
              aria-label={name('Show less')}
              onClick={() => setExpanded(false)}
            >
              Show less
            </button>
          )}
        </div>
      )}
    </>
  )
}
