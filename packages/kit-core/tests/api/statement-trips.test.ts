/**
 * What one statement costs on the wire under the `postgres` driver, read off it through a proxy. In a
 * transaction (every scoped statement is in one) it is sent whole. Outside one it is asked about
 * first, on purpose: sent whole, Hyperdrive's read cache would answer it (`db/client.ts`,
 * `untypedAsUnknown`).
 */
import net from 'node:net'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { type SQL, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type DatabaseHandle, openDatabase, rows, tenantDatabase } from '../../src/db/client'
import * as schema from '../../src/schema'

const TENANT = '00000000-0000-4000-8000-000000000001'
let server: net.Server
let through: string
/** Each message the client sent, by its type byte, in order. */
let sent = ''

beforeAll(async () => {
  const target = new URL(testDatabaseUrl())
  const real = { port: Number(target.port || 5432), host: target.hostname }
  server = net.createServer(client => {
    const upstream = net.connect(real)
    let rest = Buffer.alloc(0)
    // The startup message alone has no type byte.
    let started = false
    client.on('data', (chunk: Buffer) => {
      upstream.write(chunk)
      rest = Buffer.concat([rest, chunk])
      for (;;) {
        const head = started ? 1 : 0
        if (rest.length < head + 4) return
        const size = head + rest.readUInt32BE(head)
        if (rest.length < size) return
        if (started) sent += String.fromCharCode(rest[0] as number)
        started = true
        rest = rest.subarray(size)
      }
    })
    upstream.on('data', (chunk: Buffer) => client.write(chunk))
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

type Db = DatabaseHandle['db']
/** `H` (Flush) is the driver stopping to wait for the parameters' types. */
async function flushes(work: (db: Db) => Promise<unknown>): Promise<number> {
  const handle = openDatabase(
    { DATABASE_DRIVER: 'postgres', TENANT_SCOPE_MODE: 'enforce', poolerUrl: through },
    schema
  )
  try {
    await handle.db.execute(sql`select 1`)
    sent = ''
    await work(handle.db as Db)
    return sent.split('H').length - 1
  } finally {
    await handle.close()
  }
}
const read = (db: Pick<Db, 'execute'>, value: unknown = 'x') =>
  db.execute(sql`select ${value}::text as v`)

describe('a statement with a parameter', () => {
  it('scoped to an organisation, is sent whole', async () => {
    expect(await flushes(db => read(tenantDatabase(db, TENANT)))).toBe(0)
  })

  it('in a transaction, savepoints included, is sent whole on either handle', async () => {
    const work = (db: Db) =>
      db.transaction(async tx => {
        await read(tx)
        await tx.transaction(inner => read(inner))
      })
    expect(await flushes(work)).toBe(0)
    expect(await flushes(db => work(tenantDatabase(db, TENANT)))).toBe(0)
  })

  it('outside a transaction keeps the form Hyperdrive never caches', async () => {
    expect(await flushes(db => read(db))).toBe(1)
  })
})

describe('the values Postgres reads', () => {
  const cases: [string, SQL][] = [
    ['uuid', sql`select ${TENANT} = '00000000-0000-4000-8000-000000000001'::uuid as v`],
    ['integer', sql`select 41 + ${1} as v`],
    ['bigint', sql`select ${9007199254740993n}::bigint as v`],
    ['numeric', sql`select ${'1.10'}::numeric(5,2) as v`],
    ['boolean', sql`select true = ${false} as v`],
    ['boolean as text', sql`select ${true}::text as v`],
    ['jsonb', sql`select ${'{"a":[1]}'}::jsonb @> ${'{"a":[1]}'}::jsonb as v`],
    ['a json key', sql`select '{"a":"b"}'::jsonb ->> ${'a'} as v`],
    [
      'timestamptz',
      sql`select '2026-01-02T00:00:00Z'::timestamptz > ${'2026-01-01T00:00:00Z'} as v`,
    ],
    ['interval', sql`select ('2026-01-01'::date + ${'1 day'}::interval)::text as v`],
    ['null', sql`select coalesce(${null}, 'n') as v`],
    ['an array literal', sql`select 'b' = any(${'{a,b}'}) as v`],
    ['vector', sql`select ${'[1,2]'}::vector <-> '[1,2]'::vector as v`],
    [
      'limit',
      sql`select count(*)::int as v from (select 1 from generate_series(1, 9) limit ${3}) s`,
    ],
    ['not a uuid', sql`select ${'nope'} = '00000000-0000-4000-8000-000000000001'::uuid as v`],
    ['not an integer', sql`select 1 + ${1.5} as v`],
  ]
  it.each(cases)(
    '%s: the same answer, or the same error, in a transaction as outside one',
    async (_, q) => {
      const handle = openDatabase({ DATABASE_DRIVER: 'postgres', DATABASE_URL: through }, schema)
      const answer = async (db: Pick<Db, 'execute'>) => {
        try {
          return rows(await db.execute(q))
        } catch (err) {
          return String((err as Error).cause ?? err)
        }
      }
      try {
        const outside = await answer(handle.db as Db)
        const inside = await answer({
          execute: query => handle.db.transaction(tx => tx.execute(query)),
        } as Pick<Db, 'execute'>)
        expect(inside).toEqual(outside)
      } finally {
        await handle.close()
      }
    }
  )
})
