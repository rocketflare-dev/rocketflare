/** The one query `pnpm provision database` asks a server (`src/provision/database-host.ts`), on a real one. */
import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { expect, it } from 'vitest'
import { openScriptSql } from '../../src/database/internal/sql'
import {
  DATABASE_FACTS_SQL,
  type DatabaseFacts,
  databaseProblems,
} from '../../src/provision/database-host'

it('the test database, which runs the kit, has nothing missing', async () => {
  const sql = openScriptSql(testDatabaseUrl())
  try {
    const [facts] = await sql.query<DatabaseFacts>(DATABASE_FACTS_SQL, [APP_ROLE])
    expect(facts).toMatchObject({ roles: true, create: true })
    expect(databaseProblems(facts as DatabaseFacts)).toEqual([])
  } finally {
    await sql.end()
  }
})
