/** Reads the lines a gate or a test run wrote, for the tests of them. */
import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import type { TimingLine } from '../../src/gate/timings.mjs'

export const linesOf = (file: string): TimingLine[] =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))

/** Every parent is there, and no part starts before it or ends after it. */
export function expectSoundTree(lines: TimingLine[]) {
  const byKey = new Map(lines.map(l => [l.key, l]))
  expect(byKey.size, 'a key is used once').toBe(lines.length)
  for (const l of lines) {
    if (l.parent === null) continue
    const parent = byKey.get(l.parent)
    expect(parent, `${l.kind} ${l.name}: its parent`).toBeDefined()
    if (!parent) continue
    expect(l.start, `${l.kind} ${l.name}: start`).toBeGreaterThanOrEqual(parent.start)
    expect(l.start + l.seconds * 1000, `${l.kind} ${l.name}: end`).toBeLessThanOrEqual(
      parent.start + parent.seconds * 1000 + 1
    )
  }
}
