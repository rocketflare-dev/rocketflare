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
 */

import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { createFormFor, type FormFor } from '@rocketflare/kit-ui/components/agents/forms/registry'
import type { AgentForm } from '@rocketflare/kit-ui/components/agents/forms/types'
import { RunAgentModal } from '@rocketflare/kit-ui/components/agents/RunAgentModal'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { formFor } from '@/ui/pages/agents/forms'
import { useToastStore } from '../../../../packages/kit-ui/src/components/shared/Toast'
import {
  errorResponse,
  IDS,
  jsonResponse,
  makeSession,
  renderWithProviders,
  requestBody,
  stubFetch,
} from './helpers/renderWithProviders'

vi.mock('@rocketflare/shared/plugins', async importOriginal =>
  (await import('@rocketflare/kit-testkit/fixtures/fixture-agents')).withFixtureShared(
    await importOriginal()
  )
)

/** A plugin's hand-written form for the second fixture agent: one text box, posted as `{ topic }`. */
vi.mock('@/plugins/ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@/plugins/ui')>()
  const { z } = await import('zod')
  const { createElement } = await import('react')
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
  const plugins = [
    ...actual.uiPlugins,
    {
      shared: { id: 'fixture', label: 'Fixture' },
      agentForms: { 'fixture-agent-b': pluginForm },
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
