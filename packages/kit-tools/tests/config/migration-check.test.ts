/**
 * `pnpm db:generate`'s scratch check, the pure half (`packages/kit-tools/src/database/migration-check.ts`): which files
 * a run added, that it only ever runs on a local Postgres, the scratch database's name, and the
 * plain-words report of the migration Postgres refused — drizzle-kit once wrote a composite
 * FOREIGN KEY before the UNIQUE it needed, and the failure surfaced only when it was applied —
 * and the static order check for a generated column read before its input column is added; and,
 * before drizzle-kit runs at all, two schema objects with one SQL name; and, after it, a run that
 * wrote nothing because it had a question and no terminal to ask it on. The order check over the
 * migrations this checkout ships is kit-only: `apps/web/tests/kit-only/kit-tools/migration-check.test.ts`.
 */
import { pgSchema, pgTable, text } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import {
  describeMigrationFailure,
  droppedIndexIssues,
  duplicateTableNames,
  generatedColumnOrderIssues,
  newMigrationFiles,
  scratchCheckRefusal,
  scratchCreateFailure,
  scratchDatabaseName,
  unansweredGenerate,
  withDatabase,
} from '../../src/database/migration-check'

describe('migration-check', () => {
  it('newMigrationFiles lists only the NNNN_*.sql files a run added', () => {
    expect(
      newMigrationFiles(['0000_a.sql'], ['0000_a.sql', '0002_c.sql', '0001_b.sql', 'notes.sql'])
    ).toEqual(['0001_b.sql', '0002_c.sql'])
    expect(newMigrationFiles(['0000_a.sql'], ['0000_a.sql'])).toEqual([])
  })

  it('runs on a local Postgres only', () => {
    expect(scratchCheckRefusal('postgresql://u:p@localhost:5432/app_dev')).toBeNull()
    expect(scratchCheckRefusal('postgresql://u:p@127.0.0.1:5437/app_dev')).toBeNull()
    expect(scratchCheckRefusal(undefined)).toMatch(/not set/)
    expect(scratchCheckRefusal('postgresql://u:p@ep-x-pooler.eu.aws.neon.tech/db')).toMatch(
      /not a local Postgres/
    )
  })

  it('says why no scratch database was made, and how to start a dev database that is down', () => {
    // What Node throws for `localhost` with nothing listening: no message of its own.
    const refused = Object.assign(
      new AggregateError([new Error('connect ECONNREFUSED ::1:5432')], ''),
      { code: 'ECONNREFUSED' }
    )
    expect(scratchCreateFailure(refused)).toMatch(
      /does not answer \(connect ECONNREFUSED ::1:5432\).*`pnpm dev:db:up`/
    )
    expect(scratchCreateFailure(Object.assign(new Error(''), { code: 'ECONNREFUSED' }))).toMatch(
      /\(ECONNREFUSED\)/
    )
    const denied = Object.assign(new Error('permission denied to create database'), {
      code: '42501',
    })
    expect(scratchCreateFailure(denied)).toBe(
      'could not create a scratch database (permission denied to create database)'
    )
  })

  it('names a scratch database beside the dev one, within 63 bytes, and swaps it into the URL', () => {
    const name = scratchDatabaseName('postgresql://u:p@localhost/app_dev', 'AB12cd')
    expect(name).toBe('app_dev_gencheck_ab12cd')
    expect(scratchDatabaseName(`postgresql://u:p@localhost/${'x'.repeat(80)}`, 'ab').length).toBe(
      63
    )
    expect(withDatabase('postgresql://u:p@localhost:5432/app_dev?sslmode=disable', name)).toBe(
      `postgresql://u:p@localhost:5432/${name}?sslmode=disable`
    )
  })

  it("reports Postgres's own words, the statement and the new file, and what to do", () => {
    const pg = Object.assign(
      new Error('there is no unique constraint matching given keys for referenced table "a"'),
      { code: '42830' }
    )
    const wrapped = new Error(
      'Failed query: ALTER TABLE "b" ADD CONSTRAINT "b_fk" FOREIGN KEY ("tenant_id","a_id") REFERENCES "a"("tenant_id","id")\nparams: ',
      { cause: pg }
    )
    const text = describeMigrationFailure(wrapped, ['0038_bills.sql']).join('\n')
    expect(text).toContain('there is no unique constraint matching given keys')
    expect(text).toContain('(42830)')
    expect(text).toContain('ALTER TABLE "b" ADD CONSTRAINT "b_fk"')
    expect(text).not.toContain('params:')
    expect(text).toContain('migrations/0038_bills.sql')
    expect(text).toContain('pnpm db:generate --check')
  })

  it('says what a 42703 usually is: a column used before the statement that adds it', () => {
    const pg = Object.assign(new Error('column "context" does not exist'), { code: '42703' })
    const text = describeMigrationFailure(pg, ['0040_x.sql']).join('\n')
    expect(text).toMatch(/ADD COLUMN/)
    expect(text).toMatch(/before/)
  })
})

