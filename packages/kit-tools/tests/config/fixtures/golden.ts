/**
 * The 1.0.0 format examples (`golden/`) and the shape they are compared by, shared by kit-tools'
 * `golden-formats.test.ts` and its kit-only half (`apps/web/tests/kit-only/kit-tools/golden-formats.test.ts`).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const GOLDEN = path.join(import.meta.dirname, 'golden')
const WRITE = process.env.GOLDEN_WRITE === '1'

/**
 * A value's shape: an object's keys (sorted) with their shapes, an array's element shapes (each
 * distinct one once), a scalar's type. `records` names the paths (`a.b`, `*` for any key) whose
 * keys are data, not fields (a package id, a file path): their values must share one shape.
 */
export function shapeOf(value: unknown, records: readonly string[] = [], at = ''): unknown {
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    const shapes = value.map(v => JSON.stringify(shapeOf(v, records, `${at}[]`)))
    return [...new Set(shapes)].sort().map(s => JSON.parse(s))
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (records.some(r => matches(r, at))) {
      const shapes = entries.map(([, v]) => JSON.stringify(shapeOf(v, records, `${at}.*`)))
      return { '<record>': [...new Set(shapes)].sort().map(s => JSON.parse(s)) }
    }
    return Object.fromEntries(
      entries
        .map(([k, v]) => [k, shapeOf(v, records, at ? `${at}.${k}` : k)] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    )
  }
  return typeof value
}

function matches(pattern: string, at: string): boolean {
  const p = pattern.split('.')
  const a = at.split('.')
  return p.length === a.length && p.every((part, i) => part === '*' || part === a[i])
}

/** The example `name`, or (under `GOLDEN_WRITE=1`) today's `text` written as it. */
export function golden(name: string, text: string): string {
  const file = path.join(GOLDEN, name)
  if (WRITE) {
    mkdirSync(GOLDEN, { recursive: true })
    writeFileSync(file, text)
  }
  return readFileSync(file, 'utf8')
}
