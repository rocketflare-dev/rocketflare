/**
 * Which service hosts the deployed database, and what `pnpm provision` may assume of it.
 *
 * - `neon`: provisioning creates the project and its branches (`./neon.ts`). Either driver.
 * - `url`: any other Postgres. The person makes the databases and puts one DIRECT connection string
 *   per environment in the token file (`URL_TOKENS`). Always the `postgres` driver, over Hyperdrive.
 *
 * Pure: the reading and the connecting are `bin/provision.ts`'s.
 */
import { ProvisionError } from './config'
import type { DatabaseDriver } from './patch-toml'

type EnvName = 'staging' | 'production'

export const DATABASE_HOSTS = ['neon', 'url'] as const
export type DatabaseHost = (typeof DATABASE_HOSTS)[number]

/** The token holding each environment's connection string under `url`. */
export const URL_TOKENS: Record<EnvName, string> = {
  staging: 'PROVISION_DATABASE_URL_STAGING',
  production: 'PROVISION_DATABASE_URL_PRODUCTION',
}

export function parseDatabaseHost(value: string): DatabaseHost {
  if ((DATABASE_HOSTS as readonly string[]).includes(value)) return value as DatabaseHost
  throw new ProvisionError(`--database must be ${DATABASE_HOSTS.join(' or ')}`, 2)
}

/**
 * The flag, then the last run's answer, then what the checkout shows. It never guesses `neon` for
 * an app that already has a Hyperdrive config: that database may be anywhere, and guessing would
 * create a Neon project beside it and point CI's migrations there.
 */
export function chooseDatabaseHost(input: {
  flag?: DatabaseHost
  cached?: DatabaseHost
  /** An older cache, from before the host was recorded, that holds a Neon project. */
  neonProject: boolean
  /** Any `URL_TOKENS` value is set. */
  urlSet: boolean
  /** Either toml holds a real Hyperdrive id. */
  hyperdrive: boolean
}): DatabaseHost {
  const known = input.flag ?? input.cached
  if (known) return known
  if (input.neonProject && !input.urlSet) return 'neon'
  if (input.urlSet && !input.neonProject) return 'url'
  if (!input.urlSet && !input.hyperdrive) return 'neon'
  const why = input.urlSet
    ? `${Object.values(URL_TOKENS).join(' or ')} is set, and this app was provisioned on Neon`
    : 'the tomls already name a Hyperdrive config, and nothing here says where its database is'
  throw new ProvisionError(
    `which database host? ${why}. Pass --database neon, or --database url for any other Postgres (remembered after that)`,
    2
  )
}

/** The driver for a host: `url` is reached over Hyperdrive only. */
export function driverForHost(
  host: DatabaseHost,
  toml: DatabaseDriver,
  flag?: DatabaseDriver
): DatabaseDriver {
  if (host === 'neon') return flag ?? toml
  if (flag === 'neon')
    throw new ProvisionError(
      '--driver neon reaches only Neon: use --driver postgres, or --database neon',
      2
    )
  return 'postgres'
}

/** Query parameters only libpq understands: postgres.js would send them to the server, which refuses. */
const CLIENT_ONLY_PARAMS = ['sslrootcert', 'channel_binding']

/**
 * A person's connection string, checked and made fit for every tool that reads it. Messages name
 * the token, never the value.
 */
export function readDirectUrl(name: string, value: string): string {
  const refuse = (why: string): never => {
    throw new ProvisionError(`${name} ${why}`, 2)
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return refuse(
      'is not a connection string (a special character in the password must be escaped)'
    )
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) refuse('must start with postgresql://')
  if (!url.username || !url.password) refuse('must hold a username and a password')
  if (url.pathname.length < 2) refuse('must name a database')
  // Hyperdrive is the pooler, and a migration needs a session of its own. Supabase's and
  // PgBouncer's transaction ports; Neon's `-pooler` host.
  if (['6432', '6543'].includes(url.port) || /-pooler\./.test(url.hostname))
    refuse("points at a transaction pooler: use the database's direct host and port")
  if (!/^(require|verify-ca|verify-full)$/.test(url.searchParams.get('sslmode') ?? ''))
    refuse('must end with ?sslmode=require')
  for (const param of CLIENT_ONLY_PARAMS) url.searchParams.delete(param)
  return url.toString()
}

/** One database behind both environments: staging's tests and migrations would run on production. */
export function sameDatabase(a: string, b: string): boolean {
  const key = (value: string) => {
    const { hostname, port, pathname, username } = new URL(value)
    // The username too: some hosts route to a branch by it (`postgres.<branch id>`).
    const branch = username.includes('.') ? username.slice(username.lastIndexOf('.')) : ''
    return `${hostname}:${port || '5432'}${pathname}${branch}`
  }
  return key(a) === key(b)
}

/** The oldest server the kit supports: the version it is developed and tested on. */
const MIN_SERVER = 17
const EXTENSIONS = ['vector', 'pg_trgm'] as const

export interface DatabaseFacts {
  version: number
  extensions: string[]
  /** May create a role, or the app's exists already. */
  roles: boolean
  /** May create in the database. */
  create: boolean
}

/** One row of {@link DatabaseFacts}; `$1` is the app role's name. */
export const DATABASE_FACTS_SQL = `
  SELECT current_setting('server_version_num')::int / 10000 AS version,
         ARRAY(SELECT name::text FROM pg_available_extensions
               WHERE name IN ('vector', 'pg_trgm')) AS extensions,
         EXISTS (SELECT 1 FROM pg_roles
                 WHERE (rolname = current_user AND (rolsuper OR rolcreaterole))
                    OR rolname = $1::text) AS roles,
         has_database_privilege(current_database(), 'CREATE') AS "create"`

/** What this database lacks for the kit, one line each; empty when it will do. */
export function databaseProblems(facts: DatabaseFacts): string[] {
  const problems: string[] = []
  if (facts.version < MIN_SERVER)
    problems.push(`Postgres ${facts.version}: the kit needs ${MIN_SERVER} or later`)
  for (const name of EXTENSIONS)
    if (!facts.extensions.includes(name)) problems.push(`the ${name} extension is not available`)
  if (!facts.roles)
    problems.push('its user may not create roles, which row-level security needs (docs/RLS.md)')
  if (!facts.create) problems.push('its user may not create objects in the database')
  return problems
}
