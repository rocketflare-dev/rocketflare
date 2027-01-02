/**
 * `operationLock` (`http/middleware/rate-limit.ts`) over the neutral in-memory lock store: the 409
 * while a lock is held, the release on every path, a throwing operation included, and no lock store
 * = the operation just runs.
 */
import { describe, expect, it, vi } from 'vitest'
import { operationLock } from '../../src/http/middleware/rate-limit'
import type { Locks } from '../../src/platform/types'
import { MemoryLocks } from '../../src/testing/internal/limits'

describe('operationLock', () => {
  it('acquires with the TTL, runs the work, then releases', async () => {
    const locks = new MemoryLocks()
    expect(await operationLock(locks, 'tenant:delete:t1', async () => 'done')).toBe('done')
    expect(locks.acquired).toEqual([{ key: 'tenant:delete:t1', ttlSeconds: 600 }])
    expect(locks.released).toEqual(['tenant:delete:t1'])
    expect(locks.held.size).toBe(0)
  })

  it('refuses with 409 operation_in_progress while the lock is held, and never runs the work', async () => {
    const locks = new MemoryLocks()
    locks.holdLock('tenant:delete:t1')
    const work = vi.fn(async () => 'never')
    await expect(operationLock(locks, 'tenant:delete:t1', work)).rejects.toMatchObject({
      statusCode: 409,
      code: 'operation_in_progress',
    })
    expect(work).not.toHaveBeenCalled()
    expect(locks.released).toEqual([])
    expect(locks.held.has('tenant:delete:t1')).toBe(true)
  })

  it('releases the lock when the work throws, and rethrows', async () => {
    const locks = new MemoryLocks()
    await expect(
      operationLock(locks, 'k', async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(locks.released).toEqual(['k'])
    expect(locks.held.size).toBe(0)
  })

  it('answers the work’s own result when the release itself fails', async () => {
    const failing: Locks = {
      acquire: async () => true,
      release: async () => {
        throw new Error('store down')
      },
    }
    expect(await operationLock(failing, 'k', async () => 'kept', 30)).toBe('kept')
  })

  it('just runs the work when there is no lock store', async () => {
    expect(await operationLock(null, 'k', async () => 'ran')).toBe('ran')
  })
})
