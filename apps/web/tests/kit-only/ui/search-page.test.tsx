/**
 * `/search`: one box over everything a reader may open. The URL is the state; documents come from
 * `POST /api/ai/documents/search`, names from `GET /api/search`, a record's facts from
 * `GET /api/knowledge/mentioned`, each on its own. A tab shows only where the reader could be
 * answered, and the links an older release made keep working.
 */
import { writtenSince } from '@rocketflare/kit-ui/components/documents/knowledge-search'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SearchPage from '@/ui/pages/SearchPage'
import {
  errorResponse,
  IDS,
  makeSession,
  makeTenant,
  type RouteTable,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const now = '2025-06-01T00:00:00Z'
const DOC_A = '55555555-5555-4555-8555-555555555555'
const DOC_B = '66666666-6666-4666-8666-666666666666'
const ENTITY = '77777777-7777-4777-8777-777777777777'
const XLS = 'application/vnd.ms-excel'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const doc = (overrides: Record<string, unknown> = {}) => ({
  id: DOC_A,
  tenantId: IDS.tenant,
  ownerUserId: IDS.user,
  title: 'Boiler contract',
  source: 'upload',
  contentType: 'application/pdf',
  sizeBytes: 1200,
  fileId: null,
  chunkCount: 3,
  status: 'indexed',
  error: null,
  visibility: 'tenant',
  groups: [],
  createdAt: now,
  updatedAt: now,
  writtenAt: '2024-11-18T00:00:00Z',
  ...overrides,
})

const hit = (rank: number, overrides: Record<string, unknown> = {}) => ({
  chunkId: `${String(rank).padStart(8, '0')}-0000-4000-8000-000000000000`,
  documentId: DOC_A,
  title: 'Boiler contract',
  text: `The boiler goes in on day ${rank}`,
  score: 0.5 / rank,
  rank,
  seq: rank - 1,
  documentPassages: 4,
  headingPath: null,
  page: null,
  charOffset: (rank - 1) * 1000,
  denseRank: rank,
  lexicalRank: null,
  rerankScore: null,
  ...overrides,
})

const FACETS = {
  total: 4,
  sources: [{ value: 'upload', count: 4 }],
  contentTypes: [
    { value: 'application/pdf', count: 2 },
    { value: XLS, count: 1 },
    { value: XLSX, count: 1 },
  ],
  oldest: now,
  newest: now,
  staleEmbeddings: 0,
  withoutContext: 0,
}

const fact = (id: string, overrides: Record<string, unknown> = {}) => ({
  factId: id,
  entity: { kind: 'staging', type: 'crm.site', id: ENTITY, name: 'Beacon Court' },
  key: 'boiler_replacement',
  value: '2027-03-14',
  valueText: '2027-03-14',
  state: 'accepted',
  preferred: true,
  conflictsWith: [],
  sourceKind: 'upload',
  documentId: DOC_A,
  documentTitle: 'Boiler contract',
  quote: 'shall commence on 14 March 2027',
  validFrom: null,
  validTo: null,
  observedAt: '2024-11-18T00:00:00Z',
  ...overrides,
})
const FACT_1 = '88888888-8888-4888-8888-888888888881'
const FACT_3 = '88888888-8888-4888-8888-888888888883'
const FACT_2 = '88888888-8888-4888-8888-888888888882'
const mentioned = (facts: unknown[]) => ({
  entities: [
    {
      entity: {
        kind: 'staging',
        type: 'crm.site',
        id: ENTITY,
        name: 'Beacon Court',
        typeLabel: 'Property',
      },
      facts,
    },
  ],
})

const names = (groups: unknown[] = [], unanswered: string[] = []) => ({
  query: 'boiler',
  groups,
  unanswered,
})
const found = (hits: unknown[], documents: unknown[] = [doc()], lexical = 'used') => ({
  query: 'boiler',
  hits,
  lexical,
  documents,
})

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname + location.search}</span>
}
const url = () => screen.getByTestId('location').textContent ?? ''

const owner = () => makeSession({ features: ['knowledge-facts'] })
const member = () =>
  makeSession({ tenant: makeTenant({ role: 'member' }), features: ['knowledge-facts'] })

function mount(routes: RouteTable = {}, route = '/search?q=boiler', session = makeSession()) {
  const fetchMock = stubFetch({
    '/api/ai/documents/facets': FACETS,
    '/api/search': names(),
    'POST /api/ai/documents/search': found([]),
    '/api/knowledge/mentioned': { entities: [] },
    ...routes,
  })
  renderWithProviders(
    <>
      <SearchPage />
      <LocationProbe />
    </>,
    { session, route }
  )
  return fetchMock
}

