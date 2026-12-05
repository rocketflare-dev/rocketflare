/**
 * One lock for every command that writes this checkout's tree: `plugin add|upgrade|remove|convert`
 * with `--apply`, `kit:upgrade --apply`, `kit:own --apply` and the rename. Each checks a clean tree
 * before its first write, which two of them started together both pass; the lock is what stops the
 * second. A plan (no `--apply`) writes nothing and takes none.
 *
 * The lock is a file under the git-ignored `.upgrade/` (`tree.lock`): the holder's pid, its command
 * and when it started, created atomically (`wx`). A second command refuses, naming the first. A
 * lock whose pid is gone (the holder was killed, or the machine restarted) is taken over with a
 * line saying so. The holder deletes it on exit and on SIGINT, SIGTERM or SIGHUP; a SIGKILL leaves
 * it, and the next command takes it over as stale.
 *
 * A command a holder runs as a child (`plugin add` running `kit:own`, a rename running a plugin
 * command) is the same run: the holder's pid is in the environment (`RF_TREE_LOCK_PID`), and a
 * child finding the lock held by that pid goes on without taking it.
 *
 * A handful of synchronous file operations: no measurable time on a command.
 */
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs'
import path from 'node:path'

/** Where the lock lives, relative to the checkout's root. */
export const TREE_LOCK_FILE = '.upgrade/tree.lock'

/** The environment variable a holder sets, so its children know the lock is theirs. */
export const TREE_LOCK_ENV = 'RF_TREE_LOCK_PID'

/** A second command, refused: `message` names the first. */
export class TreeLockBusy extends Error {
  constructor(message, holder) {
    super(message)
    this.name = 'TreeLockBusy'
    this.holder = holder
  }
}

/** Whether a process with this pid is running (one we may not signal still is). */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

/** The lock's holder, or null when there is no lock (or it is not one this module wrote). */
export function readTreeLock(root) {
  try {
    const held = JSON.parse(readFileSync(path.join(root, TREE_LOCK_FILE), 'utf8'))
    return Number.isInteger(held?.pid) ? held : null
  } catch {
    return null
  }
}

/** The holder as a person reads it: its command, pid and start. */
export const describeHolder = held =>
  `\`${held.command ?? 'an unnamed command'}\` (pid ${held.pid}, started ${held.startedAt ?? 'at an unknown time'})`

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * Take the lock for `command` (the words a person typed, `pnpm plugin add analytics --apply`), or
 * throw {@link TreeLockBusy}. Returns `release`, which is also run on exit and on a signal; calling
 * it twice is harmless, and it never deletes a lock another process holds.
 *
 * `say` receives the line printed when a stale lock is taken over.
 */
export function takeTreeLock(
  root,
  command,
  { say = line => process.stderr.write(`${line}\n`), env = process.env } = {}
) {
  const file = path.join(root, TREE_LOCK_FILE)
  const inherited = Number(env[TREE_LOCK_ENV])
  const held = readTreeLock(root)
  if (held && held.pid === inherited && pidAlive(held.pid)) return () => {}
  mkdirSync(path.dirname(file), { recursive: true })
  const record = { pid: process.pid, command, startedAt: new Date().toISOString() }
  for (let attempt = 0; ; attempt++) {
    let fd
    try {
      fd = openSync(file, 'wx')
    } catch (err) {
      if (err?.code !== 'EEXIST' || attempt > 0) throw err
      const current = readTreeLock(root)
      if (current && pidAlive(current.pid)) {
        throw new TreeLockBusy(
          `error: another command is writing this checkout: ${describeHolder(current)}. ` +
            `Wait for it to finish and run this again. If no such process is running, delete ${TREE_LOCK_FILE}.`,
          current
        )
      }
      say(
        current
          ? `note: took over the lock ${describeHolder(current)} left in ${TREE_LOCK_FILE}: that process is gone.`
          : `note: took over ${TREE_LOCK_FILE}, which names no process.`
      )
      unlinkSync(file)
      continue
    }
    writeSync(fd, `${JSON.stringify(record)}\n`)
    closeSync(fd)
    break
  }
  env[TREE_LOCK_ENV] = String(process.pid)

  let released = false
  const release = () => {
    if (released) return
    released = true
    process.off('exit', release)
    for (const signal of SIGNALS) process.off(signal, onSignal)
    if (env[TREE_LOCK_ENV] === String(process.pid)) delete env[TREE_LOCK_ENV]
    if (readTreeLock(root)?.pid === process.pid) {
      try {
        unlinkSync(file)
      } catch {}
    }
  }
  /** Released, then the signal's usual end: the exit code a shell reports for it. */
  function onSignal(signal) {
    release()
    process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }[signal] ?? 0))
  }
  process.on('exit', release)
  for (const signal of SIGNALS) process.on(signal, onSignal)
  return release
}
