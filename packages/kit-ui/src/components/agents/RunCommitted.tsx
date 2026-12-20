/**
 * What a run that failed or was cancelled had already saved (`run.committed`, recorded by the
 * agent's `ctx.committed`), so the page never says "nothing was saved" when something was.
 *
 * The value is the agent's own ids and scalars: it is summarised as short lines (`Invoice id:
 * 7f3a…`), never shown as raw JSON. `summariseCommitted` is the pure half, tested on its own.
 */
import { CheckCircleIcon } from '@heroicons/react/24/outline'

/** At most this many lines; the rest is counted. */
const MAX_LINES = 6
/** A long string value is clipped to this many characters. */
const MAX_VALUE_CHARS = 80

function words(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function scalar(value: unknown): string | null {
  if (typeof value === 'string') {
    return value.length > MAX_VALUE_CHARS ? `${value.slice(0, MAX_VALUE_CHARS - 1)}…` : value
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function brief(value: unknown): string {
  const text = scalar(value)
  if (text !== null) return text
  if (Array.isArray(value)) {
    const items = value.map(scalar)
    if (items.length > 0 && items.length <= 3 && items.every(item => item !== null)) {
      return items.join(', ')
    }
    return count(value.length, 'item', 'items')
  }
  if (value && typeof value === 'object') return count(Object.keys(value).length, 'field', 'fields')
  return '—'
}

/**
 * Short lines for a committed value: a scalar is one line, an object one line per field
 * (`Label: value`), an array its items or their count. Null or undefined gives no line.
 */
export function summariseCommitted(value: unknown): string[] {
  if (value === null || value === undefined) return []
  let lines: string[]
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    lines = Object.entries(value)
      .filter(([, field]) => field !== null && field !== undefined)
      .map(([key, field]) => `${words(key)}: ${brief(field)}`)
  } else {
    lines = [brief(value)]
  }
  if (lines.length <= MAX_LINES) return lines
  return [...lines.slice(0, MAX_LINES), `and ${lines.length - MAX_LINES} more`]
}

export function RunCommitted({
  value,
  status,
}: {
  /** `run.committed`; renders nothing when null. */
  value: unknown
  /** How the run ended: the heading says it. */
  status: 'failed' | 'cancelled'
}) {
  const lines = summariseCommitted(value)
  if (lines.length === 0) return null
  const heading = status === 'failed' ? 'Saved before it failed' : 'Saved before it was cancelled'
  return (
    <section className="surface-panel flex items-start gap-3 text-sm" aria-label={heading}>
      <CheckCircleIcon className="w-5 h-5 shrink-0 text-success" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-medium">{heading}</p>
        <ul className="text-secondary break-words">
          {lines.map(line => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </section>
  )
}
