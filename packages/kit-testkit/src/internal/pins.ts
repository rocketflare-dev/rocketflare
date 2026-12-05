/**
 * A pin: what the code answers TODAY, recorded once on the base and compared on every run after,
 * one test per case. A refactor of access-control code records its pins before it moves anything
 * (`ROLE_PINS_WRITE=1 pnpm test api <file>` on the base commit), commits the JSON beside the test,
 * then moves the rule; the pins must pass unchanged. A deliberate change of answer re-records the
 * one file on purpose and the diff of the JSON is the change, reviewed like code.
 *
 * The write is byte-stable: a run whose answers match the file leaves it untouched, and a run that
 * changes some answers rewrites only those entries. An unchanged entry keeps its recorded text
 * exactly (its layout and its string escapes), the file's order is kept and a new case goes in at
 * its sorted place; a changed or new entry is laid out as Biome lays the file out (objects open, an
 * array on one line while it fits in 100 columns) and escapes as the file already does.
 *
 *     const pins = pinFile(path.join(import.meta.dirname, '__pins__'), 'role-rules-reads')
 *     it('owner GET /api/activity', async () => pins.check('owner GET /api/activity', await observe()))
 *     afterAll(pins.save)
 */
import fs from 'node:fs'
import path from 'node:path'
import { expect } from 'vitest'

export interface PinFile {
  /** Compare `observed` with the recorded answer for `name` (or record it, in write mode). */
  check(name: string, observed: unknown): void
  /** Write the recorded answers back (write mode only); call from `afterAll`. */
  save(): void
}

/** The pins named `name`, kept in `dir` (the test's own `__pins__` folder, beside it). */
export function pinFile(dir: string, name: string): PinFile {
  const file = path.join(dir, `${name}.json`)
  const write = process.env.ROLE_PINS_WRITE === '1'
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  const recorded: Record<string, unknown> = text === null ? {} : JSON.parse(text)
  const seen: Record<string, unknown> = {}
  return {
    check(caseName, observed) {
      const plain = JSON.parse(JSON.stringify(observed ?? null))
      if (write) {
        seen[caseName] = plain
        return
      }
      expect(Object.hasOwn(recorded, caseName), `no recorded pin for "${caseName}"`).toBe(true)
      expect(plain).toEqual(recorded[caseName])
    },
    save() {
      if (!write) return
      const next = renderPins(text, { ...recorded, ...seen })
      if (next === text) return
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(file, next)
    },
  }
}

/** Biome's line width for this repository's JSON (`biome.json`). */
const WIDTH = 100

/**
 * The pins file for `answers`, written over `previous` (the file's text, or null for a new file):
 * `previous` itself when every answer is the one it records, else `previous` with only the
 * changed and new entries rewritten.
 */
export function renderPins(previous: string | null, answers: Record<string, unknown>): string {
  const entries = previous === null ? null : topLevelEntries(previous)
  // A file written with `·` keeps its escapes; one written with `·` keeps the character.
  const ascii =
    previous !== null && /\\u[0-9a-f]{4}/i.test(previous) && !/[^\0-\x7f]/.test(previous)
  const str = (s: string) => quote(s, ascii)
  const raw = new Map(entries?.map(e => [e.key, e.text]))
  // The file's own order, each new case in before the first recorded one it sorts ahead of.
  const order = entries ? entries.map(e => e.key) : []
  for (const key of Object.keys(answers).sort()) {
    if (raw.has(key)) continue
    const at = order.findIndex(k => k > key)
    order.splice(at === -1 ? order.length : at, 0, key)
  }
  const keys = order.filter(key => Object.hasOwn(answers, key))
  const body = keys.map((key, i) => {
    const kept = raw.get(key)
    if (kept !== undefined && sameJson(JSON.parse(`{${kept}}`)[key], answers[key])) return kept
    const prefix = `  ${str(key)}: `
    return `${prefix}${layout(answers[key], 2, prefix.length, i < keys.length - 1 ? 1 : 0, str)}`
  })
  const out = body.length === 0 ? '{}\n' : `{\n${body.join(',\n')}\n}\n`
  return out === previous ? previous : out
}

/** A JSON string literal, every non-ASCII character escaped when the file escapes them. */
function quote(s: string, ascii: boolean): string {
  const json = JSON.stringify(s)
  return ascii
    ? json.replace(/[^\0-\x7f]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
    : json
}

/**
 * `value` as Biome keeps it: a non-empty object one key per line, an array on one line when that
 * line fits (`column` is where it starts, `tail` the characters after it), else one per line.
 */
function layout(
  value: unknown,
  indent: number,
  column: number,
  tail: number,
  str: (s: string) => string
): string {
  const pad = ' '.repeat(indent + 2)
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    const inline = `[${value.map(v => layout(v, indent + 2, 0, 0, str)).join(', ')}]`
    if (!inline.includes('\n') && column + inline.length + tail <= WIDTH) return inline
    const items = value.map(
      (v, i) => `${pad}${layout(v, indent + 2, pad.length, i < value.length - 1 ? 1 : 0, str)}`
    )
    return `[\n${items.join(',\n')}\n${' '.repeat(indent)}]`
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value)
    if (keys.length === 0) return '{}'
    const items = keys.map((k, i) => {
      const prefix = `${pad}${str(k)}: `
      const v = (value as Record<string, unknown>)[k]
      return `${prefix}${layout(v, indent + 2, prefix.length, i < keys.length - 1 ? 1 : 0, str)}`
    })
    return `{\n${items.join(',\n')}\n${' '.repeat(indent)}}`
  }
  return typeof value === 'string' ? str(value) : JSON.stringify(value)
}

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical)
  if (v !== null && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map(k => [k, canonical((v as Record<string, unknown>)[k])])
    )
  return v
}

/**
 * The top-level entries of a pins file, each its key and its exact text (`  "key": value`), or
 * null when the file is not `{`, entries joined by `,\n`, `}` and a newline: then every entry is
 * written afresh.
 */
function topLevelEntries(text: string): { key: string; text: string }[] | null {
  if (text === '{}\n') return []
  const m = /^\{\n([\s\S]*)\n\}\n$/.exec(text)
  if (!m) return null
  const body = m[1]
  const entries: { key: string; text: string }[] = []
  let start = 0
  let depth = 0
  let inString = false
  for (let i = 0; i <= body.length; i++) {
    const c = body[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') depth--
    else if (i === body.length || (c === ',' && depth === 0)) {
      const entry = body.slice(start, i)
      const key = /^ {2}("(?:[^"\\]|\\.)*"):/.exec(entry)
      if (!key) return null
      entries.push({ key: JSON.parse(key[1]), text: entry })
      if (c === ',' && body[i + 1] !== '\n') return null
      start = i + 2
    }
  }
  return entries
}
