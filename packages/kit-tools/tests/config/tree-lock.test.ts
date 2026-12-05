/**
 * The tree lock (`src/upgrade/tree-lock.mjs`): one command writing a checkout at a
 * time. Real processes: a holder in a child process, a second taker refused naming it, a stale
 * lock (its pid gone) taken over with a line, released on exit and on a signal, left by a SIGKILL
 * and taken over after it, and a holder's own child let through.
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  pidAlive,
  readTreeLock,
  TREE_LOCK_ENV,
  TREE_LOCK_FILE,
  TreeLockBusy,
  takeTreeLock,
} from '../../src/upgrade/tree-lock.mjs'

const MODULE = path.resolve(__dirname, '../../src/upgrade/tree-lock.mjs')

const roots: string[] = []
const children: ChildProcess[] = []
afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL')
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function checkout(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-tree-lock-'))
  roots.push(root)
  return root
}

/** A child process holding the lock for `command` until its stdin closes. */
async function holder(
  root: string,
  command = 'pnpm plugin add analytics --apply'
): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { takeTreeLock } from ${JSON.stringify(MODULE)}
       takeTreeLock(${JSON.stringify(root)}, ${JSON.stringify(command)})
       process.stdout.write('held\\n')
       process.stdin.resume()
       process.stdin.on('end', () => process.exit(0))`,
    ],
    { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, [TREE_LOCK_ENV]: '' } }
  )
  children.push(child)
  await new Promise<void>((resolve, reject) => {
    child.stdout?.on('data', d => String(d).includes('held') && resolve())
    child.on('exit', code => reject(new Error(`the holder exited (${code}) before it held`)))
  })
  return child
}

const exited = (child: ChildProcess) =>
  new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve =>
    child.on('exit', (code, signal) => resolve({ code, signal }))
  )

/** A pid that no process has any more: a child that has already exited. */
function deadPid(): number {
  const done = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
    encoding: 'utf8',
  })
  const pid = Number(done.stdout)
  expect(pidAlive(pid)).toBe(false)
  return pid
}

describe('the tree lock', () => {
  it('refuses a second command while the first holds it, naming the first', async () => {
    const root = checkout()
    const first = await holder(root)
    expect(readTreeLock(root)).toMatchObject({
      pid: first.pid,
      command: 'pnpm plugin add analytics --apply',
    })
    let refused: unknown = null
    try {
      takeTreeLock(root, 'pnpm kit:upgrade --apply', { env: {} })
    } catch (err) {
      refused = err
    }
    expect(refused).toBeInstanceOf(TreeLockBusy)
    expect((refused as Error).message).toMatch(
      new RegExp(
        `^error: another command is writing this checkout: \`pnpm plugin add analytics --apply\` \\(pid ${first.pid}, started \\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z\\)\\. Wait for it to finish and run this again\\. If no such process is running, delete \\.upgrade/tree\\.lock\\.$`
      )
    )

    // Released when the holder exits normally; the next command takes it.
    first.stdin?.end()
    expect(await exited(first)).toEqual({ code: 0, signal: null })
    expect(existsSync(path.join(root, TREE_LOCK_FILE))).toBe(false)
    const release = takeTreeLock(root, 'pnpm kit:upgrade --apply', { env: {} })
    expect(readTreeLock(root)?.pid).toBe(process.pid)
    release()
    release()
    expect(existsSync(path.join(root, TREE_LOCK_FILE))).toBe(false)
  })

  it('takes over a stale lock, one whose pid is gone, saying so', () => {
    const root = checkout()
    const pid = deadPid()
    mkdirSync(path.join(root, '.upgrade'), { recursive: true })
    writeFileSync(
      path.join(root, TREE_LOCK_FILE),
      JSON.stringify({ pid, command: 'pnpm plugin remove orders --apply', startedAt: 'then' })
    )
    const said: string[] = []
    const release = takeTreeLock(root, 'pnpm plugin remove orders --apply', {
      say: line => said.push(line),
      env: {},
    })
    expect(said).toEqual([
      `note: took over the lock \`pnpm plugin remove orders --apply\` (pid ${pid}, started then) left in .upgrade/tree.lock: that process is gone.`,
    ])
    expect(readTreeLock(root)).toMatchObject({
      pid: process.pid,
      command: 'pnpm plugin remove orders --apply',
    })
    release()
  })

  it('is released on SIGTERM, and left by SIGKILL for the next command to take over', async () => {
    const root = checkout()
    const terminated = await holder(root)
    terminated.kill('SIGTERM')
    expect(await exited(terminated)).toEqual({ code: 143, signal: null })
    expect(existsSync(path.join(root, TREE_LOCK_FILE))).toBe(false)

    const killed = await holder(root)
    killed.kill('SIGKILL')
    expect((await exited(killed)).signal).toBe('SIGKILL')
    expect(readTreeLock(root)?.pid).toBe(killed.pid)
    const said: string[] = []
    takeTreeLock(root, 'pnpm plugin upgrade orders --apply', {
      say: line => said.push(line),
      env: {},
    })()
    expect(said[0]).toContain(`(pid ${killed.pid},`)
    expect(said[0]).toContain('that process is gone')
  })

  it("lets the holder's own child through, as part of the same run", async () => {
    const root = checkout()
    const first = await holder(root)
    const release = takeTreeLock(root, 'pnpm plugin upgrade example --apply', {
      env: { [TREE_LOCK_ENV]: String(first.pid) },
    })
    expect(readTreeLock(root)?.pid).toBe(first.pid)
    release()
    expect(readTreeLock(root)?.pid).toBe(first.pid)
  })
})