/** Every document search sent, in order. */
const bodies = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input).includes('/api/ai/documents/search'))
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)
/** Every names request's query, in order. */
const asked = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input).startsWith('/api/search?'))
    .map(([input]) => Object.fromEntries(new URL(String(input), 'http://x').searchParams))

const tabNames = () => screen.getAllByRole('tab').map(t => t.textContent)

describe('Search page', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks nothing, and says what it is for, with no words', async () => {
    const fetchMock = mount({}, '/search')
    expect(await screen.findByText('Search everything you can open')).toBeInTheDocument()
    expect(screen.getByLabelText('Search everything')).toHaveFocus()
    expect(bodies(fetchMock)).toEqual([])
    expect(asked(fetchMock)).toEqual([])
  })

  it('shows one row a document, at its best passage, the others opening in place', async () => {
    const fetchMock = mount({
      'POST /api/ai/documents/search': found(
        [
          hit(1, { headingPath: 'Schedule 2 › Programme' }),
          hit(2, { documentId: DOC_B, title: 'Letter' }),
          hit(3),
        ],
        [doc(), doc({ id: DOC_B, title: 'Letter', contentType: 'text/plain' })]
      ),
    })
    const list = await screen.findByRole('list', { name: 'Documents' })
    const [first, second] = Array.from(list.children) as HTMLElement[]
    expect(list.children).toHaveLength(2)
    expect(first).toHaveTextContent('Schedule 2 › Programme')
    expect(first).toHaveTextContent('PDF, 18 Nov 2024')
    expect(first).toHaveTextContent('The boiler goes in on day 1')
    expect(within(first as HTMLElement).getAllByText('boiler', { selector: 'mark' })).toHaveLength(
      1
    )
    const link = within(first as HTMLElement).getByRole('link', { name: 'Boiler contract' })
    expect(link).toHaveAttribute('href', expect.stringContaining(`/documents/${DOC_A}?offset=0`))
    expect(second).not.toHaveTextContent(/more passage/)

    const more = within(first as HTMLElement).getByRole('button', {
      name: '1 more passage in this document',
    })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(more)
    expect(
      within(first as HTMLElement).getByRole('link', { name: /goes in on day 3/ })
    ).toHaveAttribute('href', expect.stringContaining('offset=2000'))
    // The ranking's internals are not the reader's business.
    expect(list).not.toHaveTextContent(/#\d|dense|lexical|score/)
    expect(bodies(fetchMock)).toEqual([{ query: 'boiler', limit: 20 }])
  })

  it('writes what is typed to the URL after a pause, and at once on Enter', async () => {
    const fetchMock = mount({}, '/search')
    const box = await screen.findByLabelText('Search everything')
    fireEvent.change(box, { target: { value: 'gas' } })
    fireEvent.submit(box.closest('form') as HTMLFormElement)
    expect(url()).toBe('/search?q=gas')
    expect(box).toHaveFocus()
    await waitFor(() => expect(bodies(fetchMock)).toEqual([{ query: 'gas', limit: 20 }]))
  })

  describe('while typing', () => {
    afterEach(() => vi.useRealTimers())
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

    it('searches once, for the whole word, after a pause; never for one character', async () => {
      const fetchMock = mount({}, '/search', owner())
      const box = await screen.findByLabelText('Search everything')
      vi.useFakeTimers()
      fireEvent.change(box, { target: { value: 'b' } })
      await wait(1000)
      expect(screen.getByText('Type at least two characters.')).toBeInTheDocument()
      expect([...bodies(fetchMock), ...asked(fetchMock)]).toEqual([])
      for (const q of ['bo', 'boi', 'boil', 'boile', 'boiler']) {
        fireEvent.change(box, { target: { value: q } })
        await wait(80)
      }
      expect([...bodies(fetchMock), ...asked(fetchMock)]).toEqual([])
      await wait(1000)
      expect(bodies(fetchMock)).toEqual([{ query: 'boiler', limit: 20 }])
      expect(asked(fetchMock)).toEqual([{ q: 'boiler', limit: '5' }])
      expect(
        fetchMock.mock.calls.filter(([i]) => String(i).includes('/api/knowledge/mentioned'))
      ).toHaveLength(1)
    })

    it('drops a document search whose words were typed past', async () => {
      const signals: (AbortSignal | null | undefined)[] = []
      const fetchMock = mount({}, '/search')
      const rest = fetchMock.getMockImplementation() as typeof fetch
      fetchMock.mockImplementation((input, init) => {
        if (!String(input).includes('/api/ai/documents/search')) return rest(input, init)
        signals.push(init?.signal)
        return new Promise<Response>(() => {})
      })
      const box = await screen.findByLabelText('Search everything')
      vi.useFakeTimers()
      for (const q of ['boiler', 'boiler due']) {
        fireEvent.change(box, { target: { value: q } })
        await wait(500)
      }
      expect(signals.map(s => s?.aborted)).toEqual([true, false])
    })
  })

  it('works in an app with no knowledge base: no documents, no filters, no error', async () => {
    mount({
      '/api/ai/documents/facets': () => errorResponse(404, 'Not found'),
      'POST /api/ai/documents/search': () => errorResponse(404, 'Not found'),
      '/api/search': names([
        {
          kind: 'chat',
          label: 'Your chats',
          items: [{ id: 'c', title: 'Boiler dates', detail: null, href: '/chat/c' }],
        },
      ]),
    })
    expect(await screen.findByRole('link', { name: /Boiler dates/ })).toBeInTheDocument()
    await waitFor(() => expect(tabNames()).toEqual(['All', 'People']))
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByText(/could not be searched/)).not.toBeInTheDocument()
  })

  it('⌘K goes to the page’s own box', async () => {
    mount({ 'POST /api/ai/documents/search': found([hit(1)]) })
    const link = await screen.findByRole('link', { name: 'Boiler contract' })
    act(() => link.focus())
    fireEvent.keyDown(link, { key: 'k', metaKey: true })
    expect(screen.getByLabelText('Search everything')).toHaveFocus()
  })

  it('shows the record the words name with its facts, then the rest by kind', async () => {
    mount(
      {
        'POST /api/ai/documents/search': found([hit(1)]),
        '/api/knowledge/mentioned': mentioned([fact(FACT_1)]),
        '/api/search': names([
          {
            kind: 'record',
            label: 'Records',
            items: [
              {
                id: 'r1',
                title: 'Beacon Court',
                detail: null,
                href: `/knowledge/entities/crm.site/${ENTITY}`,
              },
              { id: 'r2', title: 'Boiler 7', detail: null, label: 'Boiler', href: '/boilers/7' },
            ],
          },
          {
            kind: 'chat',
            label: 'Your chats',
            items: [{ id: 'c', title: 'Boiler dates', detail: null, href: '/chat/c' }],
          },
          {
            kind: 'desk.ticket',
            label: 'Tickets',
            items: [{ id: 't', title: 'No heat', detail: 'Flat 4', href: '/desk/t' }],
          },
        ]),
      },
      undefined,
      owner()
    )
    expect(
      await screen.findByRole('heading', { name: 'Beacon Court Property' })
    ).toBeInTheDocument()
    expect(screen.getByText('Boiler replacement')).toBeInTheDocument()
    expect(screen.getByText('14 Mar 2027')).toBeInTheDocument()
    // The record on the card is not listed again; a unit's own kind has its own heading.
    const listed = await screen.findByRole('list', { name: 'Records' })
    expect(within(listed).getAllByRole('link')).toHaveLength(1)
    expect(within(listed).getByRole('link', { name: /Boiler 7/ })).toHaveTextContent('Boiler')
    expect(screen.getByRole('list', { name: 'Tickets' })).toHaveTextContent('No heatFlat 4')
    expect(screen.getByRole('link', { name: /Boiler dates/ })).toHaveAttribute('href', '/chat/c')
  })

  it('shows every side of a disagreement, with its words and its day, and picks none', async () => {
    mount(
      {
        '/api/knowledge/mentioned': mentioned([
          fact(FACT_1, { state: 'conflicting', conflictsWith: [FACT_2] }),
          fact(FACT_3, {
            state: 'conflicting',
            conflictsWith: [FACT_2],
            documentId: ENTITY,
            documentTitle: 'Older note',
            observedAt: '2024-01-05T00:00:00Z',
          }),
          fact(FACT_2, {
            state: 'conflicting',
            conflictsWith: [FACT_1],
            preferred: false,
            value: '2027-02-28',
            valueText: '2027-02-28',
            documentId: DOC_B,
            documentTitle: 'Letter',
            quote: 'pencilling in 28 February',
            observedAt: '2024-09-02T00:00:00Z',
          }),
        ]),
      },
      '/search?q=boiler&tab=facts',
      owner()
    )
    expect(await screen.findByText('Documents disagree')).toBeInTheDocument()
    const sides = screen.getAllByRole('definition').map(d => d.textContent)
    expect(sides).toEqual([
      '14 Mar 202718 Nov 2024“shall commence on 14 March 2027” Boiler contract and 1 more document',
      '28 Feb 20272 Sep 2024“pencilling in 28 February” Letter',
    ])
  })

  describe('what a reader is offered', () => {
    it('all five tabs, to one who runs the organisation', async () => {
      mount({}, undefined, owner())
      await screen.findByRole('tablist')
      expect(tabNames()).toEqual(['All', 'Documents', 'Facts', 'Records', 'People'])
    })

    it('no People for a member, by the tabs or by a link, and no settings to go to', async () => {
      const fetchMock = mount({}, '/search?q=people&tab=people', member())
      await screen.findByRole('tablist')
      expect(tabNames()).toEqual(['All', 'Documents', 'Facts', 'Records'])
      expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
      await waitFor(() => expect(asked(fetchMock)).toEqual([{ q: 'people', limit: '5' }]))
      expect(screen.queryByRole('list', { name: 'Go to' })).not.toBeInTheDocument()
    })

    it('no Facts or Records, and no request for them, with facts off', async () => {
      const fetchMock = mount()
      await screen.findByRole('tablist')
      expect(tabNames()).toEqual(['All', 'Documents', 'People'])
      await waitFor(() => expect(asked(fetchMock)).toHaveLength(1))
      expect(fetchMock.mock.calls.some(([i]) => String(i).includes('/api/knowledge'))).toBe(false)
    })

    it('no documents, filters or document search to one who may read none', async () => {
      const fetchMock = mount(
        {
          '/api/search': names([
            {
              kind: 'chat',
              label: 'Your chats',
              items: [{ id: 'c', title: 'Boiler dates', detail: null, href: '/chat/c' }],
            },
          ]),
        },
        undefined,
        {
          ...makeSession({ tenant: makeTenant({ role: 'member' }) }),
          permissions: [['read', 'Conversation']],
        } as never
      )
      expect(await screen.findByRole('link', { name: /Boiler dates/ })).toBeInTheDocument()
      expect(tabNames()).toEqual(['All'])
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
      expect(bodies(fetchMock)).toEqual([])
    })
  })

  it('a tab asks for its own kind only and stays in the URL', async () => {
    const fetchMock = mount(
      {
        '/api/search': names([
          {
            kind: 'person',
            label: 'People',
            items: [
              { id: 'p', title: 'Priya', detail: 'p@example.test', href: '/settings?tab=people' },
            ],
          },
        ]),
      },
      undefined,
      owner()
    )
    fireEvent.click(await screen.findByRole('tab', { name: 'People' }))
    expect(url()).toBe('/search?q=boiler&tab=people')
    await waitFor(() =>
      expect(asked(fetchMock).at(-1)).toEqual({ q: 'boiler', kinds: 'person', limit: '20' })
    )
    expect(await screen.findByRole('link', { name: /Priya/ })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Written' })).not.toBeInTheDocument()
  })

  describe('filters', () => {
    it('narrow by when it was written and by format, in the URL', async () => {
      const fetchMock = mount({ 'POST /api/ai/documents/search': found([hit(1)]) })
      fireEvent.change(await screen.findByRole('combobox', { name: 'Written' }), {
        target: { value: '3m' },
      })
      fireEvent.change(await screen.findByRole('combobox', { name: 'Format' }), {
        target: { value: 'Excel' },
      })
      await waitFor(() =>
        expect(bodies(fetchMock).at(-1)).toEqual({
          query: 'boiler',
          limit: 20,
          filters: { contentTypes: [XLS, XLSX], writtenFrom: writtenSince('3m') },
        })
      )
      const params = new URLSearchParams(url().split('?')[1])
      expect(params.get('written')).toBe('3m')
      expect(params.getAll('type')).toEqual([XLS, XLSX])
      fireEvent.change(screen.getByRole('combobox', { name: 'Written' }), { target: { value: '' } })
      fireEvent.change(screen.getByRole('combobox', { name: 'Format' }), { target: { value: '' } })
      expect(url()).toBe('/search?q=boiler')
    })

    it('offer the record the search found, and only then', async () => {
      const fetchMock = mount(
        { '/api/knowledge/mentioned': mentioned([fact(FACT_1)]) },
        undefined,
        owner()
      )
      const about = await screen.findByRole('button', { name: 'About Beacon Court' })
      fireEvent.click(about)
      await waitFor(() =>
        expect(bodies(fetchMock).at(-1)).toMatchObject({
          filters: { about: { type: 'crm.site', id: ENTITY } },
        })
      )
      expect(about).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(about)
      expect(url()).toBe('/search?q=boiler')
    })

    it('offer no record when none was found, and never a list of documents or sources', async () => {
      const fetchMock = mount({}, undefined, owner())
      await waitFor(() => expect(asked(fetchMock)).toHaveLength(1))
      await screen.findByRole('combobox', { name: 'Format' })
      expect(screen.getAllByRole('combobox')).toHaveLength(2)
      expect(screen.queryByRole('button', { name: /^About/ })).not.toBeInTheDocument()
    })
  })

  describe('links made by an older release', () => {
    it('the day added, several types and one document still apply, and clear', async () => {
      const fetchMock = mount(
        { [`/api/ai/documents/${DOC_B}`]: doc({ id: DOC_B, title: 'Release notes' }) },
        `/search?q=boiler&documentId=${DOC_B}&source=upload&type=application%2Fpdf&type=text%2Fcsv&from=2025-01-01&to=2025-03-31`
      )
      await waitFor(() =>
        expect(bodies(fetchMock)).toEqual([
          {
            query: 'boiler',
            limit: 20,
            documentId: DOC_B,
            filters: {
              contentTypes: ['application/pdf', 'text/csv'],
              createdFrom: '2025-01-01',
              createdTo: '2025-03-31',
            },
          },
        ])
      )
      expect(screen.getByRole('combobox', { name: 'Format' })).toHaveDisplayValue('PDF, CSV')
      fireEvent.click(await screen.findByRole('button', { name: /^Only in Release notes/ }))
      fireEvent.click(screen.getByRole('button', { name: /^Added 1 Jan 2025 to 31 Mar 2025/ }))
      fireEvent.change(screen.getByRole('combobox', { name: 'Format' }), { target: { value: '' } })
      await waitFor(() => expect(bodies(fetchMock).at(-1)).toEqual({ query: 'boiler', limit: 20 }))
    })

    it('dates the wrong way round are not sent, and can be cleared', async () => {
      const fetchMock = mount({}, '/search?q=boiler&from=2025-05-01&to=2025-01-01')
      expect(await screen.findByText('These filters do not go together')).toBeInTheDocument()
      expect(bodies(fetchMock)).toEqual([])
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
      await waitFor(() => expect(bodies(fetchMock)).toHaveLength(1))
    })
  })

  describe('when there is little to show', () => {
    it('nothing at all offers chat, with the words', async () => {
      mount({}, '/search?q=zzzz')
      expect(await screen.findByText('Nothing matches “zzzz”')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Ask in chat' })).toHaveAttribute(
        'href',
        '/chat?q=zzzz'
      )
    })

    it('nothing under a filter offers to clear it', async () => {
      mount({}, '/search?q=zzzz&written=30d')
      fireEvent.click(await screen.findByRole('button', { name: 'Clear filters' }))
      expect(url()).toBe('/search?q=zzzz')
    })

    it('only stopwords says the words are too common', async () => {
      mount({ 'POST /api/ai/documents/search': found([], [], 'no_terms') }, '/search?q=and')
      expect(await screen.findByText(/“and” is too common a word/)).toBeInTheDocument()
    })

    it('a document search that fails says so and tries again; the names still show', async () => {
      let fail = true
      mount({
        'POST /api/ai/documents/search': () =>
          fail ? errorResponse(500, 'boom') : found([hit(1)]),
        '/api/search': names([
          {
            kind: 'agent',
            label: 'Agents',
            items: [{ id: 'a', title: 'Boiler watcher', detail: null, href: '/agents' }],
          },
        ]),
      })
      expect(await screen.findByText('Documents could not be searched')).toBeInTheDocument()
      expect(await screen.findByRole('link', { name: 'Boiler watcher' })).toBeInTheDocument()
      fail = false
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(await screen.findByRole('link', { name: 'Boiler contract' })).toBeInTheDocument()
    })

    it('a list that did not answer is named, in one line, and never as "nothing"', async () => {
      mount({ '/api/search': names([], ['People', 'Agents']) }, '/search?q=zzzz')
      expect(await screen.findByText('People and Agents did not answer.')).toBeInTheDocument()
      expect(screen.queryByText(/^Nothing matches/)).not.toBeInTheDocument()
    })
  })
})
