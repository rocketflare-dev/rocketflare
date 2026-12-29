/**
 * `packages/kit-tools/src/database/db-roles.ts` as a NON-superuser owner — the shape of Neon's `neondb_owner` (CREATEDB,
 * CREATEROLE, no SUPERUSER). Only a superuser may name SUPERUSER / BYPASSRLS / REPLICATION in an
 * ALTER ROLE, even to turn them off, so the role phase must skip those there and still leave the
 * app role unable to bypass RLS. Locally the test owner is a real superuser, which is why this
 * needs its own throwaway owner role to catch a regression.
 */

import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { isEphemeralTestRun } from '@rocketflare/kit-testkit/internal/db-safety'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyDbRoles } from '../../src/database/db-roles'
import { roleOfUsername } from '../../src/database/internal/sql'

/**
 * Skipped on a remote target (`pnpm test` on a Neon gate branch from a coding sandbox): this file drives
 * postgres.js over TCP, which the sandbox cannot open (443 only), and needs a SUPERUSER to make
 * and drop throwaway owner roles, which a branch's owner role is not. The local gate and CI run it.
 */
const EPHEMERAL = isEphemeralTestRun(process.env)
const SKIPPED = EPHEMERAL ? ' [skipped: ephemeral gate — no TCP, no superuser]' : ''

const ownerRole = `rf_neon_owner_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
const ownerPassword = 'neon_owner_test'

// postgres.js connects lazily, so constructing it costs nothing when the suites below are skipped.
const superuser = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} })

function ownerUrl(): string {
  const url = new URL(testDatabaseUrl())
  url.username = ownerRole
  url.password = ownerPassword
  return url.toString()
}

describe.skipIf(EPHEMERAL)(`db-roles as a non-superuser owner (Neon)${SKIPPED}`, () => {
  beforeAll(async () => {
    await superuser.unsafe(
      `CREATE ROLE ${ownerRole} LOGIN PASSWORD '${ownerPassword}' NOSUPERUSER CREATEDB CREATEROLE`
    )
    // On Neon the owner created the app role, which gives it ADMIN OPTION (PG16+); here the
    // superuser created it in globalSetup, so hand that over explicitly.
    await superuser.unsafe(`GRANT ${APP_ROLE} TO ${ownerRole} WITH ADMIN OPTION`)
    await superuser.unsafe(`GRANT USAGE, CREATE ON SCHEMA public TO ${ownerRole} WITH GRANT OPTION`)
  })

  afterAll(async () => {
    await superuser.unsafe(`DROP OWNED BY ${ownerRole}`)
    await superuser.unsafe(`DROP ROLE IF EXISTS ${ownerRole}`)
    await superuser.end({ timeout: 5 })
  })

  it('the throwaway owner really is not a superuser', async () => {
    const [row] = await superuser<{ rolsuper: boolean; rolcreaterole: boolean }[]>`
      SELECT rolsuper, rolcreaterole FROM pg_roles WHERE rolname = ${ownerRole}`
    expect(row).toEqual({ rolsuper: false, rolcreaterole: true })
  })

  it('runs the role phase and leaves the app role unable to bypass RLS', async () => {
    await expect(
      applyDbRoles({ databaseUrl: ownerUrl(), phase: 'role', quiet: true })
    ).resolves.toMatchObject({ revoked: [] })

    const [attrs] = await superuser<
      {
        rolsuper: boolean
        rolbypassrls: boolean
        rolcreatedb: boolean
        rolcreaterole: boolean
        rolreplication: boolean
      }[]
    >`
      SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication
      FROM pg_roles WHERE rolname = ${APP_ROLE}`
    expect(attrs).toEqual({
      rolsuper: false,
      rolbypassrls: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
    })
  })
})

/**
 * A LEAST-privilege migration owner: CREATEROLE but no CREATEDB (a managed platform's `migrator`). On
 * Postgres 16+ only a role that has CREATEDB may change CREATEDB at all — even to NOCREATEDB — so
 * an unconditional `ALTER ROLE … NOCREATEDB NOCREATEROLE` failed the role phase for this owner
 * ("permission denied to alter role"), on the first real app deploy.
 */
describe.skipIf(EPHEMERAL)(
  `db-roles as an owner without CREATEDB (a least-privilege migration role)${SKIPPED}`,
  () => {
    const leanRole = `rf_lean_owner_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
    const leanUrl = () => {
      const url = new URL(testDatabaseUrl())
      url.username = leanRole
      url.password = ownerPassword
      return url.toString()
    }
    const admin = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} })

    beforeAll(async () => {
      await admin.unsafe(
        `CREATE ROLE ${leanRole} LOGIN PASSWORD '${ownerPassword}' NOSUPERUSER NOCREATEDB CREATEROLE`
      )
      await admin.unsafe(`GRANT ${APP_ROLE} TO ${leanRole} WITH ADMIN OPTION`)
      await admin.unsafe(`GRANT USAGE, CREATE ON SCHEMA public TO ${leanRole} WITH GRANT OPTION`)
    })

    afterAll(async () => {
      await admin.unsafe(`DROP OWNED BY ${leanRole}`)
      await admin.unsafe(`DROP ROLE IF EXISTS ${leanRole}`)
      await admin.end({ timeout: 5 })
    })

    it('runs the role phase without touching attributes that are already off', async () => {
      await expect(
        applyDbRoles({ databaseUrl: leanUrl(), phase: 'role', quiet: true })
      ).resolves.toMatchObject({ revoked: [] })
      const [attrs] = await admin<{ rolcreatedb: boolean; rolcreaterole: boolean }[]>`
      SELECT rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = ${APP_ROLE}`
      expect(attrs).toEqual({ rolcreatedb: false, rolcreaterole: false })
    })
  }
)

