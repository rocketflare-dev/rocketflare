// @vitest-isolate
// Points the neon driver's GLOBAL `neonConfig` at a local relay, so it needs its own module registry.
/**
 * `packages/kit-tools/src/database/db-roles.ts` run by several migrators AT ONCE against one Postgres server — what every
 * checkout's test setup does on the shared test server, and two apps or CI jobs on one server do on
 * deploy. A role is server-wide: its `pg_authid` row and its `pg_db_role_setting` row are shared
 * by every database, and two transactions writing them failed with "tuple concurrently updated"
 * (XX000) or, when a superuser owner and a non-superuser one wrote them in opposite orders, a
 * deadlock (40P01). Each race runs on two scratch databases — two checkouts — under both drivers at
 * once (postgres.js, and neon through `helpers/ws-pg-relay.ts`), and on a THROWAWAY role, never
 * the one the other checkouts on this server are using right now.
 */

import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { isEphemeralTestRun } from '@rocketflare/kit-testkit/internal/db-safety'
import { type PgRelay, relay } from '@rocketflare/kit-testkit/internal/ws-pg-relay'
import { applyDbRoles } from '@rocketflare/kit-tools/database/db-roles'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/** Skipped on a Neon gate branch: making roles and databases needs a superuser, as db-roles.test. */
const EPHEMERAL = isEphemeralTestRun(process.env)
const SKIPPED = EPHEMERAL ? ' [skipped: ephemeral gate — no superuser]' : ''

const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12)
const appRole = `rf_race_app_${suffix}`
const ownerRole = `rf_race_owner_${suffix}`
const databases = [`rf_race_a_${suffix}`, `rf_race_b_${suffix}`]
const RUNNERS = 8

const admin = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} })
let neonRelay: PgRelay | undefined

function urlFor(database: string, user?: { name: string; password: string }): string {
  const url = new URL(testDatabaseUrl())
  url.pathname = `/${database}`
  if (user) {
    url.username = user.name
    url.password = user.password
  }
  return url.toString()
}

/** Runner `i`: alternate databases and drivers, so every pairing races. */
function runner(i: number, owner?: { name: string; password: string }) {
  const database = databases[i % 2] as string
  const neon = Math.floor(i / 2) % 2 === 1
  return applyDbRoles({
    databaseUrl: urlFor(database, owner),
    appDatabaseUrl: urlFor(database, { name: appRole, password: 'race_app' }),
    role: appRole,
    phase: 'role',
    quiet: true,
    maxAttempts: 2,
    env: neon
      ? { DATABASE_DRIVER: 'neon', NEON_LOCAL_PROXY: neonRelay?.url }
      : { DATABASE_DRIVER: 'postgres' },
  })
}

async function roleState() {
  const [row] = await admin<{ settings: string[] | null; login: boolean; replication: boolean }[]>`
    SELECT (SELECT s.setconfig FROM pg_db_role_setting s
            WHERE s.setrole = r.oid AND s.setdatabase = 0) AS settings,
           r.rolcanlogin AS login, r.rolreplication AS replication
    FROM pg_roles r WHERE r.rolname = ${appRole}`
  return row
}

const EXPECTED_SETTINGS = [
  'statement_timeout=30s',
  'idle_in_transaction_session_timeout=15s',
  'lock_timeout=5s',
]

describe.skipIf(EPHEMERAL)(`db-roles run concurrently on one server${SKIPPED}`, () => {
  beforeAll(async () => {
    neonRelay = await relay()
    // template0: nobody connects to it, so another checkout's session cannot block the copy.
    for (const database of databases) {
      await admin.unsafe(`CREATE DATABASE ${database} TEMPLATE template0`)
    }
  })

  afterAll(async () => {
    neonRelay?.close()
    for (const database of databases) {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`)
    }
    await admin.unsafe(`DROP ROLE IF EXISTS ${appRole}`)
    await admin.unsafe(`DROP ROLE IF EXISTS ${ownerRole}`)
    await admin.end({ timeout: 5 })
  })

  it('first-ever runs race to create the role, and every one succeeds', async () => {
    const results = await Promise.allSettled(Array.from({ length: RUNNERS }, (_, i) => runner(i)))
    expect(results.filter(r => r.status === 'rejected')).toEqual([])

    const state = await roleState()
    expect([...(state?.settings ?? [])].sort()).toEqual([...EXPECTED_SETTINGS].sort())
    expect(state?.login).toBe(true)
  })

  it('a superuser owner and a non-superuser one reconciling a drifted role at once', async () => {
    // The opposite write orders that deadlocked: superuser runners clear REPLICATION (pg_authid)
    // before the settings (pg_db_role_setting); non-superuser runners cannot, so they write the
    // settings first, then all of them the password (pg_authid again).
    await admin.unsafe(
      `CREATE ROLE ${ownerRole} LOGIN PASSWORD 'race_owner' NOSUPERUSER CREATEDB CREATEROLE`
    )
    await admin.unsafe(`GRANT ${appRole} TO ${ownerRole} WITH ADMIN OPTION`)
    for (const database of databases) {
      const db = postgres(urlFor(database), { max: 1, onnotice: () => {} })
      try {
        await db.unsafe(`GRANT USAGE, CREATE ON SCHEMA public TO ${ownerRole} WITH GRANT OPTION`)
      } finally {
        await db.end({ timeout: 5 })
      }
    }
    await admin.unsafe(`ALTER ROLE ${appRole} RESET ALL`)
    await admin.unsafe(`ALTER ROLE ${appRole} REPLICATION PASSWORD 'drifted'`)

    const owner = { name: ownerRole, password: 'race_owner' }
    const results = await Promise.allSettled(
      Array.from({ length: RUNNERS }, (_, i) => runner(i, i % 4 < 2 ? undefined : owner))
    )
    expect(results.filter(r => r.status === 'rejected')).toEqual([])

    const state = await roleState()
    expect([...(state?.settings ?? [])].sort()).toEqual([...EXPECTED_SETTINGS].sort())
    expect(state?.replication).toBe(false)
  })

  it('a run with nothing to change writes no shared catalog row', async () => {
    const [before] = await admin<{ authid: string; setting: string }[]>`
      SELECT (SELECT xmin::text FROM pg_authid WHERE rolname = ${appRole}) AS authid,
             (SELECT s.xmin::text FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
              WHERE r.rolname = ${appRole} AND s.setdatabase = 0) AS setting`
    await runner(0)
    await runner(3)
    const [after] = await admin<{ authid: string; setting: string }[]>`
      SELECT (SELECT xmin::text FROM pg_authid WHERE rolname = ${appRole}) AS authid,
             (SELECT s.xmin::text FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
              WHERE r.rolname = ${appRole} AND s.setdatabase = 0) AS setting`
    expect(after).toEqual(before)
  })
})
