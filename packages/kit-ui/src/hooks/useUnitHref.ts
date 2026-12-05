/**
 * Links inside Settings → Domains: the search string that selects one unit, the overview or the
 * agents-and-tools inventory, keeping the other params, so a selection is linkable and the back
 * button walks them.
 */
import { useSearchParams } from 'react-router'

/** The `view` that shows the agents-and-tools inventory instead of a unit. */
export const INVENTORY_VIEW = 'inventory'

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
