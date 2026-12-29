/**
 * Create (or reconcile) the non-superuser Postgres role that RLS policies target.
 * Role name from `packages/kit-core/src/db/internal/rls.ts`, REVOKE list from `RLS_REVOKED_TABLES`. Runs over the
 * driver `DATABASE_DRIVER` selects (`packages/kit-tools/src/database/internal/sql.ts`).
 *
 * The owner (DATABASE_URL's user) owns every table and bypasses RLS — on Neon it is a
 * `neon_superuser` member (BYPASSRLS, CREATEROLE, but NOT a superuser), locally a real superuser —
 * so policies do not bind that login by design. The Worker logs in as it and switches to
 * `rocketflare_app` for each organisation's statements (`tenantDatabase`), which the grants phase
 * lets it do. That is the role the policies
 * name: NOSUPERUSER, NOBYPASSRLS, DML only on `public`, and LOGIN only once `APP_DATABASE_URL`
 * supplies a credential. Only a superuser may even name SUPERUSER/BYPASSRLS/REPLICATION in an
 * ALTER ROLE, so those are set only when the owner is one; on Neon they stay at CREATE ROLE's
 * defaults (off), and the post-check verifies rolsuper/rolbypassrls are false on every host.
 *
 * Runs TWICE around migrations because its halves want opposite sides of them:
 *   --phase=role   BEFORE migrate.ts  (`CREATE POLICY ... TO rocketflare_app` needs the role to exist)
 *   --phase=grants AFTER  migrate.ts  (REVOKE can only name tables that exist)
 * `all` (default) does both — correct once the tables exist (every environment from its second
 * run onward). Idempotent; one transaction; safe to re-run on every deploy.
 *
 * The role is created even with APP_DATABASE_URL unset — NOLOGIN, no password — because a
 * policy cannot reference a missing role. Unsetting APP_DATABASE_URL later does NOT revoke
 * LOGIN: rollback is `TENANT_SCOPE_MODE=off`, not locking out a connection something may hold.
 *
 * CONCURRENT RUNS. A role belongs to the SERVER, not to a database: its row in `pg_authid` and its
 * settings row in `pg_db_role_setting` are shared catalogs, written without any lock that would
 * queue a second writer. Two runs at once — two checkouts' test setups on one test server, two
 * apps or CI jobs on one Postgres — fail with "tuple concurrently updated" (XX000) on the same
 * row, or with a deadlock (40P01) when their transactions write `pg_authid` and
 * `pg_db_role_setting` in opposite orders (a superuser owner writes the attributes first, a
 * non-superuser one only the settings, then both the password). An advisory lock cannot serialise
 * them: it is scoped to the current database. So every server-wide write is skipped when the
 * catalog already holds its value — the steady state writes no shared row at all — and the
 * transaction is retried a few times on those conflicts, which the first-ever run (or a changed
 * password) can still meet. The per-database grants can meet the same conflicts between two runs
 * on ONE database; the retry covers them too.
 *
 * A REPLANTED APP (`.rocketflare.json` `replanted.legacyRole`, read by `dbRolesCli` only) carries a
 * database whose role is the app's 0.x one, `<snake>_app`. The role phase renames it to the kit's
 * role first, in the same transaction, when ONLY the old one exists: a rename keeps the role's OID,
 * so its grants, default privileges, memberships and every policy naming it follow it, and the
 * reverse rename undoes it. It never drops a role; with both present it changes nothing and says
 * which one holds what. It refuses while something may connect as the old role: a session
 * connected as it now, or the old role able to log in without `APP_DATABASE_URL` naming the new
 * one (renaming changes the login name, and Postgres clears an MD5 password on rename). An app
 * made from 1.0 has no such key, and its role phase sends exactly the statements it always did.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pgErrorCode, tenantScopeMode } from '@rocketflare/kit-core/db/client'
import { APP_ROLE, RLS_REVOKED_TABLES } from '@rocketflare/kit-core/db/internal/rls'
import { readTomlString } from '../provision/patch-toml'
import {
  kitManifestProblem,
  legacyRoleProblem,
  readKitManifest,
  readReplanted,
} from '../upgrade/release-manifest.mjs'
import {
  isNeonUrl,
  openScriptSql,
  type Query,
  roleOfUsername,
  toDirectNeonHost,
  waitForDatabase,
} from './internal/sql'

/** Conservative identifier sanity check before we hand a value to quote_ident. */
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_$]*$/

