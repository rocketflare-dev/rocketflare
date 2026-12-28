// @vitest-isolate
// Mocks the checkout's path and its manifest: both need their own module registry.
/**
 * `ensureTestDatabase` over a database it finds. A replanted app's test database, made before the
 * replant, keeps its policies on the app's old role while its migration history reads the same (the
 * replant renames the role inside the applied files): it is made again when it is this checkout's,
 * and left alone, with the reason, when it is not.
 */
import { readFileSync } from 'node:fs'
import { openScriptSql } from '@rocketflare/kit-tools/database/internal/sql'
import { checkoutDatabaseName, envTestDatabaseName } from '@rocketflare/kit-tools/gate/test-db'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { ensureTestDatabase, testDatabaseUrl } from '../../src/fixtures/db'
import { isEphemeralTestRun } from '../../src/internal/db-safety'

const { suffix, checkout, legacyRole } = vi.hoisted(() => {
  const suffix = crypto.randomUUID().slice(0, 8)
  return { suffix, checkout: `/nowhere/stale-${suffix}`, legacyRole: `rf_stale_${suffix}_app` }
})

vi.mock('@rocketflare/kit-tools/gate/test-db', async importOriginal => ({
  ...(await importOriginal<typeof import('@rocketflare/kit-tools/gate/test-db')>()),
  checkoutPath: () => checkout,
}))
vi.mock('@rocketflare/kit-tools/database/db-roles', async importOriginal => ({
  ...(await importOriginal<typeof import('@rocketflare/kit-tools/database/db-roles')>()),
  legacyRoleFromManifest: () => legacyRole,
}))

const { ENV_TEST_FILE } = await import('@rocketflare/kit-tools/gate/test-db')
const base = envTestDatabaseName(readFileSync(ENV_TEST_FILE, 'utf8')) as string
/** This (pretended) checkout's own database, and one of the same server nobody labelled. */
const own = checkoutDatabaseName(base, checkout)
const other = `rf_stale_${suffix}_test`

const at = (name: string) => {
  const url = new URL(testDatabaseUrl())
  url.pathname = `/${name}`
  return url.toString()
}
/** Run `statements` on the database `name`, one by one; the last one's rows. */
async function run(name: string, ...statements: string[]) {
  const sql = openScriptSql(at(name), { DATABASE_DRIVER: 'postgres' })
  try {
    let rows: { found?: boolean }[] = []
    for (const statement of statements) rows = await sql.query(statement)
    return rows
  } finally {
    await sql.end()
  }
}

/** A table whose policy targets the old role, as a database migrated before the replant holds. */
const policyOnLegacyRole = (name: string) =>
  run(
    name,
    'CREATE TABLE before_replant (tenant_id uuid)',
    `CREATE POLICY p ON before_replant TO "${legacyRole}" USING (true)`
  )

const hasTable = async (name: string) =>
  (await run(name, `SELECT to_regclass('public.before_replant') IS NOT NULL AS found`))[0]?.found

/** Skipped on a Neon gate branch: it creates databases and a role. */
describe.skipIf(isEphemeralTestRun(process.env))('a test database from before a replant', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })
  afterAll(async () => {
    await run(
      'postgres',
      ...[own, other].map(name => `DROP DATABASE IF EXISTS "${name}"`),
      `DROP ROLE IF EXISTS "${legacyRole}"`
    )
  })

  it("is made again when it is this checkout's, saying why, and otherwise kept", async () => {
    await run('postgres', `CREATE ROLE "${legacyRole}" NOLOGIN`)
    vi.stubEnv('DATABASE_URL', at(own))
    vi.stubEnv('TEST_DATABASE_SUFFIX', '')
    await ensureTestDatabase()
    await policyOnLegacyRole(own)

    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    await ensureTestDatabase()
    expect(said.mock.calls.join()).toContain(`1 of its policies name '${legacyRole}'`)
    expect(await hasTable(own)).toBe(false)

    // Nothing names the old role now: the next run says nothing and keeps it.
    said.mockClear()
    await ensureTestDatabase()
    expect(said).not.toHaveBeenCalled()
  })

  it('is left alone when nothing labels it as this checkout’s', async () => {
    await run('postgres', `CREATE DATABASE "${other}"`)
    await policyOnLegacyRole(other)
    vi.stubEnv('DATABASE_URL', at(other))
    await expect(ensureTestDatabase()).rejects.toThrow(
      /policies name .* not labelled as this checkout's, so it is left alone/
    )
    expect(await hasTable(other)).toBe(true)
  })
})