describe('generatedColumnOrderIssues', () => {
  // drizzle-kit's shape when one generate run carries a generated column's new input and other
  // changes: the regeneration lands before the ADD COLUMN it reads.
  const misordered = [
    'ALTER TABLE "chunks" DROP COLUMN "search_vector";',
    `ALTER TABLE "chunks" ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(context, '') || ' ' || content)) STORED;`,
    'ALTER TABLE "chunks" ADD COLUMN "context" text;',
    'ALTER TABLE "chunks" ADD COLUMN "context_model" text;',
  ].join('\n--> statement-breakpoint\n')

  it('names a generated column whose expression reads a column added later', () => {
    expect(generatedColumnOrderIssues(misordered)).toEqual([
      { table: 'chunks', generated: 'search_vector', column: 'context', usedAt: 2, addedAt: 3 },
    ])
  })

  it('passes the same statements in the right order, and an unrelated table', () => {
    const ordered = [
      'ALTER TABLE "chunks" ADD COLUMN "context" text;',
      'ALTER TABLE "chunks" ADD COLUMN "context_model" text;',
      'ALTER TABLE "chunks" DROP COLUMN "search_vector";',
      `ALTER TABLE "chunks" ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(context, '') || ' ' || content)) STORED;`,
      // `context` on another table is another column.
      'ALTER TABLE "notes" ADD COLUMN "context" text;',
    ].join('\n--> statement-breakpoint\n')
    expect(generatedColumnOrderIssues(ordered)).toEqual([])
    // A word inside a string literal is not a column reference.
    expect(
      generatedColumnOrderIssues(
        [
          `ALTER TABLE "t" ADD COLUMN "g" text GENERATED ALWAYS AS ('context' || "a") STORED;`,
          'ALTER TABLE "t" ADD COLUMN "context" text;',
        ].join('\n--> statement-breakpoint\n')
      )
    ).toEqual([])
  })
})

