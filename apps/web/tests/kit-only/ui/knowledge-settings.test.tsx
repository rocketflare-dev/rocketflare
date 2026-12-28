/**
 * Settings → Knowledge → Facts: turning facts on asks first and says what bounds the cost; where whoever runs the app
 * decided, the switch is off limits and says so.
 */
import type { KnowledgeSettings as Settings } from '@rocketflare/kit-contracts/ai/knowledge-settings'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import KnowledgeSettings from '@/ui/pages/settings/Knowledge'
import { makeSession, renderWithProviders, stubFetch } from '../../ui/helpers/renderWithProviders'

afterEach(() => vi.unstubAllGlobals())

const answer = (over: Partial<Settings['facts']> = {}): Settings => ({
  facts: {
    enabled: false,
    decidedBy: 'organisation',
    entityTypes: [
      {
        type: 'crm.customer',
        label: 'Customer',
        facts: [{ key: 'account_manager', description: null }],
      },
    ],
    documents: { total: 3, unread: 0, waiting: 0, ...COSTS },
    ...over,
  },
  spend: {
    factsLast30DaysMicrocents: 4_200_000_000,
    factsUnpricedCalls: 0,
    knowledgeTodayMicrocents: 0,
    dailyLimitUsd: 5,
  },
})

const COSTS = { unreadCostMicrocents: 12_000_000, allCostMicrocents: 40_000_000 }

function show(settings: Settings) {
  const sent: unknown[] = []
  stubFetch({
    'POST /api/ai/knowledge/facts/read': (init: RequestInit | undefined) => {
      sent.push(JSON.parse(String(init?.body)))
      const { total, unread } = settings.facts.documents
      return {
        ...settings,
        facts: {
          ...settings.facts,
          documents: { total, unread: 0, waiting: unread, ...COSTS },
        },
      }
    },
    'PUT /api/ai/knowledge/facts': (init: RequestInit | undefined) => {
      const body = JSON.parse(String(init?.body)) as { enabled: boolean }
      sent.push(body)
      return { ...settings, facts: { ...settings.facts, enabled: body.enabled } }
    },
    '/api/ai/knowledge': settings,
  })
  renderWithProviders(<KnowledgeSettings />, { session: makeSession() })
  return sent
}
const toggle = () => screen.findByRole('checkbox', { name: /Read facts from documents/ })

describe('Settings → Knowledge → Facts', () => {
  it('asks before turning facts on, naming the daily limit', async () => {
    const sent = show(answer())
    const user = userEvent.setup()
    await user.click(await toggle())
    expect(sent).toEqual([])
    expect(screen.getByText(/stops for the day at \$5\.00/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Turn on' }))
    await waitFor(() => expect(sent).toEqual([{ enabled: true }]))
    await waitFor(async () => expect(await toggle()).toBeChecked())
  })

  it('turns them off without asking', async () => {
    const sent = show(answer({ enabled: true }))
    await userEvent.setup().click(await toggle())
    await waitFor(() => expect(sent).toEqual([{ enabled: false }]))
  })

  it('is off limits when a global admin decided', async () => {
    show(answer({ enabled: true, decidedBy: 'platform' }))
    expect(await toggle()).toBeDisabled()
  })

  it('shows what facts are about and what they cost', async () => {
    show(answer())
    expect(await screen.findByText('Customer')).toBeVisible()
    expect(screen.getByText('account manager')).toBeVisible()
    expect(screen.getByText('$42.0000')).toBeVisible()
  })

  it('asks before reading the documents already here, then says they are being read', async () => {
    const sent = show(
      answer({ enabled: true, documents: { total: 40, unread: 12, waiting: 0, ...COSTS } })
    )
    const user = userEvent.setup()
    expect(
      await screen.findByText("12 documents of 40 not read with today's model and fact types.")
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Read 12 documents' }))
    expect(sent).toEqual([])
    expect(screen.getByText(/carries on the next day/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Read them' }))
    expect(await screen.findByText(/Reading 12 documents/)).toBeVisible()
    expect(sent).toEqual([{ again: false }])
    expect(screen.queryByRole('button', { name: /^Read \d/ })).toBeNull()
  })

  it('reads all again only after naming how many and the likely cost', async () => {
    const sent = show(
      answer({ enabled: true, documents: { total: 40, unread: 0, waiting: 0, ...COSTS } })
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Read all again' }))
    expect(sent).toEqual([])
    expect(screen.getByText('Read all 40 documents again?')).toBeVisible()
    expect(screen.getByText(/costs about \$0\.40.*confirmed or rejected stay/)).toBeVisible()
    const [, confirm] = screen.getAllByRole('button', { name: 'Read all again' })
    await user.click(confirm as HTMLElement)
    await waitFor(() => expect(sent).toEqual([{ again: true }]))
  })

  it.each([
    ['facts are off', { enabled: false }],
    ['nothing would be collected', { enabled: true, entityTypes: [] }],
  ])('offers no reading while %s', async (_when, over) => {
    show(answer({ documents: { total: 40, unread: 12, waiting: 0, ...COSTS }, ...over }))
    await toggle()
    expect(screen.queryByText('Documents already here')).toBeNull()
  })

  it('says when nothing would be collected', async () => {
    show(answer({ entityTypes: [] }))
    expect(await screen.findByText(/turning facts on reads nothing/)).toBeVisible()
  })
})
