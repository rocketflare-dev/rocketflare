/**
 * `callRoute` / `routeUrl` (`ui/lib/route-call.ts`): a hook's request built from a route contract
 * goes through the one client with the contract's method, filled path, query and body, and its
 * JSON answer is parsed with the contract's response schema (resolved from the app's contracts
 * when the contract is a function of them).
 */
import { defineRoute } from '@rocketflare/kit-contracts/routes/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ApiError } from '@rocketflare/kit-ui/api/api-client'
import { callRoute, routeUrl } from '../../../../packages/kit-ui/src/api/route-call'
import { errorResponse, jsonResponse } from './helpers/renderWithProviders'

const thing = z.object({ id: z.string(), at: z.coerce.date() })

const getThing = defineRoute({
  id: 'test.get',
  method: 'GET',
  path: '/api/things/:id/parts/:part',
  query: z.object({ page: z.coerce.number().optional(), q: z.string().optional() }),
  response: thing,
})
const patchThing = defineRoute({
  id: 'test.patch',
  method: 'PATCH',
  path: '/api/things/:id',
  body: z.object({ name: z.string() }),
  response: thing,
})
const deleteThing = defineRoute({
  id: 'test.delete',
  method: 'DELETE',
  path: '/api/things/:id',
  response: null,
  status: [204],
})
const sliceThing = defineRoute({
  id: 'test.slice',
  method: 'GET',
  path: '/api/slice',
  response: ({ shape }: { units: readonly []; shape: z.ZodType }) => shape,
})

function stub(response: () => Response) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => response())
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => vi.unstubAllGlobals())

describe('route-call', () => {
  it('routeUrl: fills and encodes each hole and writes the query as toSearchParams does', () => {
    expect(
      routeUrl(getThing, { params: { id: 'a/b', part: 'c' }, query: { page: 2, q: '' } })
    ).toBe('/api/things/a%2Fb/parts/c?page=2')
    expect(routeUrl(getThing, { params: { id: 'a', part: 'b' } })).toBe('/api/things/a/parts/b')
  })

  it('callRoute GET: the contract’s path and query, parsed with its response schema', async () => {
    const fetchMock = stub(() => jsonResponse({ id: 't', at: '2026-01-01T00:00:00.000Z', x: 1 }))
    const got = await callRoute(getThing, { params: { id: 't', part: 'p' }, query: { page: 1 } })
    expect(got).toEqual({ id: 't', at: new Date('2026-01-01T00:00:00.000Z') })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/things/t/parts/p?page=1')
    expect(init.method).toBe('GET')
    expect(init.body).toBeUndefined()
  })

  it('callRoute PATCH: the method and the JSON body; a write toasts its error', async () => {
    const fetchMock = stub(() => errorResponse(409, 'Taken', 'name_taken'))
    const error = await callRoute(patchThing, {
      params: { id: 't' },
      body: { name: 'n' },
    }).catch(e => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('name_taken')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/things/t')
    expect(init.method).toBe('PATCH')
    expect(init.body).toBe('{"name":"n"}')
  })

  it('callRoute DELETE: a contract answering no body parses nothing', async () => {
    const fetchMock = stub(() => new Response(null, { status: 204 }))
    await expect(callRoute(deleteThing, { params: { id: 't' } })).resolves.toBeUndefined()
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].method).toBe('DELETE')
  })

  it('callRoute: a schema built from the app’s contracts is resolved with them', async () => {
    stub(() => jsonResponse({ n: 1 }))
    const shape = z.object({ n: z.literal(2) })
    await expect(callRoute(sliceThing, { contracts: { units: [], shape } })).rejects.toThrow(
      /Response validation failed for \/api\/slice/
    )
  })

  it('callRoute: a response that does not parse is refused, naming the URL', async () => {
    stub(() => jsonResponse({ id: 1 }))
    await expect(callRoute(getThing, { params: { id: 'a', part: 'b' } })).rejects.toThrow(
      /Response validation failed for \/api\/things\/a\/parts\/b/
    )
  })
})
