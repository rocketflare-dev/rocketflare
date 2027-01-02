// @vitest-isolate
// @vitest-first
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

import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { isEphemeralTestRun } from '@rocketflare/kit-testkit/internal/db-safety'
import { type PgRelay, relay } from '@rocketflare/kit-testkit/internal/ws-pg-relay'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyDbRoles } from '../../src/database/db-roles'
import { KIT_APP_ROLE } from '../../src/upgrade/release-manifest.mjs'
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

type Driver = 'postgres' | 'neon'
let neonRelay: PgRelay | undefined

function driverEnv(driver: Driver) {
  return driver === 'neon'
    ? { DATABASE_DRIVER: 'neon', NEON_LOCAL_PROXY: neonRelay?.url }
    : { DATABASE_DRIVER: 'postgres' }
}

/** A connection to the scratch database as `user` (the owner by default). */
function connect(user = owner) {
  return postgres(urlFor(scratch, user), { max: 1, onnotice: () => {} })
}

/** Run `fn` on a connection as the owner, closed after. */
async function asOwner<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = connect()
  try {
    return await fn(sql)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

/** The names one case uses: a legacy role and the role it becomes, both throwaway. */
function rolesFor(tag: string, driver: Driver) {
  const base = `rf_lg_${tag}_${driver === 'neon' ? 'n' : 'p'}_${suffix}`
  return { legacy: `${base}_app`, role: `${base}_new`, table: `t_${tag}_${driver}` }
}

/**
 * The database a 0.x app's role phase and migrations leave, on a small scale: the old role made by
 * the owner (so the owner holds ADMIN OPTION on it, as the 0.x role phase's owner does), a tenant
 * table with RLS and a policy naming it, its table, sequence, schema and default grants, and a
 * membership.
 */
async function legacyDatabase(
  names: { legacy: string; table: string },
  options: { login?: string; md5?: boolean; createdBy?: 'owner' | 'superuser'; extra?: string } = {}
) {
  const create = `CREATE ROLE ${names.legacy} ${options.login ? `LOGIN PASSWORD '${options.login}'` : 'NOLOGIN'} ${options.extra ?? ''}`
  if (options.createdBy === 'superuser') {
    if (options.md5) await admin.unsafe(`SET password_encryption = 'md5'`)
    await admin.unsafe(create)
    if (options.md5) await admin.unsafe(`RESET password_encryption`)
  }
  await asOwner(async sql => {
    if (options.createdBy !== 'superuser') {
      if (options.md5) await sql.unsafe(`SET password_encryption = 'md5'`)
      await sql.unsafe(create)
    }
    await sql.unsafe(`CREATE ROLE ${names.legacy}_grp NOLOGIN`)
    await sql.unsafe(`GRANT ${names.legacy}_grp TO ${names.legacy}`)
    await sql.unsafe(
      `CREATE TABLE ${names.table} (id serial PRIMARY KEY, tenant_id uuid NOT NULL, note text)`
    )
    await sql.unsafe(`ALTER TABLE ${names.table} ENABLE ROW LEVEL SECURITY`)
    await sql.unsafe(
      `CREATE POLICY ${names.table}_tenant_isolation ON ${names.table} AS PERMISSIVE FOR ALL
         TO "${names.legacy}"
         USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
         WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`
    )
    await sql.unsafe(`GRANT USAGE ON SCHEMA public TO ${names.legacy}`)
    await sql.unsafe(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerRole} IN SCHEMA public
         GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${names.legacy}`
    )
    await sql.unsafe(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ${names.table} TO ${names.legacy};
       GRANT USAGE, SELECT ON SEQUENCE ${names.table}_id_seq TO ${names.legacy}`
    )
    await sql.unsafe(
      `INSERT INTO ${names.table} (tenant_id, note) VALUES
         ('00000000-0000-4000-8000-00000000000a', 'a'), ('00000000-0000-4000-8000-00000000000b', 'b')`
    )
  })
}

