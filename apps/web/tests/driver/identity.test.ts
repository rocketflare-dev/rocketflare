/**
 * The plugin identity seam's multi-step writes under the driver the environment selects
 * (`@testkit/conformance/database`, tests/driver/CLAUDE.md): the same rows under every driver.
 */
import { describeIdentitySeam } from '@testkit/conformance/database'
import { databaseImplementation } from './implementation'

describeIdentitySeam(databaseImplementation(process.env))
