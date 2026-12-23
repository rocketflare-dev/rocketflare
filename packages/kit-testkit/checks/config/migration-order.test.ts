/**
 * No migration of the app's adds a foreign key before the statement that makes its referenced key
 * unique. drizzle-kit writes every foreign key before every index, so a composite foreign key onto
 * a new table's unique index comes first, and Postgres refuses the file (42830) on the next
 * `db:migrate` or test run. `pnpm db:generate` and `kit:upgrade` move it below the index
 * (`orderForeignKeys`); this check fails on one written by hand or by another tool. The scanner:
 * `packages/kit-tools/src/database/internal/statement-order.mjs`, tested in kit-tools'
 * `tests/config/statement-order.test.ts`.
 *
 * A kit check (the always tier): a migration that does not apply is harm, it fails in every app,
 * with no exemption.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { foreignKeyOrderIssues } from '@rocketflare/kit-tools/database/internal/statement-order'
import { describe, expect, it } from 'vitest'
import { WEB_ROOT } from '../../src/fixtures/source-files'

const MIGRATIONS = path.join(WEB_ROOT, 'migrations')

describe('migration order', () => {
  it('adds no foreign key before the unique index it references', () => {
    const problems = readdirSync(MIGRATIONS)
      .filter(f => f.endsWith('.sql'))
      .flatMap(file =>
        foreignKeyOrderIssues(readFileSync(path.join(MIGRATIONS, file), 'utf8')).map(
          i =>
            `migrations/${file}: statement ${i.at} adds "${i.constraint}" onto "${i.references}" ` +
            `(${i.columns.join(', ')}), which statement ${i.uniqueAt} only makes unique`
        )
      )
    expect(
      problems,
      'Postgres refuses these files (42830). In a migration not yet applied anywhere, move each ' +
        'foreign key below the statement named (drizzle-kit wrote it first), then run ' +
        '`pnpm db:generate --check`.'
    ).toEqual([])
  })
})
