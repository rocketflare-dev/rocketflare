/**
 * The kit's crons a plugin upgrade or removal must keep are read from the kit units the checkout
 * carries, not from a list the kit shipped: a copy that patched a kit unit's schedule (moved the
 * agent-run sweep off `16 * * * *`) keeps its own expression, and the one it moved away from is a
 * plugin's like any other. The `config` project: no database.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  droppedCrons,
  KIT_CRONS,
  kitCronsIn,
  scheduledTaskKeys,
} from '../../src/plugins/internal/plugin-lib.mjs'

const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

function checkout(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-kit-crons-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

describe('scheduledTaskKeys', () => {
  it("reads a unit's top-level cron keys, never a nested object's or a comment's", () => {
    const source = [
      'export const unit = {',
      '  scheduledTasks: {',
      "    // it's the nightly one",
      "    '0 4 * * *': [prune, other({ '1 * * * *': 2 })],",
      '    "23 * * * *": [sweep],',
      '  },',
      "  other: { '5 5 * * *': 1 },",
      '}',
    ].join('\n')
    expect(scheduledTaskKeys(source)).toEqual(['0 4 * * *', '23 * * * *'])
  })
})

describe('kitCronsIn', () => {
  it('is null where no kit package exists, so the caller falls back to KIT_CRONS', () => {
    expect(kitCronsIn(checkout({ 'apps/web/src/x.ts': '' }))).toBeNull()
  })

  it("reads a patched kit unit's moved sweep, and never drops a shipped kit expression", () => {
    const root = checkout({
      'packages/kit-core/src/unit.ts': "const u = { scheduledTasks: { '0 4 * * *': [a] } }\n",
      'packages/kit-agents/src/unit.ts':
        "const u = { scheduledTasks: { '0 4 * * *': [b], '23 * * * *': [sweep] } }\n",
      // Tooling and test fixtures are not units the Worker runs.
      'packages/kit-testkit/src/fixtures.ts': "const f = { scheduledTasks: { '9 9 * * *': [] } }\n",
    })
    const kitCrons = kitCronsIn(root) as string[]
    expect(kitCrons).toEqual(['0 4 * * *', '16 * * * *', '23 * * * *'])
    // A plugin that also ran on the kit's expressions is removed: the copy's sweep stays, and so
    // does the shipped one (a key the reader cannot see must never let a kit cron be stripped).
    const plugin = { id: 'orders', crons: ['23 * * * *', '16 * * * *', '5 5 * * *'] }
    expect(droppedCrons(plugin, null, { kitCrons })).toEqual(['5 5 * * *'])
    // Before: the shipped list alone stripped the copy's own sweep.
    expect(droppedCrons(plugin, null, { kitCrons: KIT_CRONS })).toEqual(['23 * * * *', '5 5 * * *'])
  })

  it('reads a key with an escaped quote in it', () => {
    expect(
      scheduledTaskKeys(
        "const u = { scheduledTasks: { 'it\\'s 0 4 * * *': [a], '7 * * * *': [b] } }"
      )
    ).toEqual(["it's 0 4 * * *", '7 * * * *'])
  })
})
