/**
 * A database that cannot be reached is a 503 `database_unavailable` under the driver the
 * environment selects, not a 500 (`@testkit/conformance/database`, tests/driver/CLAUDE.md).
 */
import { describeUnreachableDatabase } from '@testkit/conformance/database'
import { databaseImplementation } from './implementation'

describeUnreachableDatabase(databaseImplementation(process.env))
