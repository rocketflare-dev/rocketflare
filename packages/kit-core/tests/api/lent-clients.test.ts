/**
 * Lending (`src/db/internal/lent-clients.ts`): in a test run, invocations behind the pooler share one client. Off, as in
 * a Worker, each has its own.
 */

import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase, rows } from '../../src/db/client'
import { lendClientsForTests } from '../../src/db/internal/lent-clients'

const url = process.env.DATABASE_URL as string

/** The server process that answered one invocation, which is then closed. */
async function backendOfOneInvocation(): Promise<number> {
  const handle = openDatabase({ poolerUrl: url, DATABASE_DRIVER: 'postgres' }, {})
  try {
    const [row] = rows<{ pid: number }>(
      await handle.db.execute(sql`SELECT pg_backend_pid() AS pid`)
    )
    return (row as { pid: number }).pid
  } finally {
    await handle.close()
  }
}

afterEach(() => lendClientsForTests(true))

describe('lending clients', () => {
  it('answers a second invocation on the first one’s connection', async () => {
    lendClientsForTests(true)
    const first = await backendOfOneInvocation()
    expect(await backendOfOneInvocation()).toBe(first)
  })

  it('opens a connection for each invocation when off', async () => {
    lendClientsForTests(false)
    const first = await backendOfOneInvocation()
    expect(await backendOfOneInvocation()).not.toBe(first)
  })
})
