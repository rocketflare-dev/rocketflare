/**
 * The database the driver checks hand the suites (`src/conformance/database-host.ts`) is the driver
 * the environment selects, whichever it is: so a run on a Neon branch really is under `neon`.
 */
import { describe, expect, it } from 'vitest'
import { databaseImplementation } from '../../src/conformance/database-host'

describe('the driver checks’ database', () => {
  it('runs over the driver the environment selects, whichever it is', () => {
    expect(databaseImplementation({ DATABASE_DRIVER: 'postgres' }).driver).toBe('postgres')
    expect(databaseImplementation({ DATABASE_DRIVER: 'neon' }).driver).toBe('neon')
    expect(databaseImplementation({}).driver).toBe('postgres')
    expect(databaseImplementation(process.env).driver).toBe(
      process.env.DATABASE_DRIVER || 'postgres'
    )
  })
})
