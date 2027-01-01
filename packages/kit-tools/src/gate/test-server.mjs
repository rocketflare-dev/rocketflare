/**
 * The test Postgres a run uses: the one that already answers where `.env.test` connects, whoever started
 * it, or else the compose file's, started with Docker. `pnpm test` and `pnpm test:db:up` both ask here, so
 * a machine without Docker needs only a Postgres of its own.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  COMPOSE_FILE,
  envTestDatabasePort,
  TARGET_HINT,
  testPorts,
  WEB_DIR,
} from './internal/test-plan.mjs'
import { isLocalUrl, runningPostgres } from './running-postgres.mjs'
import { envTestDatabaseUrl } from './test-db.mjs'

const textOf = file => (existsSync(file) ? readFileSync(file, 'utf8') : '')

/**
 * The URL the suite connects to when its database is on this machine, else null: a `DATABASE_URL`
 * already exported wins over `.env.test`'s, as dotenv has it, and a remote one is the suite's to
 * refuse (`checkTestDatabaseEnv`), never this file's to open.
 */
export function localTestUrl(envTestText, env = process.env) {
  const url = env.DATABASE_URL || envTestDatabaseUrl(envTestText, env)
  return url && isLocalUrl(url) ? url : null
}

/**
 * Starts the compose file's Postgres, which is never torn down: the next run finds it running.
 * Answers what is wrong, or null.
 */
function startWithDocker(root, envTestText) {
  // The suite connects where `.env.test` says; the runner starts what the compose file says. When
  // they disagree, the database comes up on one port and every test waits on the other, failing
  // as "Database not ready after 15 attempts" with nothing naming the cause.
  const published = testPorts(textOf(path.join(root, COMPOSE_FILE))).postgres
  const envPort = envTestDatabasePort(envTestText)
  if (envPort !== null && envPort !== published) {
    return (
      `${WEB_DIR}/.env.test connects to :${envPort}, but ${COMPOSE_FILE} publishes the test ` +
      `Postgres on :${published}. Make them the same port (DATABASE_URL and APP_DATABASE_URL).`
    )
  }
  if (spawnSync('docker', ['info'], { cwd: root, stdio: 'ignore' }).status !== 0) {
    return `no test Postgres is running, and Docker is not there to start one. ${TARGET_HINT}`
  }
  // `--wait` blocks until the health check passes.
  const up = ['compose', '-f', COMPOSE_FILE, 'up', '-d', '--wait']
  if (spawnSync('docker', up, { cwd: root, stdio: 'inherit' }).status !== 0) {
    return 'the test database did not start (docker compose up failed above)'
  }
  return null
}

/**
 * Finds the test Postgres, or starts it. `lines` is what to print about one that was found.
 * @param {string} root the checkout
 * @returns {Promise<{ lines: string[] } | { problem: string }>}
 */
export async function openTestPostgres(root) {
  const envTestText = textOf(path.join(root, WEB_DIR, '.env.test'))
  const url = localTestUrl(envTestText)
  const found = url ? await runningPostgres(url) : { absent: true }
  if ('problem' in found) {
    return {
      problem:
        `${found.problem}. Stop it, and the runner starts the right one with Docker; or point ` +
        `DATABASE_URL and APP_DATABASE_URL in ${WEB_DIR}/.env.test at another.`,
    }
  }
  if ('absent' in found) {
    const problem = startWithDocker(root, envTestText)
    return problem ? { problem } : { lines: [] }
  }
  return {
    lines: [`test server: ${found.server}, already running`, ...(found.note ? [found.note] : [])],
  }
}
