/**
 * The search box in the top bar and the palette it opens: the shortcut and where focus goes, the
 * keyboard, one request a pause in typing (a row on screen never moves), what a reader
 * is offered, recent searches per organisation, and the cases where the box is not drawn.
 */
import { SearchTrigger } from '@rocketflare/kit-ui/components/search/SearchTrigger'
import type { KitUi } from '@rocketflare/kit-ui/kit-ui'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { kitUi } from '@/ui/kit'
import {
  errorResponse,
  IDS,
  jsonResponse,
  makeSession,
  makeTenant,
  type RouteTable,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const group = (kind: string, label: string, ...titles: string[]) => ({
  kind,
  label,
  items: titles.map(title => ({
    id: title,
    title,
    detail: null,
    href: `/x/${encodeURIComponent(title)}`,
  })),
})
const answer = (q: string, groups: unknown[] = [], unanswered: string[] = []) => ({
  query: q,
  groups,
  unanswered,
})

/** `/api/search`, answered for the words asked. */
const search = (names: (q: string) => unknown) => (_init: RequestInit | undefined, url: URL) =>
  names(url.searchParams.get('q') ?? '')

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname + location.search}</span>
}
const url = () => screen.getByTestId('location').textContent

function mount({
  routes = {},
  session = makeSession(),
  route = '/',
  ui,
}: {
  routes?: RouteTable
  session?: ReturnType<typeof makeSession>
  route?: string
  ui?: KitUi
} = {}) {
  const fetchMock = stubFetch({ '/api/search': search(q => answer(q)), ...routes })
  renderWithProviders(
    <>
      <button type="button">Elsewhere</button>
      <SearchTrigger />
      <LocationProbe />
    </>,
    { session, route, ...(ui && { kitUi: ui }) }
  )
  return fetchMock
}

const withUnit = (unit: Record<string, unknown>): KitUi =>
  ({ ...kitUi, units: [...kitUi.units, { routes: [], ...unit }] }) as unknown as KitUi

const box = () => screen.findByRole('combobox', { name: 'Search or ask' })
const open = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Search' }))
  return box()
}
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } })
const options = () => screen.getAllByRole('option').map(o => o.textContent)
const selected = () => screen.getByRole('option', { selected: true }).textContent
const requests = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input).startsWith('/api/search?'))
    .map(([input]) => Object.fromEntries(new URL(String(input), 'http://x').searchParams))

