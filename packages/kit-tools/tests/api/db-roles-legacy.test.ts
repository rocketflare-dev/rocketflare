// @vitest-isolate
// Wraps the script SQL module to record every statement, and points the neon driver's GLOBAL
// `neonConfig` at a local relay: both need their own module registry.
/**
 * The role phase's legacy rename (`applyDbRoles({ legacyRole })`), for an app replanted from 0.x
 * whose database has the app's old role, `<snake>_app`, where 1.0 names `rocketflare_app`.
 *
 * Every case runs on a scratch database on the test server, with THROWAWAY role names (a role is
 * server-wide; the role every other checkout uses is never touched), as a non-superuser owner with
 * CREATEROLE, the shape of Neon's owner and of the 0.x role phase's own owner. Under both drivers:
 * postgres.js, and neon through `ws-pg-relay`. The first block proves on real Postgres what the
 * design assumed about `ALTER ROLE … RENAME`; the rest are the role phase's cases.
 */

import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { isEphemeralTestRun } from '@rocketflare/kit-testkit/internal/db-safety'
import { type PgRelay, relay } from '@rocketflare/kit-testkit/internal/ws-pg-relay'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyDbRoles } from '../../src/database/db-roles'
import GOLDEN from './fixtures/db-roles-statements.json'

const recorded: string[] = []
let recording = false

vi.mock('../../src/database/internal/sql', async importOriginal => {
  const real = await importOriginal<typeof import('../../src/database/internal/sql')>()
  type Query = import('../../src/database/internal/sql').Query
  const wrap =
    (query: Query): Query =>
    (text, params) => {
      if (recording) recorded.push(text)
      return query(text, params)
    }
  return {
    ...real,
    openScriptSql: (...args: Parameters<typeof real.openScriptSql>) => {
      const sql = real.openScriptSql(...args)
      return {
        ...sql,
        query: wrap(sql.query),
        transaction: (fn: (query: Query) => Promise<void>) =>
          sql.transaction(query => fn(wrap(query))),
      }
    },
  }
})

/** Skipped on a Neon gate branch: roles and databases need a superuser, as db-roles.test. */
const EPHEMERAL = isEphemeralTestRun(process.env)
const SKIPPED = EPHEMERAL ? ' [skipped: ephemeral gate — no TCP, no superuser]' : ''

const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 10)
const ownerRole = `rf_lg_owner_${suffix}`
const ownerPassword = 'legacy_owner_test'
const scratch = `rf_lg_db_${suffix}`

const admin = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} })

function urlFor(database: string, user?: { name: string; password: string }): string {
  const url = new URL(testDatabaseUrl())
  url.pathname = `/${database}`
  if (user) {
    url.username = user.name
    url.password = user.password
  }
  return url.toString()
}

const owner = { name: ownerRole, password: ownerPassword }

/** Every statement text with the throwaway names put back to placeholders. */
function normalise(texts: string[], names: Record<string, string>): string[] {
  return texts.map(text => {
    let out = text
    for (const [name, placeholder] of Object.entries(names)) out = out.replaceAll(name, placeholder)
    return out
  })
}

describe.skipIf(EPHEMERAL)(`db-roles without a legacy role${SKIPPED}`, () => {
  beforeAll(async () => {
    await admin.unsafe(
      `CREATE ROLE ${ownerRole} LOGIN PASSWORD '${ownerPassword}' NOSUPERUSER CREATEROLE`
    )
    await admin.unsafe(`CREATE DATABASE ${scratch} TEMPLATE template0 OWNER ${ownerRole}`)
  })

  afterAll(async () => {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`)
    for (const role of await admin<{ rolname: string }[]>`
      SELECT rolname FROM pg_roles WHERE rolname LIKE ${`rf_lg_%${suffix}%`} AND rolname <> ${ownerRole}`)
      await admin.unsafe(`DROP ROLE IF EXISTS ${role.rolname}`)
    await admin.unsafe(`DROP ROLE IF EXISTS ${ownerRole}`)
    await admin.end({ timeout: 5 })
  })

  it('sends exactly the statements it sent before the legacy rename existed', async () => {
    const role = `rf_lg_plain_${suffix}_app`
    const names = { [role]: '<role>', [ownerRole]: '<owner>', [scratch]: '<db>' }
    const runs: Record<string, string[]> = {}
    for (const [label, options] of [
      ['role, no login', { phase: 'role' as const }],
      ['role, login', { phase: 'role' as const, login: true }],
      ['all, login again', { phase: 'all' as const, login: true }],
    ] as const) {
      recorded.length = 0
      recording = true
      await applyDbRoles({
        databaseUrl: urlFor(scratch, owner),
        appDatabaseUrl:
          'login' in options ? urlFor(scratch, { name: role, password: 'pw_app' }) : '',
        role,
        phase: options.phase,
        quiet: true,
        maxAttempts: 2,
        env: { DATABASE_DRIVER: 'postgres' },
      })
      recording = false
      runs[label] = normalise(recorded, names).filter(text => text !== 'SELECT 1')
    }
    expect(runs).toEqual(GOLDEN)
  })
})
