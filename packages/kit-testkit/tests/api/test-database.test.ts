/**
 * The package projects run on this checkout's own fixture-app database, `<test db>_kit`
 * (`packages/kit-tools/src/gate/test-db.mjs`): `pkg-vitest.config.ts` pointed `DATABASE_URL` at it and
 * `packages/kit-testkit/src/setup/setup.ts` created it, labelled with the checkout's path for
 * `pnpm test:db:prune`, as the app's own test database is. A remote target (a Neon gate branch), or a `DATABASE_URL` naming another
 * database than `.env.test`'s, is the database as given, and this file says so instead.
 */
import { readFileSync } from 'node:fs'
import { rows } from '@rocketflare/kit-core/db/client'
import {
  checkoutComment,
  checkoutDatabaseName,
  checkoutPath,
  ENV_TEST_FILE,
  envTestDatabaseName,
  KIT_APP_DATABASE_SUFFIX,
} from '@rocketflare/kit-tools/gate/test-db'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { setupTestDatabase } from '../../src/fixtures/db'

const db = setupTestDatabase()
const remote = process.env.TEST_DATABASE_EPHEMERAL === '1'
/** Set by `applyCheckoutDatabase` when `DATABASE_URL` named another database: used as given. */
const given = process.env.TEST_DATABASE_GIVEN

describe('the test database', () => {
  it.skipIf(remote || given)(
    "is this checkout's own fixture-app database, labelled with its path",
    async () => {
      const base = envTestDatabaseName(readFileSync(ENV_TEST_FILE, 'utf8')) as string
      const [row] = rows<{ name: string; comment: string | null }>(
        await db.execute(sql`
        SELECT current_database() AS name,
               shobj_description(d.oid, 'pg_database') AS comment
        FROM pg_database d WHERE d.datname = current_database()`)
      )
      expect(row?.name).toBe(checkoutDatabaseName(base, checkoutPath(), KIT_APP_DATABASE_SUFFIX))
      expect(row?.comment).toBe(checkoutComment(checkoutPath()))
    }
  )

  // DATABASE_URL named a database other than `.env.test`'s (a shared Postgres, picked by hand),
  // so no per-checkout database was chosen and there is no label to check: it is used as given.
  it.runIf(!remote && given)(
    `is the database DATABASE_URL named (${given}), used as given: no checkout label to check`,
    async () => {
      const [row] = rows<{ name: string }>(await db.execute(sql`SELECT current_database() AS name`))
      expect(row?.name).toBe(given)
    }
  )
})
