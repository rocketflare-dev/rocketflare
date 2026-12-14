/**
 * Home's chat section: the composer's suggested prompts, its "Connect a model" card, and its
 * hand-over to Chat. Removed with the chat feature.
 */
import { fireEvent, screen } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import { kitUi } from '@/ui/kit'
import HomeComposer, {
  friendlyTitle,
  suggestedPrompts,
  TITLE_MAX,
} from '@/ui/pages/chat/HomeComposer'
import {
  IDS,
  jsonResponse,
  makeSession,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'
import { at, DOC, member, renderSection, summary } from './helpers/home-summary'

// The kit's query families as the app's UI assembly merges them: the app's view of the keys.
const { queryKeys } = kitUi

describe('HomeComposer', () => {
  it('reads a machine-made title as nothing, and a file name as words', () => {
    expect(friendlyTitle('Summary 2026-09-17 08:31')).toBeNull()
    expect(friendlyTitle('2026-09-17')).toBeNull()
    expect(friendlyTitle('fleet_maintenance_schedule.pdf')).toBe('fleet maintenance schedule')
    expect(friendlyTitle('Board minutes 2026-09-17')).toBe('Board minutes 2026-09-17')
    const long = friendlyTitle('A'.repeat(TITLE_MAX + 20))
    expect(long).toHaveLength(TITLE_MAX)
    expect(long?.endsWith('…')).toBe(true)
  })

  // The prompts' wording is the app's: these hold their shape, one prompt per readable title,
  // built from that title, never from a machine-made one.
  const MACHINE = 'Summary 2026-09-17 08:31'

  it('skips machine-made titles, and falls back to one plain prompt', () => {
    const doc = DOC
    const fromTitle = suggestedPrompts([{ ...doc, id: 'a', title: MACHINE }, doc])
    expect(fromTitle).toHaveLength(1)
    expect(fromTitle[0]).toContain(DOC.title)
    const plain = suggestedPrompts([{ ...doc, title: MACHINE }])
    expect(plain).toHaveLength(1)
    expect(plain[0]?.trim()).not.toBe('')
    expect(plain[0]).not.toContain(MACHINE)
  })

  it('suggests prompts from indexed documents only', () => {
    const doc = DOC
    const prompts = suggestedPrompts([doc, { ...doc, id: 'x', title: 'Draft', status: 'pending' }])
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(DOC.title)
    expect(suggestedPrompts(undefined)).toEqual([])
  })

  it('becomes "Connect a model" with a link to AI settings when no model resolves', async () => {
    renderSection(<HomeComposer />, summary({ chat: { ready: false } }))
    expect(await screen.findByRole('heading', { name: 'Connect a model' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Connect a model' })).toHaveAttribute(
      'href',
      '/settings?tab=ai'
    )
  })

  it('tells a member to ask an administrator, with no dead link', async () => {
    renderSection(<HomeComposer />, summary({ chat: { ready: false } }), member())
    expect(await screen.findByText(/Ask an administrator/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Connect a model' })).not.toBeInTheDocument()
  })

  it('on Enter starts a conversation and opens Chat carrying the message', async () => {
    const CONVERSATION = '66666666-6666-4666-8666-666666666666'
    function ChatProbe() {
      const location = useLocation()
      return <p>Chat opened with {JSON.stringify(location.state)}</p>
    }
    const data = summary()
    const fetch = stubFetch({
      'GET /api/home/summary': data,
      'POST /api/chat/conversations': jsonResponse({
        id: CONVERSATION,
        tenantId: IDS.tenant,
        userId: IDS.user,
        title: 'New conversation',
        provider: 'anthropic',
        model: 'claude',
        lastMessageAt: null,
        createdAt: at,
        updatedAt: at,
      }),
    })
    const { queryClient } = renderWithProviders(
      <Routes>
        <Route path="/" element={<HomeComposer />} />
        <Route path="/chat/:id" element={<ChatProbe />} />
      </Routes>,
      { session: makeSession() }
    )
    queryClient.setQueryData(queryKeys.home.summary, data)
    const box = await screen.findByRole('textbox', { name: 'Ask anything' })
    fireEvent.change(box, { target: { value: 'What changed this week?' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(
      await screen.findByText('Chat opened with {"chatHandOver":"What changed this week?"}')
    ).toBeInTheDocument()
    expect(
      fetch.mock.calls.some(
        ([input, init]) =>
          String(input).includes('/api/chat/conversations') && init?.method === 'POST'
      )
    ).toBe(true)
  })
})
