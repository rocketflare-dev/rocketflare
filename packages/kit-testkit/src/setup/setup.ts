/**
 * Global test setup — runs once per vitest project before the api suites:
 * this checkout's database (created if new) → roles (phase=role) → migrations → roles
 * (phase=grants) → clean → seed one owner/tenant/API key/session, exposed to tests as
 * `inject('seed')` (`TestSeed` in `../fixtures/auth.ts`).
 *
 * Three projects (`api`, `api-isolated`, `api-fixtures`) name this file, and vitest runs it ONCE PER
 * PROJECT, re-importing the module, so a module-level flag would not dedupe. The memo hangs
 * off `globalThis` — the only thing the module instances share — and holds the seed so a
 * later project `provide()`s the same rows instead of inserting duplicates.
 */
import { applyDbRoles } from '@rocketflare/kit-tools/database/db-roles'
import { seedTestFixtures, type TestSeed } from '../fixtures/auth'
import {
  cleanDatabase,
  closeTestDatabases,
  ensureTestDatabase,
  runTestMigrations,
  safetyCheck,
  setupTestDatabase,
} from '../fixtures/db'
import { loadTestApp } from '../fixtures/test-app'
import { plainStartupError } from '../startup-error'

const MEMO = Symbol.for('rocketflare.tests.globalSetup')
type MemoHost = typeof globalThis & { [MEMO]?: Promise<TestSeed> }

export default async function setup(context: {
  provide: <K extends 'seed'>(key: K, value: TestSeed) => void
}) {
  const host = globalThis as MemoHost
  host[MEMO] ??= prepareTestDatabase().catch(plainStartupError)
  const seed = await host[MEMO]
  context.provide('seed', seed)

  return async () => {
    await closeTestDatabases()
  }
}

async function prepareTestDatabase(): Promise<TestSeed> {
  // FIRST, before anything connects: applyDbRoles below opens DATABASE_URL itself and would run
  // its role DDL on whatever database that is before a later helper got to refuse it.
  safetyCheck()
  // This checkout's own database (packages/kit-tools/src/gate/test-db.mjs), created on its first run.
  await ensureTestDatabase()
  // The role RLS policies target must exist before a migration can reference it. With
  // APP_DATABASE_URL unset the role is created NOLOGIN, which is all a scoped statement needs.
  await applyDbRoles({ phase: 'role', quiet: true })
  await runTestMigrations()
  // Grants + REVOKE of the infrastructure tables, only now that the tables exist.
  await applyDbRoles({ phase: 'grants', quiet: true })
  // The handle is opened over the app's schema, which `tests/test-app.ts` (the global setup before
  // this one) hands in: load it now, as each file's setup does.
  await loadTestApp()
  const db = setupTestDatabase()
  await cleanDatabase(db)
  return seedTestFixtures(db)
}
