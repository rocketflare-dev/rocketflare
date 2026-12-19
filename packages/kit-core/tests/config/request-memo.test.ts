/**
 * The request memo (`src/db/internal/request-memo.ts`) on its own: what a begun client remembers,
 * what it forgets, and that a client which began none remembers nothing. The kill switch over it,
 * on real requests, is `tests/api/unit-switch-request-memo.test.ts`.
 */

import { describe, expect, it } from 'vitest'
import {
  beginRequestMemo,
  forgetForRequest,
  rememberForRequest,
  shareRequestMemo,
} from '../../src/db/internal/request-memo'

/** A load that counts its runs and answers `value` (or rejects with it while `fail` is set). */
function counter<T>(value: T) {
  const state = { runs: 0, fail: false }
  const load = async () => {
    state.runs++
    if (state.fail) throw new Error('load failed')
    return value
  }
  return { state, load }
}

describe('rememberForRequest', () => {
  it('runs the load once per key on a begun client, and again for another key', async () => {
    const db = {}
    beginRequestMemo(db)
    const a = counter('a')
    expect(await rememberForRequest(db, 'k:a', a.load)).toBe('a')
    expect(await rememberForRequest(db, 'k:a', a.load)).toBe('a')
    expect(a.state.runs).toBe(1)
    const b = counter('b')
    expect(await rememberForRequest(db, 'k:b', b.load)).toBe('b')
    expect(b.state.runs).toBe(1)
  })

  it('shares one in-flight load between parallel callers', async () => {
    const db = {}
    beginRequestMemo(db)
    const { state, load } = counter(7)
    const answers = await Promise.all([
      rememberForRequest(db, 'k', load),
      rememberForRequest(db, 'k', load),
      rememberForRequest(db, 'k', load),
    ])
    expect(answers).toEqual([7, 7, 7])
    expect(state.runs).toBe(1)
  })

  it('remembers nothing on a client that never began a memo', async () => {
    const db = {}
    const { state, load } = counter(1)
    await rememberForRequest(db, 'k', load)
    await rememberForRequest(db, 'k', load)
    expect(state.runs).toBe(2)
  })

  it('keeps each client its own: a second client (the next request) loads afresh', async () => {
    const first = {}
    const second = {}
    beginRequestMemo(first)
    beginRequestMemo(second)
    const { state, load } = counter(1)
    await rememberForRequest(first, 'k', load)
    await rememberForRequest(second, 'k', load)
    expect(state.runs).toBe(2)
  })

  it('drops a rejected load, so the next caller loads again', async () => {
    const db = {}
    beginRequestMemo(db)
    const { state, load } = counter('ok')
    state.fail = true
    await expect(rememberForRequest(db, 'k', load)).rejects.toThrow('load failed')
    state.fail = false
    expect(await rememberForRequest(db, 'k', load)).toBe('ok')
    expect(await rememberForRequest(db, 'k', load)).toBe('ok')
    expect(state.runs).toBe(2)
  })

  it('drops a load that throws before it awaits', async () => {
    const db = {}
    beginRequestMemo(db)
    let runs = 0
    const load = (): Promise<number> => {
      runs++
      if (runs === 1) throw new Error('sync')
      return Promise.resolve(runs)
    }
    await expect(rememberForRequest(db, 'k', load)).rejects.toThrow('sync')
    expect(await rememberForRequest(db, 'k', load)).toBe(2)
  })
})

describe('forgetForRequest', () => {
  it('forgets the keys under the prefix and keeps the rest', async () => {
    const db = {}
    beginRequestMemo(db)
    const t1 = counter(true)
    const t2 = counter(true)
    await rememberForRequest(db, 'unit-off:t1:a', t1.load)
    await rememberForRequest(db, 'unit-off:t2:a', t2.load)
    forgetForRequest(db, 'unit-off:t1:')
    await rememberForRequest(db, 'unit-off:t1:a', t1.load)
    await rememberForRequest(db, 'unit-off:t2:a', t2.load)
    expect(t1.state.runs).toBe(2)
    expect(t2.state.runs).toBe(1)
  })

  it('is a no-op on a client with no memo', () => {
    expect(() => forgetForRequest({}, '')).not.toThrow()
  })
})

describe('shareRequestMemo', () => {
  it('lets a transaction read and fill the request memo, and a forget there reaches both', async () => {
    const db = {}
    const tx = {}
    beginRequestMemo(db)
    shareRequestMemo(db, tx)
    const { state, load } = counter(1)
    await rememberForRequest(tx, 'k', load)
    await rememberForRequest(db, 'k', load)
    expect(state.runs).toBe(1)
    forgetForRequest(tx, 'k')
    await rememberForRequest(db, 'k', load)
    expect(state.runs).toBe(2)
  })

  it('shares nothing from a client that began no memo', async () => {
    const db = {}
    const tx = {}
    shareRequestMemo(db, tx)
    const { state, load } = counter(1)
    await rememberForRequest(tx, 'k', load)
    await rememberForRequest(tx, 'k', load)
    expect(state.runs).toBe(2)
  })
})