describe('the search box', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it.each([
    ['⌘K', { metaKey: true }],
    ['Ctrl-K', { ctrlKey: true }],
  ])(
    '%s opens it with the focus in the field, and Escape gives the focus back',
    async (_n, key) => {
      mount()
      const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
      act(() => elsewhere.focus())
      fireEvent.keyDown(elsewhere, { key: 'k', ...key })
      const input = await box()
      expect(input).toHaveFocus()
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await waitFor(() => expect(elsewhere).toHaveFocus())
    }
  )

  it('names its shortcut, and other keys are left alone', async () => {
    mount()
    const trigger = await screen.findByRole('button', { name: 'Search' })
    expect(trigger).toHaveAttribute('aria-keyshortcuts', 'Meta+K Control+K')
    fireEvent.keyDown(trigger, { key: 'k' })
    fireEvent.keyDown(trigger, { key: 'K', metaKey: true, shiftKey: true })
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('is not drawn on /search, nor beside the retired plugin, and the shortcut does nothing', () => {
    mount({ route: '/search' })
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument()
    cleanup()
    mount({ ui: withUnit({ id: 'global-search', shared: { id: 'global-search' } }) })
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('finds pages and commands without a request', async () => {
    const fetchMock = mount()
    const input = await open()
    type(input, 'new chat')
    expect(options()[0]).toBe('New chat')
    expect(requests(fetchMock)).toEqual([])
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(url()).toBe('/chat')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('the arrows move, wrap round, and say which row Enter opens', async () => {
    mount()
    const input = await open()
    type(input, 'upload')
    expect(options()).toEqual([
      'Upload a document',
      'See all results for “upload”',
      'Ask “upload” in chat',
    ])
    expect(selected()).toBe('Upload a document')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(selected()).toBe('Ask “upload” in chat')
    const active = input.getAttribute('aria-activedescendant')
    expect(document.getElementById(active ?? '')).toHaveTextContent('Ask “upload” in chat')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(url()).toBe('/chat?q=upload')
  })

  it('"See all results" opens the page with the words', async () => {
    mount()
    const input = await open()
    type(input, 'beacon court')
    fireEvent.click(screen.getByRole('option', { name: /^See all results/ }))
    expect(url()).toBe('/search?q=beacon+court')
  })

  it('names come under what is there already: no row on screen moves', async () => {
    let nameAnswer: (r: Response) => void = () => {}
    const fetchMock = mount()
    // The names' answer is held until the test gives it.
    const rest = fetchMock.getMockImplementation() as typeof fetch
    fetchMock.mockImplementation((input, init) =>
      String(input).startsWith('/api/search?')
        ? new Promise<Response>(resolve => {
            nameAnswer = resolve
          })
        : rest(input, init)
    )
    const input = await open()
    type(input, 'chat')
    const first = options()
    expect(first.slice(0, 2)).toEqual(['Chat', 'New chat'])
    await waitFor(() => expect(requests(fetchMock)).toEqual([{ q: 'chat', limit: '4' }]))

    // The row the person moved to stays theirs, whatever arrives.
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    await act(async () =>
      nameAnswer(
        jsonResponse(
          answer('chat', [
            group('document', 'Documents', 'Chat policy'),
            group('desk.ticket', 'Tickets', 'Chat is down'),
          ])
        )
      )
    )
    await screen.findByRole('option', { name: 'Chat policy' })
    expect(options()).toEqual([
      ...first.slice(0, -2),
      'Chat policy',
      'Chat is down',
      ...first.slice(-2),
    ])
    expect(selected()).toBe('New chat')
    expect(screen.getByRole('group', { name: 'Tickets' })).toHaveTextContent('Chat is down')
  })

  describe('while typing', () => {
    afterEach(() => vi.useRealTimers())
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

    it('asks once, for the whole word, after a pause; never for one character', async () => {
      const fetchMock = mount()
      const input = await open()
      vi.useFakeTimers()
      type(input, 'b')
      await wait(1000)
      expect(requests(fetchMock)).toEqual([])
      for (const q of ['be', 'bea', 'beac', 'beaco', 'beacon']) {
        type(input, q)
        await wait(80)
      }
      expect(requests(fetchMock)).toEqual([])
      await wait(1000)
      expect(requests(fetchMock)).toEqual([{ q: 'beacon', limit: '4' }])
    })

    it('drops a request whose words were typed past', async () => {
      const fetchMock = mount()
      const signals: (AbortSignal | null | undefined)[] = []
      const rest = fetchMock.getMockImplementation() as typeof fetch
      fetchMock.mockImplementation((input, init) => {
        if (!String(input).startsWith('/api/search?')) return rest(input, init)
        signals.push(init?.signal)
        return new Promise<Response>(() => {})
      })
      const input = await open()
      vi.useFakeTimers()
      type(input, 'beacon')
      await wait(300)
      type(input, 'beacon court')
      await wait(300)
      expect(signals.map(s => s?.aborted)).toEqual([true, false])
    })
  })

  it('says which lists did not answer, and when the request failed', async () => {
    mount({ routes: { '/api/search': search(q => answer(q, [], ['People', 'Documents'])) } })
    type(await open(), 'bea')
    expect(await screen.findByText(/People and Documents did not answer\./)).toBeInTheDocument()
    cleanup()
    mount({ routes: { '/api/search': () => errorResponse(500, 'boom') } })
    type(await open(), 'upload')
    expect(await screen.findByText(/could not be searched/)).toBeInTheDocument()
    expect(options()[0]).toBe('Upload a document')
  })

  describe('what a reader is offered', () => {
    it('a member gets no settings, no invitations and no keys', async () => {
      mount({ session: makeSession({ tenant: makeTenant({ role: 'member' }) }) })
      const input = await open()
      for (const q of ['invite', 'api key', 'settings', 'people']) {
        type(input, q)
        expect(options()).toEqual([`See all results for “${q}”`, `Ask “${q}” in chat`])
      }
    })

    it('one who may read no documents and no chats is offered neither', async () => {
      mount({
        session: {
          ...makeSession({ tenant: makeTenant({ role: 'member' }) }),
          permissions: [],
        } as never,
      })
      type(await open(), 'upload')
      expect(options()).toEqual(['See all results for “upload”'])
    })

    it('an app without the chat and knowledge pages offers no way to them', async () => {
      const [first, ...rest] = kitUi.appNav as unknown as { items: { to: string }[] }[]
      const items = first?.items.filter(i => i.to === '/')
      mount({ ui: { ...kitUi, appNav: [{ ...first, items }, ...rest] } as unknown as KitUi })
      const input = await open()
      for (const q of ['upload', 'new chat']) {
        type(input, q)
        expect(options()).toEqual([`See all results for “${q}”`])
      }
    })

    it('a unit’s commands, where the reader may open the unit; a bad one is left out', async () => {
      const problem = vi.spyOn(console, 'error').mockImplementation(() => {})
      const ui = withUnit({
        id: 'desk',
        shared: { id: 'desk' },
        extensions: {
          'search.commands': [
            { id: 'desk:new-ticket', label: 'Raise a ticket', to: '/desk/new' },
            { id: 'other:thing', label: 'Raise a flag', to: '/other' },
            { id: 'desk:out', label: 'Raise a storm', to: 'https://example.test' },
          ],
        },
      })
      mount({ ui, session: { ...makeSession(), domains: ['desk'] } })
      type(await open(), 'raise')
      expect(options()[0]).toBe('Raise a ticket')
      expect(options()).toHaveLength(3)
      expect(problem).toHaveBeenCalledWith(expect.stringContaining('other:thing'))
      cleanup()
      mount({ ui, session: { ...makeSession(), domains: [] } })
      type(await open(), 'raise')
      expect(options()).toHaveLength(2)
      problem.mockRestore()
    })
  })

  it('offers recent searches, only those made in this organisation', async () => {
    mount()
    type(await open(), 'beacon')
    fireEvent.click(screen.getByRole('option', { name: /^See all/ }))
    cleanup()

    mount()
    const input = await open()
    const recent = screen.getByRole('group', { name: 'Recent searches' })
    fireEvent.click(within(recent).getByRole('option', { name: 'beacon' }))
    expect(input).toHaveValue('beacon')
    expect(input).toHaveFocus()
    cleanup()

    mount({ session: makeSession({ tenant: makeTenant({ id: IDS.otherTenant }) }) })
    await open()
    expect(screen.queryByText('beacon')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Recent searches' })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Go to' })).toBeInTheDocument()
  })
})
