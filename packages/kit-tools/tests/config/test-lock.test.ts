/**
 * The machine-wide test-server lock (`src/gate/internal/test-lock.mjs`): one heavy run at a time
 * on the shared test servers, a dead holder taken over, a holder's own children let through.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  acquireTestLock,
  describeHolder,
  isAlive,
  LOCK_TOKEN_ENV,
  lockFile,
  readHolder,
  release,
  tryAcquire,
} from '../../src/gate/internal/test-lock.mjs'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'rf-test-lock-'))
  file = lockFile(5433, dir)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const me = (token: string, pid = process.pid) => ({
  pid,
  checkout: '/work/a',
  command: 'pnpm test',
  token,
})
const holderFile = (pid: number, token: string) =>
  writeFileSync(
    file,
    JSON.stringify({
      pid,
      checkout: '/work/b',
      command: 'pnpm ci:local',
      token,
      since: new Date().toISOString(),
    })
  )

describe('the test-server lock', () => {
  it('is one file per test Postgres port, so a copy on its own ports never waits on the kit', () => {
    expect(lockFile(5433, dir)).not.toBe(lockFile(5533, dir))
    expect(path.dirname(lockFile(5433))).toBe(tmpdir())
  })

  it('goes to the first taker; a live holder keeps it from the second', () => {
    expect(tryAcquire(file, me('t1'))).toEqual({ acquired: true })
    expect(readHolder(file)).toMatchObject({ pid: process.pid, token: 't1', checkout: '/work/a' })
    const second = tryAcquire(file, me('t2'), { alive: () => true })
    expect(second).toMatchObject({ held: { token: 't1' } })
  })

  it('takes over a holder whose pid is dead', () => {
    holderFile(999_999_999, 'dead')
    expect(isAlive(999_999_999)).toBe(false)
    expect(tryAcquire(file, me('t2'))).toEqual({ acquired: true })
    expect(readHolder(file)?.token).toBe('t2')
    expect(readdirLeft()).toEqual([path.basename(file)])
  })

  it("lets the holder's own children through (ci:local's jobs, the gate's pnpm test)", () => {
    holderFile(process.pid, 'parent')
    expect(tryAcquire(file, me('child'), { inherited: 'parent', alive: () => true })).toMatchObject(
      {
        reentrant: { token: 'parent' },
      }
    )
    // A token that is not the holder's is not a pass.
    expect(tryAcquire(file, me('child'), { inherited: 'other', alive: () => true })).toMatchObject({
      held: { token: 'parent' },
    })
  })

  it('releases only its own hold', () => {
    holderFile(process.pid, 'mine')
    expect(release(file, 'theirs')).toBe(false)
    expect(existsSync(file)).toBe(true)
    expect(release(file, 'mine')).toBe(true)
    expect(existsSync(file)).toBe(false)
  })

  it('waits, naming the holder, until it lets go; then holds it and exports the token', async () => {
    holderFile(4242, 'other')
    const lines: string[] = []
    const env: Record<string, string | undefined> = {}
    setTimeout(() => rmSync(file), 60)
    const lock = await acquireTestLock({
      file,
      checkout: '/work/a',
      command: 'pnpm test',
      env,
      log: l => lines.push(l),
      pollMs: 20,
      alive: () => true,
    })
    if ('error' in lock) throw new Error(lock.error)
    expect(lines[0]).toMatch(/waiting for the test servers: pid 4242, `pnpm ci:local` in \/work\/b/)
    expect(env[LOCK_TOKEN_ENV]).toBe(lock.token)
    expect(JSON.parse(readFileSync(file, 'utf8')).token).toBe(lock.token)
    lock.release()
    expect(existsSync(file)).toBe(false)
  })

  it('--no-wait fails at once; RF_TEST_LOCK=off skips it; an inherited token passes', async () => {
    holderFile(4242, 'other')
    const base = {
      file,
      checkout: '/work/a',
      command: 'pnpm test',
      alive: () => true,
      log: () => {},
    }
    expect(await acquireTestLock({ ...base, wait: false, env: {} })).toMatchObject({
      error: expect.stringMatching(/busy: pid 4242/),
    })
    expect(await acquireTestLock({ ...base, env: { RF_TEST_LOCK: 'off' } })).toMatchObject({
      skipped: true,
    })
    expect(await acquireTestLock({ ...base, env: { [LOCK_TOKEN_ENV]: 'other' } })).toMatchObject({
      reentrant: true,
    })
    expect(readHolder(file)?.token).toBe('other')
  })

  it('describes a holder for the waiting line', () => {
    const since = new Date(Date.now() - 5 * 60_000).toISOString()
    expect(describeHolder({ pid: 7, checkout: '/w', command: 'pnpm test', since })).toMatch(
      /^pid 7, `pnpm test` in \/w \(since \d\d:\d\d, 5 min\)$/
    )
  })
})

function readdirLeft() {
  return readdirSync(dir)
}
