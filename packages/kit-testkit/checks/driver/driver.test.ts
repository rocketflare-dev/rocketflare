/**
 * The driver seam's conformance suite (`../../src/conformance/database.ts`), a kit check: run in
 * the kit and in every app over its database, under the driver the environment selects:
 * `postgres` in `pnpm test`, `neon` on a Neon branch (`TEST_DATABASE_BRANCH`).
 */
import { describeDatabase } from '../../src/conformance/database'
import { loadDatabaseImplementation } from '../../src/conformance/database-host'

describeDatabase(await loadDatabaseImplementation(process.env))
