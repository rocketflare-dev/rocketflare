/**
 * `/documents`: the ingest form counts characters against `INGEST_TEXT_MAX_CHARS`, validates
 * with the shared schema and POSTs the exact body (then says so and clears); the upload tab refuses
 * a wrong type or an oversized file before any request and POSTs the chosen file as multipart to
 * `/api/uploads` (the `documents` target: presign, PUT, confirm) with the optional title; the table says how a
 * document stands only when it is indexing or failed (with the reason), links every title to the
 * viewer, offers a download link only for uploaded originals, and delete only on own rows (any row
 * for admin+); search, filters, order and page live in the URL; work in progress is counted over
 * every page and polled until it ends; a failed row offers Retry (owner or admin+), which posts, re-reads the
 * list and toasts only on an error; what the index still owes (a re-embed, a context) is said above the
 * list. Search lives on `/search` (`search-page.test.tsx`).
 */
import {
  DOCUMENT_UPLOAD_ACCEPT,
  INGEST_TEXT_MAX_CHARS,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { MAX_UPLOAD_BYTES } from '@rocketflare/kit-contracts/files'
import {
  roleCan,
  roleThatCan,
  roleThatCannot,
  roleWhere,
  tenantRoleKeys,
} from '@rocketflare/kit-testkit/fixtures/roles'
import { uploadCalls, uploadRoutes } from '@rocketflare/kit-testkit/fixtures/upload-routes'
import { instanceOf } from '@rocketflare/kit-ui/components/permissions/AbilityContext'
import { useToastStore } from '@rocketflare/kit-ui/components/shared'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DocumentsPage from '@/ui/pages/documents/DocumentsPage'
import {
  errorResponse,
  IDS,
  jsonResponse,
  makeSession,
  makeTenant,
  makeUser,
  paged,
  type RouteTable,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const now = '2025-06-01T00:00:00Z'
const DOC_A = '55555555-5555-4555-8555-555555555555'
const DOC_B = '66666666-6666-4666-8666-666666666666'

const doc = (overrides: Record<string, unknown> = {}) => ({
  id: DOC_A,
  tenantId: IDS.tenant,
  ownerUserId: IDS.user,
  title: 'Onboarding guide',
  source: 'upload',
  contentType: 'text/plain',
  sizeBytes: 1200,
  fileId: null,
  chunkCount: 3,
  status: 'indexed',
  error: null,
  visibility: 'tenant',
  groups: [],
  createdAt: now,
  updatedAt: now,
  ...overrides,
})

const FILE_ID = '77777777-7777-4777-8777-777777777777'
const DOC_C = '88888888-8888-4888-8888-888888888888'

const DOCS = paged([
  doc(),
  doc({
    id: DOC_B,
    ownerUserId: IDS.otherUser,
    title: 'Release notes',
    source: 'agent:fixture-agent',
    status: 'failed',
    error: 'Embeddings provider timed out',
    chunkCount: 0,
  }),
  doc({
    id: DOC_C,
    title: 'Quarterly report',
    source: 'report.pdf',
    contentType: 'application/pdf',
    fileId: FILE_ID,
    status: 'pending',
    chunkCount: 0,
  }),
])

/**
 * Under the app's matrix: the default reader is someone who manages documents (deletes and
 * retries anyone's), whichever role the app's cells give that to; a case about a narrower reader
 * asks the matrix for one. Owner when no role manages documents: those cases skip first.
 */
const manager = () =>
  makeSession({ tenant: makeTenant({ role: roleThatCan('manage', 'Document') ?? 'owner' }) })
/** The same person, in an organisation with knowledge facts on. */
const factsOn = () =>
  makeSession({
    tenant: makeTenant({ role: roleThatCan('manage', 'Document') ?? 'owner' }),
    features: ['knowledge-facts'],
  })
const NOBODY_MANAGES = 'no role of this app manages documents'
const EVERYONE_MANAGES = 'every role of this app manages documents'

const FACETS = {
  total: 4,
  sources: [],
  contentTypes: [{ value: 'text/plain', count: 4 }],
  oldest: now,
  newest: now,
  staleEmbeddings: 0,
  withoutContext: 0,
}
/** Someone who deletes their own documents and nobody else's (a record-level rule). */
const ownOnly = () =>
  roleWhere(
    a =>
      a.can('delete', instanceOf('Document', DOCS.items[0] as never)) &&
      !a.can('delete', instanceOf('Document', DOCS.items[1] as never))
  )

function mount(routes: RouteTable = {}, session = manager(), route = '/documents') {
  const fetchMock = stubFetch({ '/api/ai/documents': DOCS, ...routes })
  renderWithProviders(<DocumentsPage />, { session, route })
  return fetchMock
}

describe('Documents page', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    useToastStore.setState({ toasts: [] })
  })

  it('counts characters, validates with the shared schema and posts the ingest body', async () => {
    const fetchMock = mount(
      {
        'POST /api/ai/documents/ingest': (init: RequestInit | undefined) => {
          const body = JSON.parse(String(init?.body)) as { title: string; text: string }
          return jsonResponse(
            { ...doc({ title: body.title, sizeBytes: body.text.length }), deduplicated: false },
            201
          )
        },
      },
      manager(),
      '/documents?tab=text'
    )
    const form = document.getElementById('ingest-form') as HTMLFormElement
    expect(screen.getByText(`0 / ${INGEST_TEXT_MAX_CHARS.toLocaleString()}`)).toBeInTheDocument()

    // Empty → field errors, no request
    fireEvent.submit(form)
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0)
    expect(requestBody(fetchMock, 'POST /api/ai/documents/ingest')).toBeUndefined()

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '  Handbook ' } })
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'Twelve chars' } })
    expect(screen.getByText(`12 / ${INGEST_TEXT_MAX_CHARS.toLocaleString()}`)).toBeInTheDocument()
    fireEvent.submit(form)

    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /api/ai/documents/ingest')).toEqual({
        title: 'Handbook',
        text: 'Twelve chars',
        // The default is tenant-wide, sent explicitly rather than left to the server.
        visibility: 'tenant',
        groupIds: [],
      })
    )
    // Said beside the button, never as a toast: toasts are for errors only
    expect(await within(form).findByRole('status')).toHaveTextContent(
      '"Handbook" indexed (3 passages)'
    )
    expect(useToastStore.getState().toasts).toEqual([])
    expect(screen.getByLabelText('Text')).toHaveValue('')
  })

  it('uploads the chosen file straight to storage with its fields, then toasts and clears', async () => {
    const fetchMock = mount(
      uploadRoutes(
        jsonResponse(
          doc({
            id: DOC_C,
            title: 'Q3 report',
            source: 'report.pdf',
            contentType: 'application/pdf',
            fileId: FILE_ID,
            status: 'pending',
            chunkCount: 0,
            deduplicated: false,
          }),
          201
        )
      )
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Upload file' }))
    const input = screen.getByLabelText('Upload document') as HTMLInputElement
    expect(input.accept).toBe(DOCUMENT_UPLOAD_ACCEPT)
    expect(screen.getByRole('button', { name: 'Upload document' })).toBeDisabled()

    const pdf = new File([new Uint8Array([1, 2, 3])], 'report.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [pdf] } })
    // Scoped to the form: the table's `report.pdf` row may already have rendered.
    const form = document.getElementById('upload-form') as HTMLElement
    expect(within(form).getByText('report.pdf')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'Q3 report' } })
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))

    await waitFor(() => expect(uploadCalls(fetchMock).confirmed).toBe(true))
    const { presign, put } = uploadCalls(fetchMock)
    expect(presign).toEqual({
      target: 'documents',
      name: 'report.pdf',
      contentType: 'application/pdf',
      size: 3,
      // Every field the form holds, visibility included — the old form post dropped it.
      fields: { title: 'Q3 report', visibility: 'tenant', groupIds: [] },
    })
    // The bytes go to storage with exactly the signed headers, and never with the session cookie.
    expect((put?.body as File | undefined)?.name).toBe('report.pdf')
    expect(put?.credentials).toBe('omit')
    expect(new Headers(put?.headers).get('If-None-Match')).toBe('*')
    expect(await within(form).findByRole('status')).toHaveTextContent(
      '"Q3 report" queued for conversion and indexing'
    )
    expect(useToastStore.getState().toasts).toEqual([])
    expect(screen.getByText('No file chosen')).toBeInTheDocument()
  })

  it('opens an add form over the list, one at a time, and closes it again', async () => {
    mount()
    await screen.findByRole('table', { name: 'Documents' })
    expect(document.getElementById('ingest-form')).toBeNull()
    const paste = screen.getByRole('button', { name: 'Paste text' })
    fireEvent.click(paste)
    expect(paste).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById('ingest-form')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Upload file' }))
    expect(document.getElementById('ingest-form')).toBeNull()
    expect(document.getElementById('upload-form')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(document.getElementById('upload-form')).toBeNull()
    expect(screen.getByRole('table', { name: 'Documents' })).toBeInTheDocument()
  })

  it('refuses a wrong type or an oversized file before any request', async () => {
    const fetchMock = mount(uploadRoutes(doc()))
    fireEvent.click(await screen.findByRole('button', { name: 'Upload file' }))
    const input = screen.getByLabelText('Upload document') as HTMLInputElement

    fireEvent.change(input, {
      target: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(/Choose a PDF/)

    const big = new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], 'big.txt', {
      type: 'text/plain',
    })
    fireEvent.change(input, { target: { files: [big] } })
    expect(await screen.findByRole('alert')).toHaveTextContent(/MB or smaller/)
    expect(screen.getByRole('button', { name: 'Upload document' })).toBeDisabled()
    expect(uploadCalls(fetchMock).presign).toBeUndefined()
  })

  it('says how a document stands only when it is out of the ordinary, and what may be done to it', async ({
    skip,
  }) => {
    if (!roleThatCan('manage', 'Document')) return skip(NOBODY_MANAGES)
    mount()
    const table = await screen.findByRole('table', { name: 'Documents' })
    expect(within(table).queryByText('Indexed')).not.toBeInTheDocument()
    expect(within(table).queryByRole('columnheader', { name: 'Passages' })).not.toBeInTheDocument()
    const row = (title: string) =>
      screen.getByRole('link', { name: title }).closest('tr') as HTMLElement
    expect(within(row('Quarterly report')).getByText('Indexing')).toBeInTheDocument()
    expect(within(row('Quarterly report')).getByText('PDF')).toBeInTheDocument()
    expect(within(row('Release notes')).getByText('Failed')).toBeVisible()
    expect(within(row('Release notes')).getByText('Embeddings provider timed out')).toBeVisible()
    expect(within(row('Release notes')).queryByText('Indexing')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download Quarterly report' })).toHaveAttribute(
      'href',
      `/api/files/${FILE_ID}`
    )
    expect(
      screen.queryByRole('link', { name: 'Download Onboarding guide' })
    ).not.toBeInTheDocument()
    // Every title opens the viewer, an indexing row's too.
    expect(screen.getByRole('link', { name: 'Quarterly report' })).toHaveAttribute(
      'href',
      `/documents/${DOC_C}`
    )
    expect(screen.getByRole('button', { name: 'Delete Onboarding guide' })).toBeInTheDocument()
    // A manager holds `delete Document`: every row is deletable
    expect(screen.getByRole('button', { name: 'Delete Release notes' })).toBeInTheDocument()
  })

  it('names who added a document, or the agent, and the groups it is kept to', async () => {
    mount({
      '/api/ai/documents': paged([
        doc({ owner: { id: IDS.user, name: 'Ana Ruiz', avatarUrl: null } }),
        doc({ id: DOC_B, title: 'Digest', source: 'agent:weekly-digest', owner: null }),
        doc({
          id: DOC_C,
          title: 'Pay review',
          visibility: 'groups',
          groups: [{ id: FILE_ID, name: 'Board', typeName: 'Department' }],
        }),
      ]),
    })
    const table = await screen.findByRole('table', { name: 'Documents' })
    expect(within(table).getByText('Ana Ruiz')).toBeInTheDocument()
    expect(within(table).getByText('Weekly digest agent')).toBeInTheDocument()
    expect(within(table).getByText('Board')).toBeInTheDocument()
  })

  describe('finding a document among many', () => {
    const FACETS = {
      total: 3,
      sources: [],
      contentTypes: [],
      oldest: null,
      newest: null,
      staleEmbeddings: 0,
      withoutContext: 0,
      list: {
        owners: [
          { id: IDS.user, name: 'Ana Ruiz', avatarUrl: null, count: 40 },
          { id: IDS.otherUser, name: 'Ben Okafor', avatarUrl: null, count: 2 },
        ],
        unowned: 3,
        contentTypes: [
          { value: 'text/plain', count: 30 },
          { value: 'application/vnd.ms-excel', count: 4 },
          {
            value: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            count: 11,
          },
        ],
      },
    }
    const asked = (fetchMock: ReturnType<typeof mount>) => {
      const urls = fetchMock.mock.calls
        .map(([input]) => new URL(String(input), 'http://localhost'))
        .filter(url => url.pathname === '/api/ai/documents')
      return Object.fromEntries(urls.at(-1)?.searchParams ?? [])
    }
    const routes = { '/api/ai/documents/facets': FACETS }

    it('asks the server for what the URL says, 50 a page', async () => {
      const fetchMock = mount(
        routes,
        manager(),
        `/documents?dq=fees&dby=${IDS.user}&dtype=Excel&dshow=failed&dsort=title&dpage=2`
      )
      await screen.findByRole('table', { name: 'Documents' })
      const { type, ...query } = asked(fetchMock)
      expect(query).toEqual({
        page: '2',
        pageSize: '50',
        q: 'fees',
        owner: IDS.user,
        status: 'failed',
        sort: 'title',
      })
      expect(type?.split(',').sort()).toEqual([
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ])
      expect(screen.getByRole('searchbox', { name: 'Search documents' })).toHaveValue('fees')
      expect(screen.getByRole('columnheader', { name: 'Title' })).toHaveAttribute(
        'aria-sort',
        'ascending'
      )
    })

    it('a filter starts at the first page again, and Clear takes them all off', async () => {
      const fetchMock = mount(routes, manager(), '/documents?dpage=3')
      const by = await screen.findByRole('combobox', { name: 'Added by' })
      expect(within(by).getByRole('option', { name: 'Ana Ruiz (40)' })).toBeInTheDocument()
      expect(
        within(by).getByRole('option', { name: 'Agents and other sources (3)' })
      ).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
      fireEvent.change(by, { target: { value: IDS.otherUser } })
      await waitFor(() =>
        expect(asked(fetchMock)).toMatchObject({ page: '1', owner: IDS.otherUser })
      )
      const type = screen.getByRole('combobox', { name: 'Type' })
      // Two media types, one label, one choice.
      expect(within(type).getByRole('option', { name: 'Excel (15)' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      await waitFor(() => expect(asked(fetchMock)).not.toHaveProperty('owner'))
    })

    it('orders by a column, and the other way round on a second click', async () => {
      const fetchMock = mount(routes)
      await screen.findByRole('table', { name: 'Documents' })
      const added = screen.getByRole('columnheader', { name: 'Added' })
      expect(added).toHaveAttribute('aria-sort', 'descending')
      fireEvent.click(within(added).getByRole('button'))
      await waitFor(() => expect(asked(fetchMock)).toMatchObject({ sort: 'createdAt' }))
      const title = screen.getByRole('columnheader', { name: 'Title' })
      fireEvent.click(within(title).getByRole('button'))
      await waitFor(() => expect(asked(fetchMock)).toMatchObject({ sort: 'title' }))
      fireEvent.click(within(title).getByRole('button'))
      await waitFor(() => expect(asked(fetchMock)).toMatchObject({ sort: '-title' }))
    })

    it('says when nothing matches, and offers everything again', async () => {
      mount({ ...routes, '/api/ai/documents': paged([]) }, manager(), '/documents?dq=nothing')
      expect(await screen.findByText('No documents match')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Show all documents' })).toBeInTheDocument()
    })

    it('offers the facts choices only with facts on', async () => {
      const options = async () =>
        within(await screen.findByRole('combobox', { name: 'Show' }))
          .getAllByRole('option')
          .map(o => o.textContent)
      mount(routes)
      expect(await options()).toEqual(['Everything', 'Failed', 'Indexing'])
      cleanup()
      const fetchMock = mount(routes, factsOn(), '/documents?dshow=review')
      expect(await options()).toContain('Facts to review')
      await waitFor(() => expect(asked(fetchMock)).toMatchObject({ facts: 'review' }))
      // The list's state stays behind when the page shows its other views.
      fireEvent.click(screen.getByRole('tab', { name: 'Facts' }))
      fireEvent.click(screen.getByRole('tab', { name: 'Documents' }))
      await waitFor(() => expect(asked(fetchMock)).not.toHaveProperty('facts'))
    })
  })

  it('shows a document move from indexing to reading to read, with the counts, then stops asking', async () => {
    const step = (indexing: number, reading: number, row: Record<string, unknown>) => ({
      ...paged([doc(row)]),
      progress: { indexing, reading },
    })
    const steps = [
      step(3, 12, { status: 'pending', chunkCount: 0 }),
      step(0, 1, { facts: { state: 'waiting', count: 0, review: 0 } }),
      step(0, 0, { facts: { state: 'read', count: 4, review: 1 } }),
    ]
    let asked = 0
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const at = () => steps[Math.min(asked, steps.length - 1)]
      mount(
        {
          '/api/ai/documents': () => {
            const answer = at()
            asked += 1
            return answer
          },
        },
        factsOn()
      )
      const table = await screen.findByRole('table', { name: 'Documents' })
      const working = screen.getByRole('status', { name: 'Work in progress' })
      expect(within(table).getByText('Indexing')).toBeInTheDocument()
      expect(working).toHaveTextContent('Indexing 3 documents·Reading facts from 12')

      await vi.advanceTimersByTimeAsync(2100)
      expect(await within(table).findByText('Reading facts')).toBeInTheDocument()
      expect(within(table).queryByText('Indexing')).not.toBeInTheDocument()
      expect(working).toHaveTextContent('Reading facts from 1 document')

      await vi.advanceTimersByTimeAsync(2100)
      expect(await within(table).findByText('1 to review')).toBeInTheDocument()
      expect(working).toBeEmptyDOMElement()

      // A last look or two, then nothing more.
      await vi.advanceTimersByTimeAsync(10_000)
      const settled = asked
      await vi.advanceTimersByTimeAsync(60_000)
      expect(asked).toBe(settled)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a part of the work in progress shows only those documents', async () => {
    const fetchMock = mount(
      { '/api/ai/documents': { ...DOCS, progress: { indexing: 1, reading: 2 } } },
      factsOn()
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Reading facts from 2' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('facts=waiting'))).toBe(true)
    )
    expect(screen.getByRole('combobox', { name: 'Show' })).toHaveValue('reading')
  })

  it('has no Facts column when no document carries a facts status', async () => {
    mount()
    const table = await screen.findByRole('table', { name: 'Documents' })
    expect(within(table).queryByRole('columnheader', { name: 'Facts' })).not.toBeInTheDocument()
    expect(within(table).queryByRole('link', { name: /^Facts in/ })).not.toBeInTheDocument()
  })

  it('shows each document’s facts status, linking to its Facts tab', async () => {
    const states: [string, Record<string, unknown> | undefined, string][] = [
      ['Read', { state: 'read', count: 7, review: 2 }, '2 to review7 facts'],
      ['Settled', { state: 'read', count: 1, review: 0 }, '1 fact'],
      ['Empty', { state: 'read', count: 0, review: 0 }, '0 facts'],
      ['Waiting', { state: 'waiting', count: 0, review: 0 }, 'Reading facts'],
      ['Unread', { state: 'unread', count: 0, review: 0 }, 'Not read'],
      ['Old', { state: 'outdated', count: 4, review: 0 }, 'Read again to update4 facts'],
      [
        'Stopped',
        { state: 'unfinished', count: 2, review: 0 },
        "Last reading didn't finish2 facts",
      ],
      ['Bare', undefined, '—'],
    ]
    const id = (i: number) => `00000000-0000-4000-8000-00000000000${i}`
    mount({
      '/api/ai/documents': paged(
        states.map(([title, facts], i) => doc({ id: id(i), title, ...(facts && { facts }) }))
      ),
    })
    const table = await screen.findByRole('table', { name: 'Documents' })
    expect(within(table).getByRole('columnheader', { name: 'Facts' })).toBeInTheDocument()
    states.forEach(([title, facts, text], i) => {
      const row = screen.getByRole('link', { name: title }).closest('tr') as HTMLElement
      if (!facts) {
        expect(within(row).getByText(text)).toBeInTheDocument()
        expect(within(row).queryByRole('link', { name: /^Facts in/ })).not.toBeInTheDocument()
        return
      }
      const link = within(row).getByRole('link', { name: `Facts in ${title}` })
      expect(link).toHaveTextContent(text)
      expect(link).toHaveAttribute('href', `/documents/${id(i)}?tab=facts`)
    })
  })

  describe('the groups the add forms offer', () => {
    const FINANCE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const SALES = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const group = (id: string, name: string) => ({
      id,
      tenantId: IDS.tenant,
      groupTypeId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      typeName: 'Department',
      name,
      description: null,
      memberCount: 1,
      createdAt: now,
      updatedAt: now,
    })
    const GROUPS = {
      '/api/groups': { items: [group(FINANCE, 'Finance'), group(SALES, 'Sales')] },
      '/api/groups/mine': { items: [{ id: FINANCE, name: 'Finance', typeName: 'Department' }] },
    }
    const offered = async () => {
      const form = document.getElementById('ingest-form') as HTMLFormElement
      fireEvent.click(within(form).getByRole('radio', { name: /Only these groups/ }))
      await within(form).findByRole('button', { name: 'Finance' })
      return within(form)
        .queryAllByRole('button', { pressed: false })
        .map(b => b.textContent)
    }

    // Every group to whoever manages groups, their own to anyone else (`useShareableGroups`),
    // for each role of this app's matrix.
    it('offers each role every group when it manages groups, else its own', async () => {
      for (const role of tenantRoleKeys()) {
        mount(GROUPS, makeSession({ tenant: makeTenant({ role }) }), '/documents?tab=text')
        const all = roleCan(role, 'manage', 'Group')
        expect([role, await offered()]).toEqual([role, all ? ['Finance', 'Sales'] : ['Finance']])
        cleanup()
      }
    })

    it('offers a global admin who is a member every group', async () => {
      mount(
        GROUPS,
        makeSession({
          user: makeUser({ isGlobalAdmin: true }),
          tenant: makeTenant({ role: 'member' }),
        }),
        '/documents?tab=text'
      )
      expect(await offered()).toEqual(['Finance', 'Sales'])
    })
  })

  it('someone who deletes only their own documents deletes them after confirming', async ({
    skip,
  }) => {
    const role = ownOnly()
    if (!role) return skip('no role of this app deletes its own documents and only those')
    const fetchMock = mount(
      { [`DELETE /api/ai/documents/${DOC_A}`]: undefined },
      makeSession({ tenant: makeTenant({ role }) })
    )
    await screen.findByRole('table', { name: 'Documents' })
    expect(screen.queryByRole('button', { name: 'Delete Release notes' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Onboarding guide' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).endsWith(`/api/ai/documents/${DOC_A}`) && init?.method === 'DELETE'
        )
      ).toBe(true)
    )
  })

  it('Retry posts a failed row back, re-reads the list and toasts nothing on success', async ({
    skip,
  }) => {
    if (!roleThatCan('manage', 'Document')) return skip(NOBODY_MANAGES)
    let lists = 0
    const fetchMock = mount({
      '/api/ai/documents': () => {
        lists++
        return DOCS
      },
      [`POST /api/ai/documents/${DOC_B}/retry`]: jsonResponse(
        {
          ...DOCS.items[1],
          status: 'pending',
          error: null,
          job: 'document.index',
        },
        202
      ),
    })
    await screen.findByRole('table', { name: 'Documents' })
    // Only the failed row has one.
    expect(screen.queryByRole('button', { name: 'Retry Onboarding guide' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry Quarterly report' })).not.toBeInTheDocument()
    const listsBefore = lists
    fireEvent.click(screen.getByRole('button', { name: 'Retry Release notes' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).endsWith(`/api/ai/documents/${DOC_B}/retry`) && init?.method === 'POST'
        )
      ).toBe(true)
    )
    await waitFor(() => expect(lists).toBeGreaterThan(listsBefore))
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('a refused Retry is an error toast', async ({ skip }) => {
    if (!roleThatCan('manage', 'Document')) return skip(NOBODY_MANAGES)
    mount({
      [`POST /api/ai/documents/${DOC_B}/retry`]: errorResponse(
        409,
        'This document is pending, not failed',
        'document_not_failed'
      ),
    })
    await screen.findByRole('table', { name: 'Documents' })
    fireEvent.click(screen.getByRole('button', { name: 'Retry Release notes' }))
    await waitFor(() =>
      expect(useToastStore.getState().toasts).toEqual([
        expect.objectContaining({ message: 'This document is pending, not failed', type: 'error' }),
      ])
    )
  })

  it('someone who updates only their own documents sees no Retry on someone else’s', async ({
    skip,
  }) => {
    const role = roleWhere(a => !a.can('update', instanceOf('Document', DOCS.items[1] as never)))
    if (!role) return skip('every role of this app updates anyone’s documents')
    mount({}, makeSession({ tenant: makeTenant({ role }) }))
    await screen.findByRole('table', { name: 'Documents' })
    expect(screen.queryByRole('button', { name: 'Retry Release notes' })).not.toBeInTheDocument()
  })
})

describe('what the index still owes', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('stale embeddings: a reader who may not manage documents is told, with no button', async ({
    skip,
  }) => {
    const role = roleThatCannot('manage', 'Document')
    if (!role) return skip(EVERYONE_MANAGES)
    mount(
      { '/api/ai/documents/facets': { ...FACETS, staleEmbeddings: 3 } },
      makeSession({ tenant: makeTenant({ role }) })
    )
    expect(
      await screen.findByText(/3 documents were indexed with a different model/)
    ).toHaveTextContent('An admin can re-index them.')
    expect(screen.queryByRole('button', { name: /Re-index/ })).not.toBeInTheDocument()
  })

  it('stale embeddings: a document manager re-indexes, and the notice goes once nothing is stale', async ({
    skip,
  }) => {
    const role = roleThatCan('manage', 'Document')
    if (!role) return skip(NOBODY_MANAGES)
    let stale = 2
    const fetchMock = mount(
      {
        '/api/ai/documents/facets': () => ({ ...FACETS, staleEmbeddings: stale }),
        'POST /api/ai/documents/reembed': () => {
          stale = 0
          return new Response(
            JSON.stringify({
              embeddingModel: '@cf/baai/bge-m3',
              staleEmbeddings: 2,
              staleChunks: 9,
              enqueued: true,
            }),
            { status: 202, headers: { 'Content-Type': 'application/json' } }
          )
        },
      },
      makeSession({ tenant: makeTenant({ role }) })
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Re-index now' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes('/api/ai/documents/reembed') && init?.method === 'POST'
        )
      ).toBe(true)
    )
    // The documents family is invalidated, the facets re-read, and the count reaching 0 ends it.
    await waitFor(() =>
      expect(screen.queryByText(/indexed with a different model/)).not.toBeInTheDocument()
    )
  })

  it('missing context: a reader who may not manage documents is shown nothing — search still works for them', async ({
    skip,
  }) => {
    const role = roleThatCannot('manage', 'Document')
    if (!role) return skip(EVERYONE_MANAGES)
    mount(
      { '/api/ai/documents/facets': { ...FACETS, withoutContext: 3 } },
      makeSession({ tenant: makeTenant({ role }) })
    )
    await screen.findByRole('link', { name: 'Onboarding guide' })
    await waitFor(() => expect(screen.queryByText(/no search context yet/)).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Add context' })).not.toBeInTheDocument()
  })

  it('missing context: a document manager adds it, calling again while documents remain, and the notice goes', async ({
    skip,
  }) => {
    const role = roleThatCan('manage', 'Document')
    if (!role) return skip(NOBODY_MANAGES)
    let missing = 250
    let calls = 0
    const fetchMock = mount(
      {
        '/api/ai/documents/facets': () => ({ ...FACETS, withoutContext: missing }),
        'POST /api/ai/documents/contextualize': () => {
          calls += 1
          const body =
            calls === 1 ? { enqueued: 200, remaining: 50 } : { enqueued: 50, remaining: 0 }
          if (calls === 2) missing = 0
          return new Response(JSON.stringify(body), {
            status: 202,
            headers: { 'Content-Type': 'application/json' },
          })
        },
      },
      makeSession({ tenant: makeTenant({ role }) })
    )
    expect(await screen.findByText(/250 documents have no search context yet/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add context' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(
          ([input, init]) =>
            String(input).includes('/api/ai/documents/contextualize') && init?.method === 'POST'
        )
      ).toHaveLength(2)
    )
    await waitFor(() => expect(screen.queryByText(/no search context yet/)).not.toBeInTheDocument())
  })
})
