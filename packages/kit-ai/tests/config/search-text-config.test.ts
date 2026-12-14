/**
 * The lexical leg queries with `to_tsquery(SEARCH_TEXT_CONFIG, …)` against `chunks.search_vector`,
 * a GENERATED column whose `to_tsvector('<config>', …)` the schema spells as a literal (a schema
 * cannot import a service). If the two disagree, stemming differs between the index and the
 * query and keyword search quietly stops matching inflected words. This pins the schema to the
 * constant; the checkout's newest migration that (re)defines the column is pinned by
 * `apps/web/tests/kit-only/config/search-text-migration.test.ts`.
 */
import { readKitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import { SEARCH_TEXT_CONFIG } from '../../src/knowledge/internal/retrieval'

const configsIn = (source: string) =>
  [...source.matchAll(/to_tsvector\('([a-z_]+)'/g)].map(m => m[1])

describe('SEARCH_TEXT_CONFIG', () => {
  it('the schema generates search_vector with the same text-search configuration', () => {
    const schema = readKitFile('kit-ai/knowledge/tables/chunks')
    const configs = configsIn(schema)
    expect(configs.length).toBeGreaterThan(0)
    for (const config of configs) expect(config).toBe(SEARCH_TEXT_CONFIG)
  })
})
