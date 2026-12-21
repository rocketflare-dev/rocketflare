/**
 * The outputs registry (`pages/agents/outputs`) as the run page's Output tab reads it: a unit's
 * typed view for its agent, contributed through `UiPlugin.agentOutputs` the way a domain or a
 * plugin does (here a plugin's, for the fixture agent, its component from a lazy module), renders a
 * settled output that parses, with a raw JSON view in its menu; an output that does not parse
 * falls through to the JSON. An example agent's own view is its example's test, in
 * `packages/kit-examples`. Kit-only: it reads the app's outputs registry, the kit's scaffold.
 */
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RunOutputTab } from '@/ui/pages/agents/run/output/RunOutputTab'
import { makeSession, renderWithProviders, stubFetch } from '../../ui/helpers/renderWithProviders'

vi.mock('@rocketflare/shared/plugins', async importOriginal =>
  (await import('@rocketflare/kit-testkit/fixtures/fixture-agents')).withFixtureShared(
    await importOriginal()
  )
)

/** A plugin's output view for the fixture agent: `{ answer }`, shown as a paragraph. */
vi.mock('@/plugins/ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@/plugins/ui')>()
  const { z } = await import('zod')
  const { createElement, lazy } = await import('react')
  const View = lazy(async () => ({
    default: ({ output }: { output: { answer: string } }) =>
      createElement('p', null, `Answer: ${output.answer}`),
  }))
  const plugins = [
    ...actual.uiPlugins,
    {
      shared: { id: 'fixture', label: 'Fixture' },
      agentOutputs: {
        'fixture-agent': { schema: z.object({ answer: z.string().min(1) }), Component: View },
      },
    },
  ]
  return { ...actual, UI_PLUGINS: plugins, uiPlugins: plugins }
})

const RUN_ID = '99999999-9999-4999-8999-999999999999'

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
