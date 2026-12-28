/**
 * The engine behind `GET /api/search` over fixture units: who is offered a list, what a slow or
 * failing one does to the rest, and which declarations are refused. The kit's own lists are tested
 * with the rows they read (`packages/kit-ai/tests/api/search.test.ts`).
 */
import type { SearchFind } from '@rocketflare/kit-contracts/search'
import { describe, expect, it, vi } from 'vitest'
import {
  InvalidSearchListError,
  type SearchDeps,
  type SearchList,
  searchEverything,
  searchListsOf,
} from '../../src/search/search'
import type { CoreUnit } from '../../src/units/units'

const item = (id: string, over: Partial<SearchFind> = {}): SearchFind => ({
  id,
  title: id,
  detail: null,
  href: `/${id}`,
  ...over,
})
const list = (kind: string, over: Partial<SearchList> = {}): SearchList => ({
  kind,
  label: kind,
  order: 10,
  find: async () => [item(kind)],
  ...over,
})
const kit = (...searchLists: SearchList[]): CoreUnit => ({ id: 'kit:x', kind: 'kit', searchLists })
const plugin = (id: string, ...searchLists: SearchList[]): CoreUnit => ({
  id,
  kind: 'plugin',
  searchLists,
})

function deps(units: CoreUnit[], over: Partial<SearchDeps> = {}) {
  const auth = {
    user: { id: 'u' },
    tenantId: 't',
    groups: [],
    domains: ['open'],
    features: ['on'],
    ability: { can: (action: string) => action === 'read' },
    tenantUser: { role: 'member' },
  }
  const logger = { warn: vi.fn() }
  return { units, auth, tenantId: 't', logger, timeoutMs: 40, ...over } as unknown as SearchDeps & {
    logger: { warn: ReturnType<typeof vi.fn> }
  }
}
const ask = { q: 'thing', limit: 2 }
const kinds = async (units: CoreUnit[], query: object = {}) =>
  (await searchEverything(deps(units), { ...ask, ...query } as never)).groups.map(g => g.kind)

describe('who is offered a list', () => {
  it('not whoever the unit is closed to, lacks the flag, or lacks the permission', async () => {
    const find = vi.fn(async () => [item('secret')])
    const units = [
      kit(
        list('plain'),
        list('flagged', { feature: 'off', find }),
        list('guarded', { guard: { action: 'manage', subject: 'TenantMember' }, find })
      ),
      plugin('closed', list('closed.tickets', { find })),
      plugin('open', list('open.tickets', { feature: 'on' })),
    ]
    expect(await kinds(units)).toEqual(['plain', 'open.tickets'])
    // Naming the kind does not get round it, and the list is never run.
    expect(await kinds(units, { kinds: ['closed.tickets', 'guarded', 'flagged'] })).toEqual([])
    expect(find).not.toHaveBeenCalled()
  })

  it('answers in the lists’ order, only the kinds asked for, and at most `limit` of each', async () => {
    const many = async () => ['a', 'b', 'c'].map(id => item(id))
    const units = [
      kit(list('late', { order: 30, find: many }), list('early')),
      kit(list('none', { find: async () => [] })),
    ]
    const all = await searchEverything(deps(units), ask as never)
    expect(all.groups.map(g => [g.kind, g.items.length])).toEqual([
      ['early', 1],
      ['late', 2],
    ])
    expect(await kinds(units, { kinds: ['late'] })).toEqual(['late'])
  })
})

describe('a list that does not answer', () => {
  it('is named, logged without what was typed, and leaves the others alone', async () => {
    const aborted = vi.fn()
    const units = [
      kit(
        list('good'),
        list('broken', { find: async () => Promise.reject(new Error('no')) }),
        list('outside', { find: async () => [item('x', { href: 'https://elsewhere.test' })] }),
        list('slow', {
          find: (_ctx, { signal }) =>
            new Promise(() => {
              signal.addEventListener('abort', aborted)
            }),
        })
      ),
    ]
    const d = deps(units)
    const answer = await searchEverything(d, ask as never)
    expect(answer.groups.map(g => g.kind)).toEqual(['good'])
    expect(answer.unanswered).toEqual(['broken', 'outside', 'slow'])
    expect(aborted).toHaveBeenCalledOnce()
    expect(d.logger.warn).toHaveBeenCalledTimes(3)
    expect(d.logger.warn.mock.calls.every(([fields]) => !('q' in fields))).toBe(true)
  })
})

describe('a declaration', () => {
  it('is refused under another unit’s name, or a name already taken', () => {
    expect(() => searchListsOf([plugin('crm', list('person'))])).toThrow(InvalidSearchListError)
    expect(() => searchListsOf([kit(list('a')), kit(list('a'))])).toThrow(/Two search lists/)
  })
})