/** Tries of the role transaction when a concurrent run wrote the same catalog row. */
const CONFLICT_ATTEMPTS = 8

/**
 * A conflict with another run writing the same catalog row — retried, never reported:
 * deadlock (40P01), serialization (40001), lock timeout (55P03), a duplicate from two
 * `CREATE ROLE`s at once (23505), and the catalog's own "tuple concurrently updated" (XX000).
 */
export function isCatalogConflict(error: unknown): boolean {
  const code = pgErrorCode(error)
  if (code === '40P01' || code === '40001' || code === '55P03' || code === '23505') return true
  const message = error instanceof Error ? error.message : String(error)
  return code === 'XX000' && /tuple concurrently (updated|deleted)/.test(message)
}

/** Does `url` already log in? Then the role has LOGIN and this password; nothing to write. */
async function credentialWorks(
  url: string,
  env: { readonly [key: string]: string | undefined }
): Promise<boolean> {
  const sql = openScriptSql(url, env, { connectTimeout: 5 })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      sql.query('SELECT 1'),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('login probe timed out')), 5_000)
      }),
    ])
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
    await sql.end()
  }
}

export type DbRolesPhase = 'role' | 'grants' | 'all'

export interface ApplyDbRolesOptions {
  /** Owner connection used to apply the changes (default: DATABASE_URL). */
  databaseUrl?: string
  /** Connection string of the app role (default: APP_DATABASE_URL). Username must equal APP_ROLE. */
  appDatabaseUrl?: string
  /** Row-level security is on, so an owner that may not switch to the role fails the run, not warns. */
  enforced?: boolean
  phase?: DbRolesPhase
  quiet?: boolean
  /** Where `DATABASE_DRIVER` / `NEON_LOCAL_PROXY` are read from. Default `process.env`. */
  env?: { readonly [key: string]: string | undefined }
  /**
   * `waitForDatabase`'s budget (1 s apart) before the first statement. This is often the FIRST
   * connection a run makes (packages/kit-testkit/src/setup/setup.ts runs it before the migrator), so a branch still
   * starting, or one dropped connection, must not fail the whole run.
   */
  maxAttempts?: number
  /** The pause between those attempts (default 1 s). Tests only: a few ms, never real seconds. */
  retryDelayMs?: number
  /**
   * The role to create (default `APP_ROLE`). Tests only: a throwaway name, so a test that races
   * first-ever runs never alters the role every other checkout on the server is using.
   */
  role?: string
  /**
   * A replanted app's 0.x role (`replanted.legacyRole`), renamed to the app role by the role phase
   * when only it exists (header). Undefined for every app made from 1.0, and then nothing differs.
   */
  legacyRole?: string
}

/**
 * What the legacy rename found: `renamed` (only the old role existed), `already` (only the new
 * one exists: renamed before, or never needed), `both` (nothing changed: a person decides),
 * `neither` (a fresh server: the role is created as in any app).
 */
export type LegacyRoleOutcome = 'renamed' | 'already' | 'both' | 'neither'

export interface LegacyRoleReport {
  outcome: LegacyRoleOutcome
  /** The report line, as printed. */
  line: string
}

export interface ApplyDbRolesResult {
  /** Did the role gain LOGIN + a password this run? False when APP_DATABASE_URL is unset. */
  loginConfigured: boolean
  /** Tables REVOKEd from the app role in this run (grants phase only). */
  revoked: string[]
  /** The legacy rename's outcome, when `legacyRole` was given and the role phase ran. */
  legacy?: LegacyRoleReport
}

/** One role as the legacy rename reads it, in the database the role phase runs on. */
interface LegacyRoleRow {
  rolname: string
  /** A role Postgres made for itself (an OID below the first one a user object gets). */
  system: boolean
  login: boolean
  /** Any attribute an RLS app role never has: SUPERUSER, BYPASSRLS, CREATEROLE, CREATEDB, REPLICATION. */
  privileged: boolean
  /** Sessions connected as the role right now, other than this one (the whole server). */
  sessions: number
  /** Policies in this database naming the role. */
  policies: number
  /** Tables in `public` it holds a privilege on. */
  tables: number
}

