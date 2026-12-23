import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import { type ReactNode, useState } from 'react'

/** How many items a long list shows before "Show more". */
export const SHOW_MORE_INITIAL = 5

export interface ShowMoreProps<T> {
  items: readonly T[]
  /** How many show before "Show more"; the default is `SHOW_MORE_INITIAL`. */
  initial?: number
  /** Renders the items to show now: the first few, or all of them. */
  children: (shown: readonly T[]) => ReactNode
  /** What the items are, for the buttons' names: "recent sends" reads "Show 5 more recent sends". */
  noun?: string
  /**
   * The server holds more than `items`: "Show more" past the end asks for them. `count` is how many
   * the next page brings, when it is known, so the button can say so.
   */
  more?: { onMore: () => void; pending?: boolean; count?: number }
}

/**
 * A long list in place: its first few items, then a button that says how many more there are
 * ("Show 19 more") and "Show less" to fold it back. The buttons sit under the list, on its left
 * edge. The section around it stays visible with its heading; only the list's length changes.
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
  const count = long && !expanded ? items.length - initial : more?.count
  const moreWords = count ? `Show ${count} more` : 'Show more'
  return (
    <>
      {children(shown)}
      {(canMore || (expanded && long)) && (
        <div className="flex flex-wrap gap-2 pt-3">
          {canMore && (
            <button
              type="button"
              className="btn btn-sm btn-outline gap-1 pointer-coarse:min-h-11"
              aria-label={noun ? `${moreWords} ${noun}` : undefined}
              disabled={more?.pending === true && (expanded || !long)}
              onClick={() => {
                if (long && !expanded) setExpanded(true)
                else {
                  setExpanded(true)
                  more?.onMore()
                }
              }}
            >
              <ChevronDownIcon className="size-4" aria-hidden />
              {moreWords}
            </button>
          )}
          {expanded && long && (
            <button
              type="button"
              className="btn btn-sm btn-outline gap-1 pointer-coarse:min-h-11"
              aria-label={noun ? `Show less ${noun}` : undefined}
              onClick={() => setExpanded(false)}
            >
              <ChevronUpIcon className="size-4" aria-hidden />
              Show less
            </button>
          )}
        </div>
      )}
    </>
  )
}
