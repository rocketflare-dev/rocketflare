/**
 * `cloudflareDatabase`'s `instrument` reaches the driver's own client, with the URL the
 * invocation resolved (Hyperdrive's under `postgres`), as `openDatabase(…, { instrument })` hands
 * it: an app wiring a tracing vendor keeps the Cloudflare opener. No database: both clients
 * connect lazily, and none is asked a query.
 */

import { describe, expect, it, vi } from 'vitest'
import { cloudflareDatabase } from '../../src/database'

const HYPERDRIVE = { connectionString: 'postgres://h:fake@127.0.0.1:1/h' } as Hyperdrive
const URL = 'postgres://d:fake@127.0.0.1:1/d'

describe('cloudflareDatabase: instrument', () => {
  it("hands the postgres.js client to the app's hook, with Hyperdrive's URL", async () => {
    const postgres = vi.fn()
    const neonHttp = vi.fn()
    const handle = cloudflareDatabase(
      { HYPERDRIVE },
      { DATABASE_DRIVER: 'postgres', DATABASE_URL: URL },
      {},
      { instrument: { postgres, neonHttp } }
    )
    expect(postgres).toHaveBeenCalledTimes(1)
    expect(postgres.mock.calls[0]?.[1]).toBe(HYPERDRIVE.connectionString)
    expect(neonHttp).not.toHaveBeenCalled()
    await handle.close()
  })

  it('hands the neon-http query function to the hook under neon', async () => {
    const postgres = vi.fn()
    const neonHttp = vi.fn()
    const handle = cloudflareDatabase(
      { HYPERDRIVE },
      { DATABASE_DRIVER: 'neon', DATABASE_URL: URL },
      {},
      { instrument: { postgres, neonHttp } }
    )
    expect(neonHttp).toHaveBeenCalledTimes(1)
    expect(neonHttp.mock.calls[0]?.[1]).toBe(URL)
    expect(postgres).not.toHaveBeenCalled()
    await handle.close()
  })

  it('wraps nothing without it', async () => {
    const handle = cloudflareDatabase(
      { HYPERDRIVE },
      { DATABASE_DRIVER: 'postgres', DATABASE_URL: URL },
      {}
    )
    expect(handle.db).toBeDefined()
    await handle.close()
  })
})