/**
 * The legacy rename, run first inside the role transaction. Reads both roles (the reads see what
 * a concurrent run committed, so of two runs at once only one renames), refuses what is unsafe,
 * and renames when only the old one exists.
 */
async function renameLegacyRole(
  query: Query,
  names: { legacy: string; role: string; legacyIdent: string; roleIdent: string; owner: string },
  appCredentialNamesRole: boolean
): Promise<LegacyRoleReport> {
  const { legacy, role, legacyIdent, roleIdent, owner } = names
  const found = await query<LegacyRoleRow>(
    `SELECT r.rolname::text AS rolname,
            r.oid < 16384 AS system,
            r.rolcanlogin AS login,
            (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
              AS privileged,
            (SELECT count(*)::int FROM pg_stat_activity a
              WHERE a.usesysid = r.oid AND a.pid <> pg_backend_pid()) AS sessions,
            (SELECT count(*)::int FROM pg_policies p WHERE r.rolname = ANY (p.roles)) AS policies,
            (SELECT count(DISTINCT c.oid)::int FROM pg_class c
              JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
              WHERE c.relkind IN ('r', 'p') AND has_table_privilege(r.oid, c.oid,
                'SELECT, INSERT, UPDATE, DELETE')) AS tables
     FROM pg_roles r WHERE r.rolname IN ($1, $2)`,
    [legacy, role]
  )
  const old = found.find(r => r.rolname === legacy)
  const current = found.find(r => r.rolname === role)
  const undo = `ALTER ROLE ${roleIdent} RENAME TO ${legacyIdent};`

  if (!old && !current) {
    return {
      outcome: 'neither',
      line: `nothing to rename: neither '${legacy}' nor '${role}' exists on this server, so '${role}' is created as in any app`,
    }
  }
  if (!old) {
    return {
      outcome: 'already',
      line: `nothing to rename: '${legacy}' does not exist and '${role}' does (renamed before, or never needed)`,
    }
  }
  if (current) {
    return {
      outcome: 'both',
      line:
        `NOT renamed: both '${legacy}' and '${role}' exist, so nothing was changed. In this database ` +
        `${old.policies} policies name '${legacy}' and ${current.policies} name '${role}'; '${legacy}' ` +
        `holds privileges on ${old.tables} tables and '${role}' on ${current.tables}. The migrations ` +
        `move the policies and the grants phase grants '${role}'. Check that nothing connects as ` +
        `'${legacy}' (${old.sessions} sessions now; APP_DATABASE_URL; the Worker's secrets and any ` +
        `second Hyperdrive), then a person may drop it: tooling never drops a role.`,
    }
  }
  if (old.system || old.privileged || legacy === owner) {
    throw new Error(
      `Refusing to rename '${legacy}': it is ${legacy === owner ? 'the migration owner' : old.system ? 'a role Postgres made for itself' : 'privileged (SUPERUSER, BYPASSRLS, CREATEROLE, CREATEDB or REPLICATION)'}, ` +
        'which an app role never is. Check `replanted.legacyRole` in .rocketflare.json.'
    )
  }
  if (old.sessions > 0) {
    throw new Error(
      `Refusing to rename '${legacy}': ${old.sessions} session(s) are connected as it right now, and ` +
        'a rename changes the name every new connection must log in with. Stop whatever connects ' +
        '(pg_stat_activity names it), then run the migration again.'
    )
  }
  if (old.login && !appCredentialNamesRole) {
    throw new Error(
      `Refusing to rename '${legacy}': it can log in, so something may connect as it, and a rename ` +
        `changes its login name (and clears an MD5 password). In this order: (1) set ` +
        'TENANT_SCOPE_MODE=off and deploy, so nothing connects as the app role; (2) set ' +
        `APP_DATABASE_URL in the migration environment to connect as '${role}' (same password), ` +
        `which tells this step the new credential is in place; (3) migrate; (4) change the user to ` +
        `'${role}' in the Worker's app-role connection (the APP_DATABASE_URL secret, or the ` +
        'HYPERDRIVE_APP config) and deploy; (5) set TENANT_SCOPE_MODE=enforce again.'
    )
  }
  await query(`ALTER ROLE ${legacyIdent} RENAME TO ${roleIdent}`)
  return {
    outcome: 'renamed',
    line:
      `'${legacy}' renamed to '${role}' (the same role: its grants, default privileges, ` +
      `memberships and the ${old.policies} policies naming it in this database follow it). ` +
      `Undo: ${undo}`,
  }
}

