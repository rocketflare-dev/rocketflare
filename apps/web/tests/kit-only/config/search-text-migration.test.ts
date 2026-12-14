/**
 * The checkout's newest migration that (re)defines `chunks.search_vector` uses kit-ai's
 * `SEARCH_TEXT_CONFIG`, as the schema does (`packages/kit-ai/tests/config/search-text-config.test.ts`).
 * Moved from that file (kit 1.6): it reads the checkout's `apps/web/migrations/`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { SEARCH_TEXT_CONFIG } from '@rocketflare/kit-ai/knowledge/internal/retrieval'
import { describe, expect, it } from 'vitest'

const WEB = path.resolve(import.meta.dirname, '../../..')
const configsIn = (source: string) =>
  [...source.matchAll(/to_tsvector\('([a-z_]+)'/g)].map(m => m[1])

describe('SEARCH_TEXT_CONFIG', () => {
  it('the newest migration defining search_vector uses it too', () => {
    const dir = path.join(WEB, 'migrations')
    const defining = fs
      .readdirSync(dir)
      .filter(f => f.endsWith('.sql'))
      .sort()
      .filter(f =>
        /"search_vector"[^;]*GENERATED ALWAYS AS/.test(fs.readFileSync(path.join(dir, f), 'utf8'))
      )
    const newest = defining[defining.length - 1]
    expect(newest, 'no migration defines chunks.search_vector').toBeDefined()
    const configs = configsIn(fs.readFileSync(path.join(dir, newest as string), 'utf8'))
    expect(configs.length).toBeGreaterThan(0)
    for (const config of configs) expect(config).toBe(SEARCH_TEXT_CONFIG)
  })
})
