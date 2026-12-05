/**
 * The driver seam's conformance suite (`@testkit/conformance/database`, tests/driver/CLAUDE.md),
 * run over this app's database under the driver the environment selects. `pnpm test` runs this
 * project under `postgres`, then again under `neon` through the local proxy, and once, under
 * `neon`, on a real Neon gate branch.
 */
import { describeDatabase } from '@testkit/conformance/database'
import { databaseImplementation } from './implementation'

describeDatabase(databaseImplementation(process.env))
