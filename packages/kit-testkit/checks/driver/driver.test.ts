/**
 * The driver seam's conformance suite (`../../src/conformance/database.ts`), a kit check: run in
 * the kit and in every app over its database, under the driver the environment selects. `pnpm test`
 * runs the `driver` project under the suite driver, then again under the other where the app runs
 * two (kit-tools' `driverSeam`; one driver: that pass is skipped with a warning).
 */
import { describeDatabase } from '../../src/conformance/database'
import { loadDatabaseImplementation } from '../../src/conformance/database-host'

describeDatabase(await loadDatabaseImplementation(process.env))
