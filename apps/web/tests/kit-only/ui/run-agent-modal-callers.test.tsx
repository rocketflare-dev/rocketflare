/**
 * Every page that opens "Run <agent>" gives it the APP's forms registry (`pages/agents/forms`):
 * the agents list, an agent's page and Home's runs section. The registry is replaced here by one
 * that answers a marker form for every agent, so a caller that built its own registry, or passed
 * none, shows the fixture agent's schema field instead and fails.
 */

import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { fireEvent, screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { kitUi } from '@/ui/kit'
import AgentPage from '@/ui/pages/agents/AgentPage'
import AgentsPage from '@/ui/pages/agents/AgentsPage'
import { formFor } from '@/ui/pages/agents/forms'
import HomeRuns from '@/ui/pages/agents/HomeRuns'
import {
  makeSession,
  paged,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

// The kit's query families as the app's UI assembly merges them: the app's view of the keys.
const { queryKeys } = kitUi

vi.mock('@rocketflare/shared/plugins', async importOriginal =>
  (await import('@rocketflare/kit-testkit/fixtures/fixture-agents')).withFixtureShared(
    await importOriginal()
  )
)

vi.mock('@/ui/pages/agents/forms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/pages/agents/forms')>()
  const { z } = await import('zod')
  const { createElement } = await import('react')
  const marker = {
    initial: '',
    schema: z.string(),
    Component: () => createElement('p', null, 'The app registry form'),
  }
  return { ...actual, formFor: vi.fn(() => marker) }
})

const AGENTS = {
  items: [
    {
      key: FIXTURE_AGENT,
      title: 'Fixture agent',
      description: 'A test fixture agent.',
      promptKey: FIXTURE_AGENT,
      exclusive: true,
      inputJsonSchema: {
        type: 'object',
        properties: { text: { type: 'string', title: 'Fixture text' } },
        required: ['text'],
      },
    },
  ],
}

const ROUTES = {
  '/api/agents': AGENTS,
  '/api/agents/runs': paged([]),
  '/api/agents/stats': { since: '2025-05-02T00:00:00Z', items: [] },
  '/api/agents/interrupts': paged([]),
}

function expectAppForm() {
  return screen.findByText('The app registry form').then(found => {
    expect(found).toBeInTheDocument()
    expect(screen.queryByLabelText(/Fixture text/)).toBeNull()
    expect(vi.mocked(formFor)).toHaveBeenCalledWith(expect.objectContaining({ key: FIXTURE_AGENT }))
  })
}

describe("the run modal's callers pass the app's forms registry", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.mocked(formFor).mockClear()
  })

  it('the agents list', async () => {
    stubFetch(ROUTES)
    renderWithProviders(
      <Routes>
        <Route path="/agents" element={<AgentsPage />} />
      </Routes>,
      { session: makeSession(), route: '/agents' }
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Run Fixture agent' }))
    await expectAppForm()
  })

  it("an agent's page", async () => {
    stubFetch(ROUTES)
    renderWithProviders(
      <Routes>
        <Route path="/agents/:agentKey" element={<AgentPage />} />
      </Routes>,
      { session: makeSession(), route: `/agents/${FIXTURE_AGENT}` }
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }))
    await expectAppForm()
  })

  it("Home's runs section", async () => {
    const days = Array.from({ length: 14 }, (_, i) => ({
      date: `2025-05-${String(i + 10).padStart(2, '0')}`,
      succeeded: 0,
      failed: 0,
      cancelled: 0,
      active: 0,
    }))
    const summary = {
      chat: null,
      agents: { previous: { runs: 0, succeeded: 0 }, byAgent: [], days, recent: [] },
      knowledge: null,
      team: null,
      spend: null,
      activity: null,
    }
    stubFetch({ 'GET /api/home/summary': summary, 'GET /api/agents': AGENTS })
    const { queryClient } = renderWithProviders(<HomeRuns />, { session: makeSession() })
    queryClient.setQueryData(queryKeys.home.summary, summary)
    fireEvent.click(await screen.findByRole('button', { name: 'Fixture agent' }))
    await expectAppForm()
  })
})
