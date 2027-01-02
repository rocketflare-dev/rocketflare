/**
 * "Run <agent>": which form an agent gets, what a submit posts, and what each failure shows.
 *
 * The modal reads the registry its caller hands in (`formFor`); every page passes the app's
 * (`pages/agents/forms`), and so do these cases unless they say otherwise. Three rungs, in order:
 * a REGISTERED form (here a plugin's, contributed through `UiPlugin.agentForms` the way a published
 * plugin does), a form GENERATED from the agent's JSON Schema (`schemaForm`, the rung every agent
 * without a hand-written form lands on), and the JSON textarea. Typing must keep the same input mounted: `schemaForm`
 * returns a new `Component` per call, so the modal builds the form once, and a regression here is
 * an input that loses focus after every keystroke.
 *
 * Then the two registries a unit's agent reaches through its UI half, in this file because both need
 * the fixture plugin in the barrel before the app loads, and one mocking file loads the app once:
 *
 * - **Every page that opens "Run <agent>" gives it the APP's forms registry**: the agents list, an
 *   agent's page and Home's runs section. There `formFor` answers a marker form for every agent, so
 *   a caller that built its own registry, or passed none, shows the fixture agent's schema field
 *   instead and fails.
 * - **The outputs registry (`pages/agents/outputs`) as the run page's Output tab reads it**: a unit's
 *   typed view for its agent (`UiPlugin.agentOutputs`, its component from a lazy module) renders a
 *   settled output that parses, with a raw JSON view in its menu; one that does not parse falls
 *   through to the JSON. An example agent's own view is its example's test, in `packages/kit-examples`.
 */

import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { createFormFor, type FormFor } from '@rocketflare/kit-ui/components/agents/forms/registry'
import type { AgentForm } from '@rocketflare/kit-ui/components/agents/forms/types'
import { RunAgentModal } from '@rocketflare/kit-ui/components/agents/RunAgentModal'
import { useToastStore } from '@rocketflare/kit-ui/components/shared'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { kitUi } from '@/ui/kit'
import AgentPage from '@/ui/pages/agents/AgentPage'
import AgentsPage from '@/ui/pages/agents/AgentsPage'
import { formFor } from '@/ui/pages/agents/forms'
import HomeRuns from '@/ui/pages/agents/HomeRuns'
import { RunOutputTab } from '@/ui/pages/agents/run/output/RunOutputTab'
import {
  errorResponse,
  IDS,
  jsonResponse,
  makeSession,
  paged,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

// The kit's query families as the app's UI assembly merges them: the app's view of the keys.
const { queryKeys } = kitUi

vi.mock('@rocketflare/shared/plugins', async importOriginal =>
  (await import('@rocketflare/kit-testkit/fixtures/fixture-agents')).withFixtureShared(
    await importOriginal()
  )
)

/** The app's forms registry, its `formFor` a spy over the real one. */
vi.mock('@/ui/pages/agents/forms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/pages/agents/forms')>()
  return { ...actual, formFor: vi.fn(actual.formFor) }
})

/**
 * A plugin's hand-written form for the second fixture agent (one text box, posted as `{ topic }`),
 * and its output view for the first: `{ answer }`, shown as a paragraph.
 */
vi.mock('@/plugins/ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@/plugins/ui')>()
  const { z } = await import('zod')
  const { createElement, lazy } = await import('react')
  const pluginForm = {
    initial: '',
    schema: z
      .string()
      .min(1, 'Name a topic')
      .transform(topic => ({ topic })),
    Component: ({ value, onChange }: { value: string; onChange: (v: string) => void }) =>
      createElement('label', null, 'Plugin topic', [
        createElement('input', {
          key: 'input',
          value,
          onChange: (e: { target: { value: string } }) => onChange(e.target.value),
        }),
      ]),
  }
  const View = lazy(async () => ({
    default: ({ output }: { output: { answer: string } }) =>
      createElement('p', null, `Answer: ${output.answer}`),
  }))
  const plugins = [
    ...actual.uiPlugins,
    {
      shared: { id: 'fixture', label: 'Fixture' },
      agentForms: { 'fixture-agent-b': pluginForm },
      agentOutputs: {
        'fixture-agent': { schema: z.object({ answer: z.string().min(1) }), Component: View },
      },
    },
  ]
  return { ...actual, UI_PLUGINS: plugins, uiPlugins: plugins }
})

const RUN_ID = '99999999-9999-4999-8999-999999999999'

const QUESTION_SCHEMA = {
  type: 'object',
  properties: { question: { type: 'string', title: 'Question' } },
  required: ['question'],
}

const agent = {
  key: FIXTURE_AGENT,
  title: 'Fixture agent',
  description: 'A test fixture agent.',
  promptKey: FIXTURE_AGENT,
  exclusive: true,
  approvers: 'requester' as const,
  inputJsonSchema: QUESTION_SCHEMA,
}

