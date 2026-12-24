/**
 * `iterateTenants`' `candidates` (`jobs/internal/tenant-tasks.ts`): the task is handed only the
 * organisations its list names, oldest first, never one that is off, and with an empty list it does
 * not read the organisations at all.
 */
import { iterateTenants } from '@rocketflare/kit-core/jobs/internal/tenant-tasks'
import { describe, expect, it } from 'vitest'

/** A database whose organisations table answers `ids`, oldest first, counting its reads. */
function orgs(ids: readonly string[]) {
  const state = { reads: 0 }
  const db = {
    select: () => ({
      from: () => ({
        // The active organisations: `ids` are all active here.
        where: () => ({
          orderBy: async () => {
            state.reads++
            return ids.map(id => ({ id }))
          },
        }),
      }),
    }),
  }
  return { db, state }
}

describe('iterateTenants with candidates', () => {
  it('hands the task only the listed organisations that are on, in age order', async () => {
    const seen: string[] = []
    const task = iterateTenants('t', async ({ tenantId }) => void seen.push(tenantId), {
      candidates: async () => ['c', 'a', 'gone', 'off'],
    })
    const { db } = orgs(['a', 'b', 'c', 'off'])
    await task.run({ db, tenantsOff: new Set(['off']) } as never)
    expect(seen).toEqual(['a', 'c'])
  })

  it('reads no organisation when the list is empty', async () => {
    const seen: string[] = []
    const task = iterateTenants('t', async ({ tenantId }) => void seen.push(tenantId), {
      candidates: async () => [],
    })
    const { db, state } = orgs(['a'])
    await task.run({ db } as never)
    expect(seen).toEqual([])
    expect(state.reads).toBe(0)
  })
})
