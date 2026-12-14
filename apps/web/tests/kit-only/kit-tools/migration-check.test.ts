/**
 * `pnpm db:generate`'s static order check (`generatedColumnOrderIssues`) over the migrations this
 * checkout ships: every one applies, so none reads a column before adding it.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/migration-check.test.ts`,
 * which keeps the check over statements it writes): this one reads the checkout's migrations.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { generatedColumnOrderIssues } from '../../../../../packages/kit-tools/src/database/migration-check'

describe('generatedColumnOrderIssues', () => {
  it('passes every migration this checkout ships', () => {
    // Every migration this checkout ships applies, so none reads a column before adding it.
    const dir = path.resolve(import.meta.dirname, '../../../../../apps/web/migrations')
    for (const file of readdirSync(dir).filter(f => f.endsWith('.sql'))) {
      expect(generatedColumnOrderIssues(readFileSync(path.join(dir, file), 'utf8'))).toEqual([])
    }
  })
})
