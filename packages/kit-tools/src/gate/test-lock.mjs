/**
 * One heavy test run at a time on the shared test servers. Every checkout of the kit publishes its
 * test Postgres and Neon proxy on the same ports (:5433 / :4433 unless its compose file moved
 * them), so two full runs from two checkouts share one Postgres and one proxy: each slows the
 * other into hook and test time limits, and the failures force more full runs. `pnpm test` (when
 * it uses the servers), the gate's test step through it, and `pnpm ci:local` take this lock;
 * the second waits, naming who holds it.
 *
 * The lock is a file in the OS temp folder, keyed by the test Postgres port (a copy that moved
 * its ports has its own lock), created with `wx` so only one process wins, holding the holder's
 * pid, checkout, command and a random token. A holder whose pid is dead is stale and is taken
 * over. The token is exported as `RF_TEST_LOCK_TOKEN`, so a holder's children (ci:local's jobs,
 * the gate's `pnpm test`) pass through instead of waiting on their own parent.
 * `RF_TEST_LOCK=off` skips the lock; `--no-wait` fails at once when it is held.
 * (`packages/kit-tools/tests/config/test-lock.test.ts`)
 */
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  linkSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

export const LOCK_TOKEN_ENV = 'RF_TEST_LOCK_TOKEN'
export const LOCK_SWITCH_ENV = 'RF_TEST_LOCK'

/** The lock file for the test servers on `port`. */
export function lockFile(port, dir = tmpdir()) {
  return path.join(dir, `rocketflare-test-servers-${port}.lock`)
}

/** Whether a process with `pid` exists (EPERM: it does, as another user's). */
export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return /** @type {NodeJS.ErrnoException} */ (err).code === 'EPERM'
  }
}

/** The holder written in `file`, or null when there is none or it cannot be read. */
export function readHolder(file) {
  try {
    const holder = JSON.parse(readFileSync(file, 'utf8'))
    return holder && typeof holder === 'object' ? holder : null
  } catch {
    return null
  }
}

/**
 * One attempt. `{ acquired }` (this process now holds it), `{ reentrant }` (an ancestor holds it:
 * its token is ours), or `{ held }` with the live holder.
 * @param {string} file
 * @param {{ pid: number, checkout: string, command: string, token: string, since?: string }} me
 * @param {{ inherited?: string, alive?: (pid: number) => boolean }} [options]
 */
export function tryAcquire(file, me, { inherited, alive = isAlive } = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    let fd
    try {
      fd = openSync(file, 'wx', 0o644)
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'EEXIST') throw err
      const holder = readHolder(file)
      if (holder && inherited && holder.token === inherited) return { reentrant: holder }
      // Unreadable: another process is between `open` and `write`; treat it as held this round.
      if (!holder) return { held: { pid: 0, checkout: '?', command: '?', since: '?' } }
      if (alive(holder.pid)) return { held: holder }
      takeOverStale(file, holder)
      continue
    }
    try {
      writeSync(fd, JSON.stringify({ ...me, since: me.since ?? new Date().toISOString() }))
    } finally {
      closeSync(fd)
    }
    return { acquired: true }
  }
  return { held: readHolder(file) ?? { pid: 0, checkout: '?', command: '?', since: '?' } }
}

/**
 * Remove a dead holder's file. Renamed aside first, so of two waiters taking over the same stale
 * lock only one removes it; if what was renamed is not the dead holder (a third process took it
 * over and acquired in between), it is put back.
 */
function takeOverStale(file, dead) {
  const aside = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`
  try {
    renameSync(file, aside)
  } catch {
    return
  }
  const moved = readHolder(aside)
  if (moved && moved.token !== dead.token) {
    try {
      linkSync(aside, file)
    } catch {}
  }
  try {
    unlinkSync(aside)
  } catch {}
}

/** Remove `file` if `token` still holds it. */
export function release(file, token) {
  if (readHolder(file)?.token !== token) return false
  try {
    unlinkSync(file)
    return true
  } catch {
    return false
  }
}

/** `pid 123, \`pnpm test\` in /path since 10:32 (4 min)` */
export function describeHolder(holder, now = Date.now()) {
  const since = Date.parse(holder.since)
  const age = Number.isFinite(since)
    ? `, ${Math.max(0, Math.round((now - since) / 60_000))} min`
    : ''
  const at = Number.isFinite(since) ? new Date(since).toTimeString().slice(0, 5) : '?'
  return `pid ${holder.pid}, \`${holder.command}\` in ${holder.checkout} (since ${at}${age})`
}

/**
 * Take the lock, waiting while a live holder has it. Resolves to `{ token, release }` (release is
 * a no-op when the lock was skipped or inherited), or `{ error }` under `wait: false`.
 * Sets `RF_TEST_LOCK_TOKEN` in `env` once held, so children inherit it.
 * @param {{
 *   file: string, checkout: string, command: string,
 *   wait?: boolean, env?: Record<string, string | undefined>,
 *   log?: (line: string) => void, pollMs?: number, alive?: (pid: number) => boolean,
 * }} options
 */
export async function acquireTestLock({
  file,
  checkout,
  command,
  wait = true,
  env = process.env,
  log = line => console.log(line),
  pollMs = 2000,
  alive = isAlive,
}) {
  const none = { token: null, release: () => {}, skipped: true }
  if (env[LOCK_SWITCH_ENV] === 'off') return none
  const token = randomBytes(12).toString('hex')
  const me = { pid: process.pid, checkout, command, token }
  const started = Date.now()
  let lastSaid = 0
  for (;;) {
    const r = tryAcquire(file, me, { inherited: env[LOCK_TOKEN_ENV], alive })
    if ('reentrant' in r) return { ...none, skipped: false, reentrant: true }
    if ('acquired' in r) {
      env[LOCK_TOKEN_ENV] = token
      const done = () => release(file, token)
      process.once('exit', done)
      if (Date.now() - started > pollMs) {
        log(`· test servers: lock taken after ${Math.round((Date.now() - started) / 1000)}s`)
      }
      return {
        token,
        skipped: false,
        release: () => {
          process.removeListener('exit', done)
          done()
        },
      }
    }
    const who = describeHolder(r.held)
    if (!wait) {
      return {
        error:
          `the test servers are busy: ${who}. Wait for it, or ${LOCK_SWITCH_ENV}=off to run ` +
          'alongside (slower for both, and time limits may fail)',
      }
    }
    if (lastSaid === 0) {
      log(
        `· waiting for the test servers: ${who} holds them (${file}). ` +
          `--no-wait fails instead; ${LOCK_SWITCH_ENV}=off runs alongside.`
      )
      lastSaid = Date.now()
    } else if (Date.now() - lastSaid >= 60_000) {
      log(`· still waiting (${Math.round((Date.now() - started) / 60_000)} min): ${who}`)
      lastSaid = Date.now()
    }
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
}
