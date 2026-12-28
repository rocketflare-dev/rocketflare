/**
 * `DocumentsList` for a reader by what they may do: the empty list tells only a person who may
 * `create Document` to add one, and a person who may not `read Group` sends no request for their
 * groups (`useMyGroups`), which the server would refuse.
 */
import {
  makeSession,
  paged,
  type RouteTable,
  renderWithProviders,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocumentsList } from '../../src/components/documents/DocumentsList'

afterEach(() => {
  vi.unstubAllGlobals()
})

type Rules = ReturnType<typeof makeSession>['permissions']

function mount(permissions: Rules, routes: RouteTable = {}) {
  const fetchMock = stubFetch({
    '/api/ai/documents': paged([]),
    '/api/groups/mine': { items: [] },
    ...routes,
  })
  renderWithProviders(<DocumentsList facts={false} />, { session: makeSession({ permissions }) })
  return fetchMock
}

describe('the empty list', () => {
  it('tells a person who may add a document how', async () => {
    mount([['create,read', 'Document']])
    expect(await screen.findByText('No documents yet')).toBeInTheDocument()
    expect(screen.getByText(/^Paste text or upload a file/)).toBeInTheDocument()
  })

  it('asks nothing of a person who may only read', async () => {
    mount([['read', 'Document']])
    expect(await screen.findByText('No documents yet')).toBeInTheDocument()
    expect(screen.queryByText(/Paste text or upload a file/)).not.toBeInTheDocument()
    expect(screen.getByText(/^Once there are some/)).toBeInTheDocument()
  })
})

describe('the groups to share with', () => {
  const asked = (fetchMock: ReturnType<typeof mount>) =>
    fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url.includes('/api/groups'))

  it('are asked for when the person may read their groups', async () => {
    const fetchMock = mount([
      ['read', 'Document'],
      ['read', 'Group'],
    ])
    await waitFor(() => expect(asked(fetchMock)).toEqual(['/api/groups/mine']))
  })

  it('are not asked for when they may not', async () => {
    const fetchMock = mount([['read', 'Document']])
    await screen.findByText('No documents yet')
    expect(asked(fetchMock)).toEqual([])
  })
})
