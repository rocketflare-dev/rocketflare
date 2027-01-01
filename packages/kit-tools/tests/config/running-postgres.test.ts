/** Which Postgres `pnpm test` runs on: one that already answers, or the compose file's. */
import { createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { runningPostgres, type ServerFacts } from '../../src/gate/running-postgres.mjs'

const URL_ = 'postgresql://test:hunter2@localhost:5433/app_test'
const GOOD: ServerFacts = {
  version: 17,
  connections: 300,
  extensions: ['plpgsql', 'vector', 'pg_trgm'],
  creates: true,
}
const answers = (facts: Partial<ServerFacts>) =>
  runningPostgres(URL_, { facts: async () => ({ ...GOOD, ...facts }) })
const failing = (code: string) => async () => {
  throw Object.assign(new Error('no'), { code })
}

describe('the Postgres a test run finds', () => {
  it('is used when it has what the suite needs', async () => {
    expect(await answers({})).toEqual({ server: 'Postgres 17 at localhost:5433', note: null })
    expect(await answers({ version: 18, connections: 100 })).toMatchObject({
      server: 'Postgres 18 at localhost:5433',
      note: expect.stringContaining('max_connections is 100'),
    })
  })

  it.each([
    [{ version: 16 }, 'Postgres 16'],
    [{ extensions: ['pg_trgm'] }, 'the vector extension'],
    [{ extensions: ['vector'] }, 'the pg_trgm extension'],
    [{ creates: false }, 'create databases and roles'],
  ])('is refused by name when it lacks something: %o', async (lacks, named) => {
    expect(await answers(lacks)).toEqual({ problem: expect.stringContaining(named) })
  })

  it('is refused at once, without its password, when it does not know the user', async () => {
    const found = await runningPostgres(URL_, { facts: failing('28P01') })
    expect(found).toEqual({ problem: expect.stringContaining('refuses test') })
    expect(JSON.stringify(found)).not.toContain('hunter2')
  })

  it('is waited for while it starts', async () => {
    let asked = 0
    const facts = async () => {
      if (++asked < 3) return failing('57P03')()
      return GOOD
    }
    expect(await runningPostgres(URL_, { facts, retryMs: 1 })).toHaveProperty('server')
  })

  it('is absent on a port nothing listens on, and a problem on one that is no Postgres', async () => {
    const other = createServer(socket => socket.destroy())
    await new Promise<void>(ready => other.listen(0, '127.0.0.1', ready))
    const { port } = other.address() as { port: number }
    const url = `postgresql://test:test@127.0.0.1:${port}/app_test`
    expect(await runningPostgres(url, { patienceMs: 0 })).toEqual({
      problem: expect.stringContaining('no Postgres answers there'),
    })
    await new Promise(closed => other.close(closed))
    expect(await runningPostgres(url, { patienceMs: 0 })).toEqual({ absent: true })
  })
})
