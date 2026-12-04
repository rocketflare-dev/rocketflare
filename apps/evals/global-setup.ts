/**
 * Once per `pnpm eval`: bring this checkout's TEST database (:5433, `apps/web/.env.test`, named per
 * checkout by `packages/kit-tools/src/gate/test-db.mjs`; created if new) to the current schema —
 * roles → migrations → grants, the web suite's own sequence — without truncating it, so an eval run
 * and a test run can share the database. `safetyCheck()` inside `testDatabaseUrl()` refuses anything
 * but localhost under `NODE_ENV=test`.
 */
import path from 'node:path'
import {
  closeTestDatabases,
  ensureTestDatabase,
  testDatabaseUrl,
} from '@rocketflare/kit-testkit/fixtures/db'
import { applyDbRoles } from '@rocketflare/kit-tools/database/db-roles'
import { runMigrations } from '@rocketflare/kit-tools/database/migrate'

export default async function setup() {
  await ensureTestDatabase()
  await applyDbRoles({ phase: 'role', quiet: true })
  await runMigrations(testDatabaseUrl(), {
    quiet: true,
    maxAttempts: 15,
    // The migrator resolves a relative folder against the cwd, which here is apps/evals.
    migrationsFolder: path.resolve(__dirname, '../web/migrations'),
  })
  await applyDbRoles({ phase: 'grants', quiet: true })
  return async () => {
    await closeTestDatabases()
  }
}