/** The same agent with no schema the renderer accepts: the JSON textarea. */
const jsonAgent = { ...agent, inputJsonSchema: null }

/** The plugin's agent: it HAS a schema, and the registered form still wins. */
const pluginAgent = {
  ...agent,
  key: FIXTURE_AGENT_B,
  title: 'Fixture agent B',
  promptKey: FIXTURE_AGENT_B,
  exclusive: false,
}

const run = (agentKey: string, input: unknown) => ({
  id: RUN_ID,
  tenantId: IDS.tenant,
  agentKey,
  status: 'queued',
  input,
  output: null,
  error: null,
  requestedByUserId: IDS.user,
  instanceId: RUN_ID,
  attempt: 0,
  startedAt: null,
  finishedAt: null,
  cancelRequestedAt: null,
  createdAt: '2025-06-01T00:00:00Z',
  deduplicated: false,
})

function mount(
  props: {
    agent: typeof agent | typeof jsonAgent | typeof pluginAgent | null
    /** The registry the caller hands in; the app's (`pages/agents/forms`) unless given. */
    formFor?: FormFor
  },
  routes: Parameters<typeof stubFetch>[0] = {}
) {
  const fetchMock = stubFetch(routes)
  const onStarted = vi.fn()
  const onClose = vi.fn()
  renderWithProviders(
    <RunAgentModal
      agent={props.agent}
      formFor={props.formFor ?? formFor}
      onClose={onClose}
      onStarted={onStarted}
    />,
    { session: makeSession() }
  )
  return { fetchMock, onStarted, onClose }
}

const submit = () => fireEvent.submit(document.getElementById('run-agent-form') as HTMLFormElement)

const posts = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.filter(
    ([input, init]) => init?.method === 'POST' && String(input).includes('/api/agents/runs')
  )

describe('RunAgentModal with a schema-generated form', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    useToastStore.setState({ toasts: [] })
  })

  it('keeps the same field mounted and focused while typing', async () => {
    stubFetch({})
    renderWithProviders(
      <RunAgentModal agent={agent} formFor={formFor} onClose={() => {}} onStarted={() => {}} />,
      {
        session: makeSession(),
      }
    )
    const field = (await screen.findByLabelText(/Question/)) as HTMLInputElement
    field.focus()
    fireEvent.change(field, { target: { value: 'H' } })
    fireEvent.change(screen.getByLabelText(/Question/), { target: { value: 'Ho' } })

    const after = screen.getByLabelText(/Question/) as HTMLInputElement
    expect(after).toBe(field)
    expect(after.value).toBe('Ho')
    expect(document.activeElement).toBe(field)
  })

  it('posts the agent key and the parsed fields, then hands the run to the caller', async () => {
    const { fetchMock, onStarted } = mount(
      { agent },
      { 'POST /api/agents/runs': () => jsonResponse(run(FIXTURE_AGENT, { question: 'Why' }), 202) }
    )
    expect(screen.getByText('Run Fixture agent')).toBeInTheDocument()
    expect(screen.getByText('A test fixture agent.')).toBeInTheDocument()
    expect(screen.getByText(/One at a time/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Input (JSON)')).toBeNull()
    fireEvent.change(await screen.findByLabelText(/Question/), { target: { value: 'Why' } })
    submit()

    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1))
    expect(requestBody(fetchMock, 'POST /api/agents/runs')).toEqual({
      agentKey: FIXTURE_AGENT,
      input: { question: 'Why' },
    })
    expect(onStarted.mock.calls[0]?.[0]).toMatchObject({ id: RUN_ID, agentKey: FIXTURE_AGENT })
  })

  it('puts a 400 field issue back on the field and toasts the message', async () => {
    const { onStarted } = mount(
      { agent },
      {
        'POST /api/agents/runs': () =>
          jsonResponse(
            {
              error: 'Invalid input',
              statusCode: 400,
              code: 'validation_failed',
              details: [{ path: ['input', 'question'], message: 'Ask a longer question' }],
            },
            400
          ),
      }
    )
    fireEvent.change(await screen.findByLabelText(/Question/), { target: { value: 'W' } })
    submit()

    expect(await screen.findByText('Ask a longer question')).toBeInTheDocument()
    expect(useToastStore.getState().toasts.map(t => t.message)).toContain('Invalid input')
    expect(screen.getByLabelText(/Question/)).toBeInTheDocument()
    expect(onStarted).not.toHaveBeenCalled()
  })

  it('replaces the form with the not-configured empty state on a 503, without a toast', async () => {
    mount(
      { agent },
      {
        'POST /api/agents/runs': () =>
          errorResponse(503, 'Agent runs are not configured', 'agent_runs_not_configured'),
      }
    )
    fireEvent.change(await screen.findByLabelText(/Question/), { target: { value: 'Why' } })
    submit()

    expect(await screen.findByText('Agent runs are not configured')).toBeInTheDocument()
    expect(screen.getByText(/AGENT_RUN_WORKFLOW/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Question/)).toBeNull()
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('renders nothing with no agent', () => {
    mount({ agent: null })
    expect(document.getElementById('run-agent-form')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Run' })).toBeNull()
  })
})

describe('RunAgentModal with a registered form', () => {
  afterEach(() => vi.unstubAllGlobals())

  it("uses a plugin's registered form over the agent's schema and posts its parsed draft", async () => {
    const { fetchMock, onStarted } = mount(
      { agent: pluginAgent },
      {
        'POST /api/agents/runs': () => jsonResponse(run(FIXTURE_AGENT_B, { topic: 'Tides' }), 202),
      }
    )
    expect(await screen.findByLabelText('Plugin topic')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Question/)).toBeNull()
    expect(screen.queryByText(/One at a time/)).toBeNull()

    // The form's own schema runs before anything is posted.
    submit()
    await waitFor(() => expect(screen.getByLabelText('Plugin topic')).toBeInTheDocument())
    expect(posts(fetchMock)).toHaveLength(0)

    fireEvent.change(screen.getByLabelText('Plugin topic'), { target: { value: 'Tides' } })
    submit()
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1))
    expect(requestBody(fetchMock, 'POST /api/agents/runs')).toEqual({
      agentKey: FIXTURE_AGENT_B,
      input: { topic: 'Tides' },
    })
  })
})