async function oidOf(name: string): Promise<number | null> {
  const [row] = await admin<
    { oid: number }[]
  >`SELECT oid::int AS oid FROM pg_roles WHERE rolname = ${name}`
  return row?.oid ?? null
}

/** What names `role` in the scratch database: its policies, grants, default privileges, memberships. */
async function namedBy(role: string, table: string) {
  return asOwner(async sql => {
    const [row] = await sql<
      {
        policies: string[]
        grants: string[]
        defaults: boolean
        sequence: boolean
        schema: boolean
        memberOf: string[]
      }[]
    >`
      SELECT
        (SELECT coalesce(array_agg(policyname::text ORDER BY policyname), '{}') FROM pg_policies
          WHERE tablename = ${table} AND ${role} = ANY (roles)) AS policies,
        (SELECT coalesce(array_agg(privilege_type::text ORDER BY privilege_type), '{}')
          FROM information_schema.role_table_grants
          WHERE table_name = ${table} AND grantee = ${role}) AS grants,
        (SELECT EXISTS (SELECT 1 FROM pg_default_acl d, aclexplode(d.defaclacl) a
          WHERE a.grantee = (SELECT oid FROM pg_roles WHERE rolname = ${role}))) AS defaults,
        has_sequence_privilege(${role}, ${`${table}_id_seq`}, 'USAGE') AS sequence,
        has_schema_privilege(${role}, 'public', 'USAGE') AS schema,
        (SELECT coalesce(array_agg(g.rolname::text), '{}') FROM pg_auth_members m
          JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles r ON r.oid = m.member
          WHERE r.rolname = ${role}) AS "memberOf"`
    return row
  })
}

function roles(names: { legacy: string; role: string }, driver: Driver, extra = {}) {
  return applyDbRoles({
    databaseUrl: urlFor(scratch, owner),
    appDatabaseUrl: '',
    role: names.role,
    legacyRole: names.legacy,
    phase: 'role',
    quiet: true,
    maxAttempts: 2,
    env: driverEnv(driver),
    ...extra,
  })
}

