/**
 * A database that cannot be reached is a 503 `database_unavailable` under the driver the
 * environment selects, not a 500 (`../../src/conformance/database.ts`, a kit check,
 * `./driver.test.ts`).
 */
import { describeUnreachableDatabase } from '../../src/conformance/database'
import { loadDatabaseImplementation } from '../../src/conformance/database-host'

describeUnreachableDatabase(await loadDatabaseImplementation(process.env))
