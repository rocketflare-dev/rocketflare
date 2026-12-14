/**
 * The plugin identity seam's multi-step writes under the driver the environment selects
 * (`../../src/conformance/database.ts`, a kit check, `./driver.test.ts`): the same rows under
 * every driver.
 */
import { describeIdentitySeam } from '../../src/conformance/database'
import { loadDatabaseImplementation } from '../../src/conformance/database-host'

describeIdentitySeam(await loadDatabaseImplementation(process.env))