function parseCredentials(connectionString: string, label: string) {
  let url: URL
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error(`${label} is not a valid URL`)
  }
  const username = decodeURIComponent(url.username)
  const password = decodeURIComponent(url.password)
  if (!username) throw new Error(`${label} must include a username`)
  return { username, password }
}

/** Neon: role DDL must target the direct host, same rule as migrate.ts. */
function directHost(url: string): string {
  return isNeonUrl(url) ? toDirectNeonHost(url) : url
}

export async function applyDbRoles(options: ApplyDbRolesOptions = {}): Promise<ApplyDbRolesResult> {
  const phase = options.phase ?? 'all'
  const wantsRole = phase !== 'grants'
  const wantsGrants = phase !== 'role'
  const log = options.quiet ? () => {} : (s: string) => console.log(s)
  const appRole = options.role ?? APP_ROLE
  if (!IDENTIFIER_RE.test(appRole))
    throw new Error(`Role '${appRole}' is not a plain SQL identifier`)

  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL
  if (!databaseUrl) throw new Error('DATABASE_URL environment variable is required')
  const appDatabaseUrl = options.appDatabaseUrl ?? process.env.APP_DATABASE_URL

  const legacyRole = options.legacyRole
  if (legacyRole !== undefined) {
    const problem =
      legacyRole === appRole ? 'is the app role itself' : legacyRoleProblem(legacyRole)
    if (problem) throw new Error(`The legacy role (replanted.legacyRole) ${problem}`)
  }

  const ownerUsername = parseCredentials(databaseUrl, 'DATABASE_URL').username
  let appPassword: string | null = null
  if (appDatabaseUrl) {
    const app = parseCredentials(appDatabaseUrl, 'APP_DATABASE_URL')
    const appUser = roleOfUsername(app.username, ownerUsername)
    if (legacyRole !== undefined && appUser === legacyRole) {
      throw new Error(
        `APP_DATABASE_URL connects as '${legacyRole}', the app's role before the replant. The role ` +
          `is '${appRole}' since the replant: change the user in APP_DATABASE_URL (and in the ` +
          'Worker secret or Hyperdrive config that carries it) to it, keeping the password.'
      )
    }
    if (appUser !== appRole) {
      throw new Error(`APP_DATABASE_URL must connect as '${appRole}', found '${app.username}'`)
    }
    if (!app.password) throw new Error(`APP_DATABASE_URL must include a password for '${appRole}'`)
    appPassword = app.password
  }

  const url = directHost(databaseUrl)
  const env = options.env ?? process.env
  await waitForDatabase(url, env, options.maxAttempts ?? 15, log, options.retryDelayMs)
  const loginWorks =
    wantsRole && appDatabaseUrl ? await credentialWorks(directHost(appDatabaseUrl), env) : false
  const sql = openScriptSql(url, env)
  try {
    // Identifiers and the password literal cannot be bound as parameters; let Postgres quote them.
    // The owner is who the server says we are, never the URL's username (`roleOfUsername`).
    const [quoted] = await sql.query<{
      owner: string
      role_ident: string
      role_lit: string
      owner_ident: string
      owner_lit: string
      password_lit: string
    }>(
      `SELECT quote_ident($1::text)   AS role_ident,
              quote_literal($1::text) AS role_lit,
              current_user::text             AS owner,
              quote_ident(current_user)      AS owner_ident,
              quote_literal(current_user)    AS owner_lit,
              quote_literal($2::text) AS password_lit`,
      [appRole, appPassword ?? '']
    )
    if (!quoted) throw new Error('Failed to quote role identifiers')
    const {
      owner,
      role_ident: role,
      role_lit: roleLit,
      owner_ident: ownerIdent,
      owner_lit: ownerLit,
    } = quoted

    log(
      `Applying database roles [${phase}] (app role '${appRole}', owner '${owner}', ` +
        `login ${appPassword ? 'configured' : 'not configured — APP_DATABASE_URL unset'})`
    )

    // A role-wide setting (database 0 in pg_db_role_setting), written only when it differs.
    const roleSetting = (name: string, value: string): [string, string] => [
      name,
      `DO $do$ BEGIN
         IF NOT EXISTS (
           SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
           WHERE r.rolname = ${roleLit} AND s.setdatabase = 0
             AND '${name}=${value}' = ANY (s.setconfig)
         ) THEN
           ALTER ROLE ${role} SET ${name} = '${value}';
         END IF;
       END $do$`,
    ]

    // null: nothing to write — the step is still listed, so the output is the same every run.
    const statements: [label: string, sql: string | null][] = []

    if (wantsRole) {
      statements.push(
        [
          'create role',
          `DO $do$ BEGIN
             IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${roleLit}) THEN
               CREATE ROLE ${role} NOLOGIN;
             END IF;
           -- Another run created it between the check and the CREATE: 42710, or 23505 when the
           -- two inserts met on pg_authid's unique index.
           EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
           END $do$`,
        ],
        [
          // Only switch OFF what is on. On Postgres 16+ only a role that HAS CREATEDB may change
          // CREATEDB at all — even to NOCREATEDB — so an owner without it (a least-privilege
          // migration role, e.g. a managed platform's `migrator`) failed here on a role CREATE ROLE had just
          // made without either attribute. The post-check below still proves the result.
          'role attributes',
          `DO $do$ BEGIN
             IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${roleLit} AND rolcreatedb) THEN
               ALTER ROLE ${role} NOCREATEDB;
             END IF;
             IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${roleLit} AND rolcreaterole) THEN
               ALTER ROLE ${role} NOCREATEROLE;
             END IF;
           END $do$`,
        ],
        [
          // Only a superuser may name SUPERUSER / BYPASSRLS / REPLICATION, even to turn them off —
          // Neon's owner is not one, and would fail with "permission denied to alter role". A
          // non-superuser cannot have granted them either, and CREATE ROLE defaults them off; the
          // post-check below still proves rolsuper/rolbypassrls are false either way. Written only
          // when one is on: an unconditional ALTER ROLE rewrites the shared pg_authid row.
          'superuser-only role attributes',
          `DO $do$ BEGIN
             IF current_setting('is_superuser') = 'on' AND EXISTS (
               SELECT 1 FROM pg_roles WHERE rolname = ${roleLit}
                 AND (rolsuper OR rolbypassrls OR rolreplication)
             ) THEN
               ALTER ROLE ${role} NOSUPERUSER NOBYPASSRLS NOREPLICATION;
             END IF;
           END $do$`,
        ],
        [
          // The Worker logs in as the owner and steps DOWN to this role for each statement it runs
          // for an organisation (`db/client.ts`), so the owner must be allowed to. A superuser
          // already is; a creator with CREATEROLE holds the admin option that lets it grant this
          // (Postgres 16+), but not the right itself. INHERIT FALSE: the owner gains nothing else;
          // 15 and older have no such option, and know the right as plain membership. EXECUTE keeps
          // the newer grammar out of an older server's sight. Refused, it is reported below.
          'let the owner switch to it',
          `DO $do$ BEGIN
             IF current_setting('server_version_num')::int >= 160000 THEN
               IF NOT pg_has_role(${ownerLit}, ${roleLit}, 'SET') THEN
                 EXECUTE format('GRANT %I TO %I WITH INHERIT FALSE, SET TRUE', ${roleLit}, ${ownerLit});
               END IF;
             ELSIF NOT pg_has_role(${ownerLit}, ${roleLit}, 'MEMBER') THEN
               GRANT ${role} TO ${ownerIdent};
             END IF;
           EXCEPTION WHEN insufficient_privilege THEN NULL;
           END $do$`,
        ],
        roleSetting('statement_timeout', '30s'),
        roleSetting('idle_in_transaction_session_timeout', '15s'),
        roleSetting('lock_timeout', '5s'),
        ['schema usage', `GRANT USAGE ON SCHEMA public TO ${role}`],
        [
          'default table privileges',
          `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerIdent} IN SCHEMA public
             GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`,
        ],
        [
          'default sequence privileges',
          `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerIdent} IN SCHEMA public
             GRANT USAGE, SELECT ON SEQUENCES TO ${role}`,
        ]
      )
      // Only ever ADDS login (see header). Skipped when APP_DATABASE_URL already logs in: the
      // SCRAM salt is random, so re-setting the same password would rewrite pg_authid every run.
      if (appPassword) {
        statements.push([
          'role login credential',
          loginWorks ? null : `ALTER ROLE ${role} LOGIN PASSWORD ${quoted.password_lit}`,
        ])
      }
    }

    let revoked: string[] = []
    if (wantsGrants) {
      const revokeTargets = await sql.query<{ ident: string; name: string }>(
        `SELECT quote_ident(table_name::text) AS ident, table_name::text AS name
         FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name::text = ANY($1::text[])
         ORDER BY table_name`,
        [[...RLS_REVOKED_TABLES]]
      )
      const [counted] = await sql.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM information_schema.tables
         WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
      )
      const publicTables = counted?.count ?? 0

      statements.push(
        [
          'table grants',
          `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`,
        ],
        ['sequence grants', `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`]
      )

      // AFTER the blanket grant, same transaction: the grant re-adds DML on every table, so
      // the revoke has to be the last word.
      if (revokeTargets.length > 0) {
        revoked = revokeTargets.map(r => r.name)
        statements.push([
          'revoke infrastructure tables',
          `REVOKE ALL ON ${revokeTargets.map(r => r.ident).join(', ')} FROM ${role}`,
        ])
      } else if (phase === 'grants' && publicTables > 0) {
        // Tables exist but none of the infrastructure tables do: wrong database, or migrations
        // did not run. The REVOKE silently did nothing — exactly what this phase exists to
        // prevent — so say so rather than reporting success.
        throw new Error(
          `None of the REVOKEd infrastructure tables (${RLS_REVOKED_TABLES.join(', ')}) exist ` +
            `although 'public' has ${publicTables} table(s). Run --phase=grants AFTER migrations.`
        )
      } else if (phase === 'grants') {
        log('   (no tables in public yet — nothing to REVOKE; expected before Phase 1 migrations)')
      }
    }

    // The legacy rename (header), quoted by Postgres like every other identifier here. Only for a
    // replanted app's role phase: without `legacyRole` not one statement differs.
    let legacyNames: Parameters<typeof renameLegacyRole>[1] | undefined
    if (wantsRole && legacyRole !== undefined) {
      const [legacyQuoted] = await sql.query<{ legacy_ident: string }>(
        'SELECT quote_ident($1::text) AS legacy_ident',
        [legacyRole]
      )
      if (!legacyQuoted) throw new Error('Failed to quote the legacy role')
      legacyNames = {
        legacy: legacyRole,
        role: appRole,
        legacyIdent: legacyQuoted.legacy_ident,
        roleIdent: role,
        owner,
      }
    }
    let legacy: LegacyRoleReport | undefined

    // Retried whole on a conflict with a concurrent run (header): the next try re-reads the
    // catalog, finds what the other run wrote, and skips it.
    for (let attempt = 1; ; attempt++) {
      try {
        await sql.transaction(async query => {
          if (legacyNames) legacy = await renameLegacyRole(query, legacyNames, appPassword !== null)
          for (const [, statement] of statements) if (statement) await query(statement)
        })
        break
      } catch (error) {
        // Two renames at once: the loser's ALTER ROLE can find the old name already gone (42704).
        const raced = legacyNames !== undefined && pgErrorCode(error) === '42704'
        if (attempt < CONFLICT_ATTEMPTS && (isCatalogConflict(error) || raced)) {
          await new Promise(resolve => setTimeout(resolve, 20 * attempt + Math.random() * 50))
          continue
        }
        if (legacyNames && pgErrorCode(error) === '42501') {
          throw new Error(
            `Renaming '${legacyRole}' to '${appRole}' was refused: '${owner}' needs CREATEROLE and ` +
              `ADMIN OPTION on '${legacyRole}' (Postgres 16+; its creator has it). A superuser can ` +
              `run it instead: ALTER ROLE ${legacyNames.legacyIdent} RENAME TO ${role}; then migrate again.`,
            { cause: error }
          )
        }
        throw error
      }
    }
    const legacyReport = legacy as LegacyRoleReport | undefined
    if (legacyReport) {
      log(
        `   ${legacyReport.outcome === 'both' ? '!' : '•'} rename legacy role: ${legacyReport.line}`
      )
    }
    for (const [label] of statements) log(`   • ${label}`)

    const [attrs] = await sql.query<{
      rolsuper: boolean
      rolbypassrls: boolean
      rolcreatedb: boolean
      rolcreaterole: boolean
    }>(
      'SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = $1',
      [appRole]
    )
    if (!attrs || attrs.rolsuper || attrs.rolbypassrls) {
      throw new Error(
        `Role '${appRole}' would bypass RLS (rolsuper=${attrs?.rolsuper}, rolbypassrls=${attrs?.rolbypassrls})`
      )
    }
    if (wantsRole && (attrs.rolcreatedb || attrs.rolcreaterole)) {
      throw new Error(
        `Role '${appRole}' kept CREATEDB/CREATEROLE (rolcreatedb=${attrs.rolcreatedb}, rolcreaterole=${attrs.rolcreaterole})`
      )
    }

    if (wantsRole) {
      const [may] = await sql.query<{ switch: boolean }>(
        `SELECT CASE WHEN current_setting('server_version_num')::int >= 160000
                     THEN pg_has_role($1::text, $2::text, 'SET')
                     ELSE pg_has_role($1::text, $2::text, 'MEMBER') END AS switch`,
        [owner, appRole]
      )
      if (!may?.switch) {
        const problem =
          `'${owner}' may not switch to '${appRole}', which row-level security needs ` +
          `(TENANT_SCOPE_MODE=enforce, docs/RLS.md), and may not grant itself that. A superuser, or ` +
          `the role that created '${appRole}', runs: GRANT ${appRole} TO ${ownerIdent}; then migrate again.`
        if (options.enforced) throw new Error(problem)
        console.warn(`! ${problem}`)
      }
    }

    log(
      `Role '${appRole}' ready [${phase}] (nosuperuser, nobypassrls` +
        `${appPassword ? '' : ', nologin — the Worker switches to it for each organisation'})`
    )
    return {
      loginConfigured: appPassword !== null,
      revoked,
      ...(legacyReport ? { legacy: legacyReport } : {}),
    }
  } finally {
    await sql.end()
  }
}