describe('RunAgentModal with the JSON fallback', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('refuses text that is not JSON without posting, then posts the parsed object', async () => {
    const { fetchMock, onStarted } = mount(
      { agent: jsonAgent },
      {
        'POST /api/agents/runs': () => jsonResponse(run(FIXTURE_AGENT, { question: 'Why' }), 202),
      }
    )
    const box = await screen.findByLabelText('Input (JSON)')
    expect(screen.getByText(/This agent has no form yet/)).toBeInTheDocument()

    fireEvent.change(box, { target: { value: '{ not json' } })
    submit()
    expect(await screen.findByText('Input must be valid JSON')).toBeInTheDocument()
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(posts(fetchMock)).toHaveLength(0)

    fireEvent.change(box, { target: { value: '{ "question": "Why" }' } })
    submit()
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1))
    expect(requestBody(fetchMock, 'POST /api/agents/runs')).toEqual({
      agentKey: FIXTURE_AGENT,
      input: { question: 'Why' },
    })
  })
})

describe('RunAgentModal with a registry of its own', () => {
  afterEach(() => vi.unstubAllGlobals())

  it("reads only the registry it is given: with an empty one the plugin's agent gets its schema form", async () => {
    mount({ agent: pluginAgent, formFor: createFormFor({}) })
    expect(await screen.findByLabelText(/Question/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Plugin topic')).toBeNull()
  })

  it("a hand-written form in the given registry wins over the agent's schema", async () => {
    const handWritten: AgentForm = {
      initial: '',
      schema: z.string(),
      Component: () => <p>A hand-written form</p>,
    }
    mount({ agent, formFor: createFormFor({ [FIXTURE_AGENT]: handWritten }) })
    expect(await screen.findByText('A hand-written form')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Question/)).toBeNull()
  })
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
  const marker: AgentForm = {
    initial: '',
    schema: z.string(),
    Component: () => <p>The app registry form</p>,
  }
  beforeEach(() => {
    vi.mocked(formFor).mockClear()
    vi.mocked(formFor).mockImplementation(() => marker)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    // Back to the real registry.
    vi.mocked(formFor).mockReset()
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

const tab = (output: unknown) =>
  renderWithProviders(
    <RunOutputTab agentKey={FIXTURE_AGENT} runId={RUN_ID} pending={false} output={output} />,
    { session: makeSession() }
  )

describe('the outputs registry', () => {
  afterEach(() => vi.unstubAllGlobals())

  it("renders a unit's typed view of the output, loaded from its lazy module", async () => {
    stubFetch({ '/api/feedback': { items: [] } })
    tab({ answer: 'Volcanoes erupt.' })
    expect(await screen.findByText('Answer: Volcanoes erupt.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show raw JSON' })).toBeInTheDocument()
  })

  it('shows an output its schema refuses as JSON', async () => {
    stubFetch({ '/api/feedback': { items: [] } })
    tab({ unexpected: true })
    expect(await screen.findByText(/"unexpected": true/)).toBeInTheDocument()
    expect(screen.queryByText(/^Answer:/)).not.toBeInTheDocument()
  })
})