describe.skipIf(EPHEMERAL)(`db-roles and a replanted app's legacy role${SKIPPED}`, () => {
  beforeAll(async () => {
    neonRelay = await relay()
    await admin.unsafe(
      `CREATE ROLE ${ownerRole} LOGIN PASSWORD '${ownerPassword}' NOSUPERUSER CREATEROLE`
    )
    await admin.unsafe(`CREATE DATABASE ${scratch} TEMPLATE template0 OWNER ${ownerRole}`)
  })

  afterAll(async () => {
    neonRelay?.close()
    await admin.unsafe(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`)
    const made = await admin<{ rolname: string }[]>`
      SELECT rolname FROM pg_roles
      WHERE rolname LIKE ${`rf_lg_%${suffix}%`} AND rolname <> ${ownerRole}`
    for (const role of made) await admin.unsafe(`DROP ROLE IF EXISTS ${role.rolname}`)
    await admin.unsafe(`DROP ROLE IF EXISTS ${ownerRole}`)
    await admin.end({ timeout: 5 })
  })

  it('the kit-tools copy of the role name is kit-core’s', () => {
    expect(KIT_APP_ROLE).toBe(APP_ROLE)
  })

  it('without a legacy role, sends exactly the statements it sent before the rename existed', async () => {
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

  it.each([
    ['not a 0.x role shape', 'orders'],
    ['the kit role itself', 'rocketflare_app'],
    ['a reserved prefix', 'pg_signal_backend_app'],
    ['a quote and a statement', 'x"; DROP ROLE postgres; --_app'],
    ['upper case (needs quoting)', 'Shop_app'],
    ['a space', 'my shop_app'],
    ['a NUL', 'shop\u0000_app'],
    ['too long for Postgres', `${'a'.repeat(60)}_app`],
    ['empty', ''],
    ['a superuser by name', 'postgres'],
  ])('refuses a legacy role that is %s, before connecting', async (_why, legacy) => {
    await expect(
      applyDbRoles({
        databaseUrl: 'postgresql://nobody:x@127.0.0.1:1/none',
        appDatabaseUrl: '',
        role: 'rf_lg_never_app',
        legacyRole: legacy,
        phase: 'role',
        quiet: true,
        maxAttempts: 1,
      })
    ).rejects.toThrow(/legacy role \(replanted\.legacyRole\)/)
  })

  it('refuses a legacy role equal to the role it would become', async () => {
    await expect(
      applyDbRoles({
        databaseUrl: 'postgresql://nobody:x@127.0.0.1:1/none',
        appDatabaseUrl: '',
        role: 'rf_lg_same_app',
        legacyRole: 'rf_lg_same_app',
        quiet: true,
        maxAttempts: 1,
      })
    ).rejects.toThrow(/is the app role itself/)
  })

  it('an APP_DATABASE_URL still naming the old role gets its own message', async () => {
    await expect(
      applyDbRoles({
        databaseUrl: 'postgresql://nobody:x@127.0.0.1:1/none',
        appDatabaseUrl: 'postgresql://rf_lg_shop_app:pw@127.0.0.1:1/none',
        role: 'rf_lg_shop_new',
        legacyRole: 'rf_lg_shop_app',
        quiet: true,
        maxAttempts: 1,
      })
    ).rejects.toThrow(/the app's role before the replant\. The role is 'rf_lg_shop_new' since/)
  })

  it('two renames at once: one renames, the other finds it done', async () => {
    const names = rolesFor('race', 'postgres')
    await legacyDatabase(names)
    const results = await Promise.all([roles(names, 'postgres'), roles(names, 'neon')])
    expect(results.map(r => r.legacy?.outcome).sort()).toEqual(['already', 'renamed'])
  })

  describe.each(['postgres', 'neon'] as const)('under %s', driver => {
    it('renames the old role when only it exists; everything that named it follows', async () => {
      const names = rolesFor('only', driver)
      await legacyDatabase(names)
      const before = await namedBy(names.legacy, names.table)
      const oid = await oidOf(names.legacy)

      const result = await roles(names, driver)

      expect(result.legacy?.outcome).toBe('renamed')
      expect(result.legacy?.line).toContain(
        `Undo: ALTER ROLE ${names.role} RENAME TO ${names.legacy};`
      )
      expect(await oidOf(names.legacy)).toBeNull()
      expect(await oidOf(names.role)).toBe(oid)
      const after = await namedBy(names.role, names.table)
      expect(before).toMatchObject({
        policies: [`${names.table}_tenant_isolation`],
        grants: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
        defaults: true,
        sequence: true,
        schema: true,
        memberOf: [`${names.legacy}_grp`],
      })
      expect(after).toEqual(before)
    })

    it('a second run is a no-op', async () => {
      const names = rolesFor('twice', driver)
      await legacyDatabase(names)
      expect((await roles(names, driver)).legacy?.outcome).toBe('renamed')
      const [authid] = await admin<{ xmin: string }[]>`
        SELECT xmin::text FROM pg_authid WHERE rolname = ${names.role}`
      const second = await roles(names, driver)
      expect(second.legacy?.outcome).toBe('already')
      const [again] = await admin<{ xmin: string }[]>`
        SELECT xmin::text FROM pg_authid WHERE rolname = ${names.role}`
      expect(again).toEqual(authid)
    })

    it('only the new role exists: nothing to rename', async () => {
      const names = rolesFor('new', driver)
      await roles({ ...names, legacy: `${names.legacy.slice(0, -4)}_zz_app` }, driver)
      const result = await roles(names, driver)
      expect(result.legacy).toMatchObject({ outcome: 'already' })
      expect(await oidOf(names.legacy)).toBeNull()
    })

    it('both exist: nothing changes, and the line says what each holds', async () => {
      const names = rolesFor('both', driver)
      await legacyDatabase(names)
      await asOwner(sql => sql.unsafe(`CREATE ROLE ${names.role} NOLOGIN`))
      const before = [await oidOf(names.legacy), await oidOf(names.role)]

      const result = await roles(names, driver)

      expect(result.legacy?.outcome).toBe('both')
      expect(result.legacy?.line).toMatch(
        new RegExp(`1 policies name '${names.legacy}' and 0 name '${names.role}'`)
      )
      expect(result.legacy?.line).toContain('tooling never drops a role')
      expect([await oidOf(names.legacy), await oidOf(names.role)]).toEqual(before)
      expect((await namedBy(names.legacy, names.table)).policies).toHaveLength(1)
    })

    it('neither exists: the role is created as in any app', async () => {
      const names = rolesFor('none', driver)
      const result = await roles(names, driver)
      expect(result.legacy?.outcome).toBe('neither')
      expect(await oidOf(names.role)).not.toBeNull()
      expect(await oidOf(names.legacy)).toBeNull()
    })

    it('an old role that can log in waits for the new credential; its MD5 password is set again and RLS holds', async () => {
      const names = rolesFor('login', driver)
      await legacyDatabase(names, { login: 'pw_legacy', md5: true })
      const [hash] = await admin<{ kind: string }[]>`
        SELECT left(rolpassword, 3) AS kind FROM pg_authid WHERE rolname = ${names.legacy}`
      expect(hash?.kind).toBe('md5')

      await expect(roles(names, driver)).rejects.toThrow(
        /it can log in.*\(1\) set TENANT_SCOPE_MODE=off/s
      )
      expect(await oidOf(names.legacy)).not.toBeNull()

      const result = await roles(names, driver, {
        appDatabaseUrl: urlFor(scratch, { name: names.role, password: 'pw_legacy' }),
      })
      expect(result.legacy?.outcome).toBe('renamed')
      const [after] = await admin<{ kind: string }[]>`
        SELECT left(rolpassword, 6) AS kind FROM pg_authid WHERE rolname = ${names.role}`
      expect(after?.kind).toBe('SCRAM-')

      // Tenant isolation through the renamed role: a scoped read sees one tenant's row only.
      const app = connect({ name: names.role, password: 'pw_legacy' })
      try {
        const seen = await app.begin(async tx => {
          await tx`SELECT set_config('app.tenant_id', '00000000-0000-4000-8000-00000000000a', true)`
          return tx.unsafe(`SELECT note FROM ${names.table} ORDER BY note`)
        })
        expect(seen.map(r => r.note)).toEqual(['a'])
        expect(await app.unsafe(`SELECT note FROM ${names.table}`)).toEqual([])
      } finally {
        await app.end({ timeout: 5 })
      }
    })

    it('a session connected as the old role refuses the rename', async () => {
      const names = rolesFor('live', driver)
      await legacyDatabase(names, { login: 'pw_live' })
      const session = connect({ name: names.legacy, password: 'pw_live' })
      try {
        await session`SELECT 1`
        await expect(
          roles(names, driver, {
            appDatabaseUrl: urlFor(scratch, { name: names.role, password: 'pw_live' }),
          })
        ).rejects.toThrow(/1 session\(s\) are connected as it right now/)
        expect(await oidOf(names.legacy)).not.toBeNull()
      } finally {
        await session.end({ timeout: 5 })
      }
    })

    it('an owner without ADMIN OPTION on the old role is told the superuser SQL', async () => {
      const names = rolesFor('admin', driver)
      await legacyDatabase(names, { createdBy: 'superuser' })
      await expect(roles(names, driver)).rejects.toThrow(
        new RegExp(
          `needs CREATEROLE and ADMIN OPTION.*ALTER ROLE ${names.legacy} RENAME TO ${names.role};`
        )
      )
      expect(await oidOf(names.legacy)).not.toBeNull()
      expect(await oidOf(names.role)).toBeNull()
    })

    it('a privileged old role is refused', async () => {
      const names = rolesFor('priv', driver)
      await legacyDatabase(names, { createdBy: 'superuser', extra: 'CREATEDB' })
      await expect(roles(names, driver)).rejects.toThrow(/it is privileged/)
      expect(await oidOf(names.legacy)).not.toBeNull()
    })
  })
})