describe('droppedIndexIssues', () => {
  const BP = '--> statement-breakpoint\n'
  // As drizzle-kit writes a changed generated column: DROP, then ADD, with no CREATE INDEX.
  const rebuild =
    `ALTER TABLE "chunks" ADD COLUMN "context" text;${BP}` +
    `ALTER TABLE "chunks" drop column "search_vector";${BP}` +
    `ALTER TABLE "chunks" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce(context, ''))) STORED;`
  const snapshot = {
    tables: {
      'public.chunks': {
        name: 'chunks',
        indexes: {
          chunks_search_vector_idx: {
            name: 'chunks_search_vector_idx',
            columns: [
              { expression: 'search_vector', isExpression: false, asc: true, nulls: 'last' },
            ],
            isUnique: false,
            method: 'gin',
          },
          chunks_tenant_created_idx: {
            name: 'chunks_tenant_created_idx',
            columns: [
              { expression: 'tenant_id', isExpression: false, asc: true, nulls: 'last' },
              { expression: 'created_at', isExpression: false, asc: false, nulls: 'last' },
            ],
            method: 'btree',
          },
        },
      },
    },
  }

  it('names the index a DROP COLUMN loses, with the statement that puts it back', () => {
    expect(droppedIndexIssues(rebuild, snapshot)).toEqual([
      {
        table: 'chunks',
        column: 'search_vector',
        index: 'chunks_search_vector_idx',
        droppedAt: 2,
        recreate:
          'CREATE INDEX "chunks_search_vector_idx" ON "chunks" USING gin ("search_vector");',
      },
    ])
  })

  it('is satisfied by a CREATE INDEX in the same file or in a later migration', () => {
    const fixed = `${rebuild}${BP}CREATE INDEX "chunks_search_vector_idx" ON "chunks" USING gin ("search_vector");`
    expect(droppedIndexIssues(fixed, snapshot)).toEqual([])
    expect(
      droppedIndexIssues(
        rebuild,
        snapshot,
        'CREATE INDEX IF NOT EXISTS "chunks_search_vector_idx" ON "chunks" USING gin ("search_vector");'
      )
    ).toEqual([])
  })

  it('ignores indexes on other columns and other tables', () => {
    expect(droppedIndexIssues(`ALTER TABLE "chunks" DROP COLUMN "context";`, snapshot)).toEqual([])
    expect(
      droppedIndexIssues(`ALTER TABLE "documents" DROP COLUMN "search_vector";`, snapshot)
    ).toEqual([])
  })

  it('finds an expression index that reads the column, and writes DESC as drizzle-kit does', () => {
    const exprSnapshot = {
      tables: {
        'public.chunks': {
          indexes: {
            chunks_lower_idx: {
              name: 'chunks_lower_idx',
              columns: [{ expression: 'lower("heading")', isExpression: true }],
            },
          },
        },
      },
    }
    expect(
      droppedIndexIssues(`ALTER TABLE "chunks" DROP COLUMN "heading";`, exprSnapshot)[0]?.recreate
    ).toBe('CREATE INDEX "chunks_lower_idx" ON "chunks" USING btree (lower("heading"));')
    expect(
      droppedIndexIssues(`ALTER TABLE "chunks" DROP COLUMN "created_at";`, snapshot)[0]?.recreate
    ).toBe(
      'CREATE INDEX "chunks_tenant_created_idx" ON "chunks" USING btree ("tenant_id","created_at" DESC NULLS LAST);'
    )
  })

  it('duplicateTableNames finds two objects with one SQL name, and only those', () => {
    const notes = pgTable('example_notes', { id: text('id') })
    const groups = pgTable('example_notes', { id: text('id'), page: text('page') })
    const other = pgSchema('audit').table('example_notes', { id: text('id') })
    expect(
      duplicateTableNames({
        exampleNotes: notes,
        // One object re-exported under a second name is one table.
        notesAlias: notes,
        analyticsPageGroups: groups,
        auditNotes: other,
        users: pgTable('users', { id: text('id') }),
        notATable: { name: 'example_notes' },
      })
    ).toEqual([
      {
        table: 'public.example_notes',
        exports: ['analyticsPageGroups', 'exampleNotes', 'notesAlias'],
      },
    ])
  })
})

describe('unansweredGenerate', () => {
  const NO_TTY =
    'Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).'

  it('names a run that wrote nothing because drizzle-kit could not ask its question', () => {
    const why = unansweredGenerate({ added: [], output: `Reading config file\n${NO_TTY}\n` })
    expect(why).toMatch(/wrote no migration/)
    expect(why).toMatch(/terminal/)
    expect(why).toMatch(/pnpm db:generate/)
  })

  it('names a run that wrote nothing and did not say the schema is unchanged', () => {
    expect(unansweredGenerate({ added: [], output: 'Reading config file\n' })).toMatch(
      /wrote no migration/
    )
  })

  it('passes a run that found nothing to migrate', () => {
    expect(
      unansweredGenerate({
        added: [],
        output: 'No schema changes, nothing to migrate \u{1F634}\n',
      })
    ).toBeNull()
  })

  it('passes a run that wrote a migration', () => {
    expect(unansweredGenerate({ added: ['0042_x.sql'], output: '' })).toBeNull()
  })
})
