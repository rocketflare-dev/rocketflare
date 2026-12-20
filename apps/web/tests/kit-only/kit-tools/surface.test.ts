/**
 * The plugin surface ledger this checkout ships (`packages/kit-tools/plugin-surface.json`), read the way a
 * compatibility check reads it: every entry it names is a declared entry, and its key shape still
 * matches reality.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/surface.test.ts`, which
 * keeps every case over fixture trees): this one reads the checkout.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Ledger } from '../../../../../packages/kit-tools/src/plugins/internal/surface.mjs'
import {
  LEDGER_ENTRIES,
  readLedger,
} from '../../../../../packages/kit-tools/src/plugins/internal/surface.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')

describe('readLedger', () => {
  it('reads the real ledger, and every entry it names is a declared entry', () => {
    const ledger = readLedger(REPO_ROOT) as Ledger
    expect(ledger).not.toBeNull()
    expect(ledger.size).toBeGreaterThan(400)
    const labels = new Set(LEDGER_ENTRIES.map(e => e.import))
    for (const member of ledger.members.values()) {
      expect(labels.has(member.entry), member.entry).toBe(true)
    }
    // The capability index's own first row, as a canary that the key shape still matches reality.
    expect(ledger.has('@rocketflare/kit-sdk/http', 'requestCtx')).toBe(true)
    expect(ledger.has('@rocketflare/kit-sdk/http', 'RequestCtx.guard')).toBe(true)
  })
})
