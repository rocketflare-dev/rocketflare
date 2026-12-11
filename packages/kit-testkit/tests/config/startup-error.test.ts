/**
 * A test-database startup failure is printed as itself, not as Vite's source-map crash
 * (`TypeError: code.charCodeAt is not a function`), which hid a missing `.env.test` and a failing
 * migration behind "No test files found". `plainStartupError` is what `packages/kit-testkit/src/setup/setup.ts` runs on one.
 */

import { describe, expect, it } from 'vitest'
import { plainStartupError, TEST_DB_DIVERGED } from '../../src/startup-error'

function caught(error: unknown) {
  const written: string[] = []
  try {
    plainStartupError(error, text => written.push(text))
  } catch (thrown) {
    return { thrown: thrown as Error, written: written.join('') }
  }
  throw new Error('plainStartupError returned')
}

describe('plainStartupError', () => {
  it('prints the original message and rethrows with a plain-text stack nothing maps', () => {
    const { thrown, written } = caught(new Error('SAFETY CHECK FAILED: DATABASE_URL is not set'))
    expect(written).toContain('Error: SAFETY CHECK FAILED: DATABASE_URL is not set')
    expect(written).toContain('.env.test')
    expect(thrown.stack).toBe(thrown.message)
    expect(thrown.stack).not.toMatch(/\n\s+at /)
  })

  it("carries a Postgres error's code and detail, and the cause chain", () => {
    const pg = Object.assign(
      new Error('there is no unique constraint matching given keys for referenced table "x"'),
      { name: 'PostgresError', code: '42830', detail: 'migration 0038' }
    )
    const { written } = caught(new Error('migration failed', { cause: pg }))
    expect(written).toContain('Error: migration failed')
    expect(written).toContain('caused by: PostgresError: there is no unique constraint')
    expect(written).toContain('code: 42830')
    expect(written).toContain('detail: migration 0038')
  })

  it('reads a thrown non-Error too', () => {
    expect(caught('boom').written).toContain('Error: boom')
  })

  it('says the history differs, not "check the database is up", when a migration finds its object already there', () => {
    const pg = Object.assign(new Error('type "email_outbox_status" already exists'), {
      name: 'PostgresError',
      code: '42710',
    })
    const { written } = caught(new Error('Failed query: CREATE TYPE …', { cause: pg }))
    expect(written).toMatch(/migration history differs from this checkout's journal/)
    expect(written).toMatch(/DROP DATABASE/)
    expect(written).not.toMatch(/check the database is up/)
  })

  it('does not send someone to start a database that is up when setup refused one it will not drop', () => {
    const refused = Object.assign(
      new Error('the test database x_test_1 has a migration history …'),
      {
        code: TEST_DB_DIVERGED,
      }
    )
    const { written } = caught(refused)
    expect(written).toMatch(/the database is up, its migrations are not this checkout's/)
    expect(written).not.toMatch(/check the database is up/)
  })
})