/** `--phase=role|grants|all` (default `all`). */
function parsePhaseArg(argv: string[]): DbRolesPhase {
  const arg = argv.find(value => value.startsWith('--phase'))
  if (!arg) return 'all'
  const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : ''
  if (value === 'role' || value === 'grants' || value === 'all') return value
  throw new Error(`Unknown --phase '${value}' (expected role, grants or all)`)
}

/**
 * The legacy role `.rocketflare.json` at `root` names (`replanted.legacyRole`), or undefined for
 * an app that was never replanted, or a checkout with no such file. A record that is not well
 * formed throws: the role phase refuses it rather than guess.
 */
export function legacyRoleFromManifest(root: string): string | undefined {
  const manifest = readKitManifest(root)
  if (manifest === null) return undefined
  const unreadable = kitManifestProblem(manifest)
  if (unreadable) throw new Error(unreadable)
  const { replanted, problems } = readReplanted(manifest)
  if (problems.length > 0) {
    throw new Error(
      `.rocketflare.json \`replanted\` is not well formed:\n  ${problems.join('\n  ')}`
    )
  }
  return replanted?.legacyRole
}

/** Whether either of the app's tomls has row-level security on (`tenantScopeMode`). */
export function enforcedByToml(root: string): boolean {
  return ['wrangler.toml', 'wrangler.staging.toml'].some(name => {
    const file = path.join(root, 'apps/web', name)
    if (!existsSync(file)) return false
    const text = readFileSync(file, 'utf8')
    return (
      tenantScopeMode({
        TENANT_SCOPE_MODE: readTomlString(text, 'TENANT_SCOPE_MODE'),
        TENANCY_MODE: readTomlString(text, 'TENANCY_MODE'),
      }) === 'enforce'
    )
  })
}

/**
 * `pnpm db:roles` (`bin/db-roles.ts`): the phase `--phase=` names, applied; exits the process.
 * `root` is the repository's, whose `.rocketflare.json` may name a legacy role.
 */
export async function dbRolesCli(options: { root?: string } = {}): Promise<never> {
  try {
    const legacyRole = options.root ? legacyRoleFromManifest(options.root) : undefined
    const enforced = options.root ? enforcedByToml(options.root) : false
    await applyDbRoles({
      phase: parsePhaseArg(process.argv.slice(2)),
      enforced,
      ...(legacyRole ? { legacyRole } : {}),
    })
  } catch (error) {
    console.error('Database role setup failed:', error)
    process.exit(1)
  }
  // Exit explicitly (see migrate.ts): a closed database WebSocket may never release the process.
  process.exit(0)
}
