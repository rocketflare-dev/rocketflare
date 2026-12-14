/**
 * `/documents`: the ingest form counts characters against `INGEST_TEXT_MAX_CHARS`, validates
 * with the shared schema and POSTs the exact body (then says so and clears); the upload tab refuses
 * a wrong type or an oversized file before any request and POSTs the chosen file as multipart to
 * `/api/uploads` (the `documents` target: presign, PUT, confirm) with the optional title; the table shows status badges with the
 * failure reason, every title linking to the viewer, a download link only for uploaded originals,
 * and only offers delete on own rows
 * (any row for admin+); a failed row offers Retry (owner or admin+), which posts, re-reads the
 * list and toasts only on an error. Search lives on `/search` (`search-page.test.tsx`).
 */
import {
  DOCUMENT_UPLOAD_ACCEPT,
  INGEST_TEXT_MAX_CHARS,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { MAX_UPLOAD_BYTES } from '@rocketflare/kit-contracts/files'
import {
  roleCan,
  roleThatCan,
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
const NOBODY_MANAGES = 'no role of this app manages documents'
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
    const fetchMock = mount({
      'POST /api/ai/documents/ingest': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body)) as { title: string; text: string }
        return jsonResponse(
          { ...doc({ title: body.title, sizeBytes: body.text.length }), deduplicated: false },
          201
        )
      },
    })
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
    expect(await screen.findByRole('status')).toHaveTextContent('"Handbook" indexed (3 passages)')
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
    fireEvent.click(await screen.findByRole('tab', { name: 'Upload file' }))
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

  it('refuses a wrong type or an oversized file before any request', async () => {
    const fetchMock = mount(uploadRoutes(doc()))
    fireEvent.click(await screen.findByRole('tab', { name: 'Upload file' }))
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

  it('shows status badges with the failure reason, a download link for originals, delete only on own rows', async ({
    skip,
  }) => {
    if (!roleThatCan('manage', 'Document')) return skip(NOBODY_MANAGES)
    mount()
    const table = await screen.findByRole('table', { name: 'Documents' })
    expect(within(table).getByText('Indexed')).toBeInTheDocument()
    expect(within(table).getByText('Indexing')).toBeInTheDocument()
    expect(within(table).getByText('PDF')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download Quarterly report' })).toHaveAttribute(
      'href',
      `/api/files/${FILE_ID}`
    )
    expect(
      screen.queryByRole('link', { name: 'Download Onboarding guide' })
    ).not.toBeInTheDocument()
    expect(within(table).getByText('Failed')).toHaveAttribute(
      'title',
      'Embeddings provider timed out'
    )
    // Every title opens the viewer — including a pending row, whose state the viewer explains and
    // whose uploaded original is already readable while the text converts.
    expect(screen.getByRole('link', { name: 'Onboarding guide' })).toHaveAttribute(
      'href',
      `/documents/${DOC_A}`
    )
    expect(screen.getByRole('link', { name: 'Quarterly report' })).toHaveAttribute(
      'href',
      `/documents/${DOC_C}`
    )
    expect(screen.getByRole('button', { name: 'Delete Onboarding guide' })).toBeInTheDocument()
    // A manager holds `delete Document`: every row is deletable
    expect(screen.getByRole('button', { name: 'Delete Release notes' })).toBeInTheDocument()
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
        mount(GROUPS, makeSession({ tenant: makeTenant({ role }) }))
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
        })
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