/**
 * A host that routes by the username: PlanetScale's is `postgres.<branch id>`, and the server only
 * knows `postgres`. Here the login role carries the dotted name and becomes the plain one as it
 * signs in, so the URL's username and `current_user` differ exactly as they do there.
 */
describe.skipIf(EPHEMERAL)(`db-roles where the username carries a routing suffix${SKIPPED}`, () => {
  const plain = `rf_routed_owner_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
  const routed = `${plain}.branch1`
  const admin = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} })
  const routedUrl = (username: string) => {
    const url = new URL(testDatabaseUrl())
    url.username = username
    url.password = ownerPassword
    return url.toString()
  }

  beforeAll(async () => {
    await admin.unsafe(`CREATE ROLE ${plain} NOLOGIN NOSUPERUSER CREATEDB CREATEROLE`)
    await admin.unsafe(`CREATE ROLE "${routed}" LOGIN PASSWORD '${ownerPassword}' NOSUPERUSER`)
    await admin.unsafe(`GRANT ${plain} TO "${routed}"`)
    await admin.unsafe(`ALTER ROLE "${routed}" SET role = '${plain}'`)
    await admin.unsafe(`GRANT ${APP_ROLE} TO ${plain} WITH ADMIN OPTION`)
    await admin.unsafe(`GRANT USAGE, CREATE ON SCHEMA public TO ${plain} WITH GRANT OPTION`)
  })

  afterAll(async () => {
    await admin.unsafe(`DROP OWNED BY ${plain}, "${routed}"`)
    await admin.unsafe(`DROP ROLE IF EXISTS "${routed}"`)
    await admin.unsafe(`DROP ROLE IF EXISTS ${plain}`)
    await admin.end({ timeout: 5 })
  })

  it('grants the role to who the server says the owner is', async () => {
    await applyDbRoles({
      databaseUrl: routedUrl(routed),
      phase: 'role',
      quiet: true,
      enforced: true,
    })
    const [may] = await admin<{ plain: boolean }[]>`
      SELECT pg_has_role(${plain}, ${APP_ROLE}, 'SET') AS plain`
    expect(may).toEqual({ plain: true })
  })

  it('still refuses an app credential for another role', async () => {
    await expect(
      applyDbRoles({
        databaseUrl: routedUrl(routed),
        appDatabaseUrl: routedUrl('someone_else.branch1'),
        phase: 'role',
        quiet: true,
      })
    ).rejects.toThrow(/must connect as/)
  })
})

describe('roleOfUsername', () => {
  it("takes off only the suffix the owner's username carries", () => {
    expect(roleOfUsername('app.b1', 'postgres.b1')).toBe('app')
    expect(roleOfUsername('app', 'postgres.b1')).toBe('app')
    expect(roleOfUsername('app.b2', 'postgres.b1')).toBe('app.b2')
    expect(roleOfUsername('app.b1', 'postgres')).toBe('app.b1')
  })
})
