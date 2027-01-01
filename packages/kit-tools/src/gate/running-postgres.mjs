/**
 * The test Postgres `pnpm test` finds already running: a container of this checkout's or another's,
 * or a server someone started without Docker. `packages/kit-tools/bin/test.mjs` asks here before it makes any Docker
 * call, and starts the compose file's only when nothing answers.
 *
 * The suite needs no more of the server than `serverProblems` lists: its global setup makes each
 * checkout's databases, the extensions and the app role (`ensureTestDatabase` in the test kit).
 */

/** What the kit needs of any Postgres: the version it is developed on, and its extensions. */
export const MIN_SERVER = 17
export const EXTENSIONS = Object.freeze(['vector', 'pg_trgm'])
/** What `docker-compose.test.yml` sets: at Postgres's own 100 the suite ran out now and then. */
const ENOUGH_CONNECTIONS = 300

const FACTS_SQL = `
  SELECT current_setting('server_version_num')::int / 10000 AS version,
         current_setting('max_connections')::int AS connections,
         ARRAY(SELECT name::text FROM pg_available_extensions) AS extensions,
         (SELECT rolsuper OR (rolcreatedb AND rolcreaterole)
            FROM pg_roles WHERE rolname = current_user) AS creates`

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** Whether `url`'s host is this machine; false for one that does not parse. */
export function isLocalUrl(url) {
  return URL.canParse(url) && LOCAL_HOSTS.has(new URL(url).hostname)
}

/** What a server lacks for the suite, one phrase each; empty when it will do. */
export function serverProblems({ version, extensions, creates }) {
  const problems = []
  if (version < MIN_SERVER)
    problems.push(`it is Postgres ${version}, and the kit needs ${MIN_SERVER} or later`)
  for (const name of EXTENSIONS)
    if (!extensions.includes(name)) problems.push(`the ${name} extension is not installed on it`)
  if (!creates) problems.push('its user may not create databases and roles')
  return problems
}

/** What to know about a server that will do, or null. */
export function serverNote({ connections }) {
  return connections < ENOUGH_CONNECTIONS
    ? `its max_connections is ${connections}; "too many clients" in a test means it needs ${ENOUGH_CONNECTIONS}, or a lower TEST_MAX_WORKERS`
    : null
}

/** What a failed connection says: nothing is there, the server refuses us, or try again. */
export function failureKind(error) {
  const code = String(error?.code ?? '')
  if (code === 'ECONNREFUSED') return 'absent'
  // Class 28: the user or password. 3D000: no `postgres` database to ask in.
  if (/^28/.test(code) || code === '3D000') return 'refused'
  return 'unready'
}

/** The facts of the server at `url`, asked in its `postgres` database, which the suite needs too. */
async function readFacts(url) {
  const { default: postgres } = await import('postgres')
  const admin = new URL(url)
  admin.pathname = '/postgres'
  const sql = postgres(admin.toString(), { max: 1, connect_timeout: 3, onnotice: () => {} })
  try {
    return (await sql.unsafe(FACTS_SQL))[0]
  } finally {
    await sql.end({ timeout: 1 }).catch(() => {})
  }
}

/**
 * Whether a server the suite can use answers at `url`. One that is still starting, or a port that
 * takes the connection and says nothing, is asked again until `patienceMs` has passed.
 * @param {string} url
 * @param {{ facts?: (url: string) => Promise<any>, patienceMs?: number, retryMs?: number }} [options]
 * @returns {Promise<{ absent: true } | { server: string, note: string | null } | { problem: string }>}
 */
export async function runningPostgres(
  url,
  { facts = readFacts, patienceMs = 15_000, retryMs = 500 } = {}
) {
  const { hostname, port, username } = new URL(url)
  const at = `${hostname}:${port || 5432}`
  const until = Date.now() + patienceMs
  for (;;) {
    try {
      const found = await facts(url)
      const problems = serverProblems(found)
      if (problems.length)
        return { problem: `the server at ${at} will not do: ${problems.join('; ')}` }
      return { server: `Postgres ${found.version} at ${at}`, note: serverNote(found) }
    } catch (error) {
      const kind = failureKind(error)
      if (kind === 'absent') return { absent: true }
      const said = error?.code ?? error?.message ?? error
      if (kind === 'refused') {
        return {
          problem: `the server at ${at} refuses ${decodeURIComponent(username)} (${said}), so it is probably another app's`,
        }
      }
      if (Date.now() >= until)
        return { problem: `${at} is taken, but no Postgres answers there (${said})` }
      await new Promise(resolve => setTimeout(resolve, retryMs))
    }
  }
}
