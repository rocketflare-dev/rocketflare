/**
 * Behind Hyperdrive (`poolerUrl`) the `postgres` client has one statement, or one transaction, on
 * the wire at a time: Hyperdrive never answers overlapping ones, and the request hangs. Read off
 * the wire, through a proxy that knows when the server was last idle.
 */
import net from 'node:net'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type DatabaseHandle, openDatabase, tenantDatabase } from '../../src/db/client'
import { lendClientsForTests } from '../../src/db/internal/lent-clients'
import * as schema from '../../src/schema'

const TENANT = '00000000-0000-4000-8000-000000000001'
let overlaps = 0
let server: net.Server
let through: string

/** Calls `on(type, body)` for each whole message in a stream of them. */
function messages(on: (type: string, body: Buffer) => void, skipFirst: boolean) {
  let rest = Buffer.alloc(0)
  let skip = skipFirst
  return (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk])
    for (;;) {
      const head = skip ? 0 : 1
      if (rest.length < head + 4) return
      const size = head + rest.readUInt32BE(head)
      if (rest.length < size) return
      if (!skip) on(String.fromCharCode(rest[0] as number), rest.subarray(5, size))
      // The startup message alone has no type.
      skip = false
      rest = rest.subarray(size)
    }
  }
}

beforeAll(async () => {
  // The client a Worker opens, not the one a test run lends.
  lendClientsForTests(false)
  const target = new URL(testDatabaseUrl())
  const real = { port: Number(target.port || 5432), host: target.hostname }
  server = net.createServer(client => {
    const upstream = net.connect(real)
    let ready = false
    let idle = true
    let inTransaction = false
    const sent = messages((type, body) => {
      const text = type === 'Q' ? body.toString().toLowerCase() : ''
      const opens = text.startsWith('begin')
      if (ready && !inTransaction && (type === 'Q' || type === 'P')) {
        if (!idle) overlaps++
        idle = false
      }
      if (opens) inTransaction = true
      if (text.startsWith('commit') || text.startsWith('rollback')) inTransaction = false
    }, true)
    const answered = messages((type, body) => {
      if (type === 'Z' && body.toString() === 'I') ready = idle = true
    }, false)
    client.on('data', (d: Buffer) => {
      sent(d)
      upstream.write(d)
    })
    upstream.on('data', (d: Buffer) => {
      answered(d)
      client.write(d)
    })
    for (const [a, b] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      a.on('error', () => b.destroy())
      a.on('close', () => b.destroy())
    }
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  target.hostname = '127.0.0.1'
  target.port = String((server.address() as net.AddressInfo).port)
  through = target.toString()
})
afterAll(() => server.close())

const read = (db: Pick<DatabaseHandle['db'], 'execute'>, i: number) =>
  db.execute(sql`select ${`v${i}`}::text as v`)

/** Reads started together, a transaction among them, on the owner's handle and a scoped one. */
async function work(env: Record<string, string>) {
  overlaps = 0
  const handle = openDatabase(
    { DATABASE_DRIVER: 'postgres', TENANT_SCOPE_MODE: 'enforce', ...env },
    schema
  )
  try {
    const scoped = tenantDatabase(handle.db, TENANT)
    for (const db of [handle.db, scoped]) {
      await Promise.all([1, 2, 3, 4, 5].map(i => read(db, i)))
      await Promise.all([
        read(db, 1),
        db.transaction(tx => Promise.all([read(tx, 2), read(tx, 3)])),
        read(db, 4),
      ])
    }
    await Promise.all([read(handle.db, 1), read(scoped, 2), read(handle.db, 3), read(scoped, 4)])
  } finally {
    await handle.close()
  }
  return overlaps
}

describe('the postgres client', () => {
  it('has one statement or transaction on the wire at a time behind a pooler', async () => {
    expect(await work({ poolerUrl: through })).toBe(0)
  })

  it('sends reads started together in one trip to Postgres itself (so the check above can fail)', async () => {
    expect(await work({ DATABASE_URL: through })).toBeGreaterThan(0)
  })
})
