/**
 * Which test database a replant's test run reaches, said before it runs (`done`, `finish`).
 *
 * An app may publish its test database on a port taken from the environment, as Compose and
 * dotenv read `apps/web/.env.test` and `docker-compose.test.yml`: `localhost:${TEST_DB_PORT:-5435}`.
 * A shell that has not exported the variable then aims every run at the committed default, which on
 * the machine running the replant may be another app's server. So before a run, `done` and `finish`
 * print the host and port, and refuse when they come from a default because the variable is unset,
 * unless `--allow-default-port` says the default is meant. Kit repository only.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const ENV_TEST = 'apps/web/.env.test'
export const ALLOW_DEFAULT_PORT = 'allow-default-port'

const REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g

/** An unset or empty variable takes the default, as dotenv-expand and Compose do. */
function isSet(env, name) {
  return env[name] !== undefined && env[name] !== ''
}

function expand(text, env) {
  return text.replace(REF, (_, name, fallback) => (isSet(env, name) ? env[name] : (fallback ?? '')))
}

/**
 * The test database `.env.test`'s `DATABASE_URL` names: `{ host, port, defaulted }`, where
 * `defaulted` lists each variable of the host and port that is unset in `env` (`{ name, fallback }`,
 * `fallback` null when the reference has none). Null when the worktree has no `.env.test` or no
 * `DATABASE_URL` in it.
 * @param {string} wt
 * @param {Record<string, string | undefined>} [env]
 */
export function testDatabaseTarget(wt, env = process.env) {
  const file = path.join(wt, ENV_TEST)
  if (!existsSync(file)) return null
  const raw = /^DATABASE_URL=(\S+)/m.exec(readFileSync(file, 'utf8'))?.[1]
  if (!raw) return null
  // The authority, between `//` (after any userinfo) and the path.
  const authority = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/?#]*)/i.exec(raw)?.[1] ?? ''
  const defaulted = [...authority.matchAll(REF)]
    .filter(m => !isSet(env, m[1]))
    .map(m => ({ name: m[1], fallback: m[2] ?? null }))
  const resolved = expand(authority, env)
  const colon = resolved.lastIndexOf(':')
  const host = colon === -1 ? resolved : resolved.slice(0, colon)
  const port = colon === -1 ? '5432' : resolved.slice(colon + 1)
  return { host, port, defaulted }
}

/**
 * Before `command` runs the app's tests: `{ line, problem }`. `line` names the host and port (null
 * without `.env.test`); `problem` is the refusal, null when the run may go ahead.
 * @param {string} wt
 * @param {{ command: string, allowDefault?: boolean, env?: Record<string, string | undefined> }} options
 */
export function testPortCheck(wt, { command, allowDefault = false, env = process.env }) {
  const target = testDatabaseTarget(wt, env)
  if (!target) return { line: null, problem: null }
  const where = `${target.host}:${target.port}`
  const from = target.defaulted.length
    ? ` (the default: ${target.defaulted.map(d => d.name).join(', ')} not set)`
    : ''
  const line = `the test database: ${where}, from ${ENV_TEST}${from}`
  if (!target.defaulted.length || allowDefault) return { line, problem: null }
  const names = target.defaulted.map(d => d.name)
  const exports = names.map(n => `export ${n}=<port>`).join('; ')
  return {
    line,
    problem: `replant ${command}: ${ENV_TEST} takes the test database's address from ${names.join(', ')}, which this shell does not set, so the tests would run against the committed default, ${where}: on this machine that may be another server. Set it (${exports}) and check it before you run ${command} again, or pass --${ALLOW_DEFAULT_PORT} to use ${where} on purpose. Nothing was run.`,
  }
}
