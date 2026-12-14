/** Every committed dataset parses with the shared `EvalCase` schema, and bad lines say where. */
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { loadDataset, parseDataset } from '@rocketflare/kit-evals'
import { describe, expect, it } from 'vitest'

/** This app's datasets, where `loadDataset` reads them by default. */
const DATASETS_DIR = path.resolve(import.meta.dirname, '../datasets')

describe('datasets', () => {
  const names = readdirSync(DATASETS_DIR)
    .filter(f => f.endsWith('.jsonl'))
    .map(f => f.replace(/\.jsonl$/, ''))

  // That the kit ships its starter datasets is the kit's fact, pinned kit-only
  // (`apps/web/tests/kit-only/eval-datasets.test.ts`): an app replaces or removes them.
  for (const name of names) {
    it(`${name}.jsonl parses, and every case says what "good" means`, () => {
      const cases = loadDataset(name)
      expect(cases.length).toBeGreaterThan(0)
      for (const c of cases) {
        const e = c.expected
        expect(Boolean(e.rubric || e.contains?.length || e.tools || e.output), c.id).toBe(true)
      }
    })
  }

  it('names the line of a malformed or duplicate case', () => {
    expect(() => parseDataset('x', '{"id":"a","input":"q"}\nnot json')).toThrow(
      /x\.jsonl:2: not JSON/
    )
    expect(() => parseDataset('x', '{"id":"Bad Id","input":"q"}')).toThrow(/x\.jsonl:1: id/)
    expect(() => parseDataset('x', '{"id":"a","input":"q"}\n{"id":"a","input":"r"}')).toThrow(
      /duplicate case id "a"/
    )
  })
})
