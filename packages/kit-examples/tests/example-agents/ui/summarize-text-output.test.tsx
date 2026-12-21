/**
 * The `summarize-text` example's typed output view (`ui/outputs/summarize-text.tsx`), as the run
 * page's Output tab renders it from the domain's `agentOutputs`: the summary, its key points and
 * the link to the indexed document; and the artifacts fallback derived from the same output.
 */
import { EXAMPLE_SUMMARIZE_TEXT_AGENT } from '@rocketflare/kit-examples/example-agents/shared'
import { exampleAgentsUi } from '@rocketflare/kit-examples/example-agents/web/ui'
import { renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { screen } from '@testing-library/react'
import { Suspense } from 'react'
import { describe, expect, it } from 'vitest'

const RUN_ID = '99999999-9999-4999-8999-999999999999'
const DOC = '55555555-5555-4555-8555-555555555555'
const OUTPUT = { summary: 'Short summary', keyPoints: ['One', 'Two'], documentId: DOC }

describe('the summarize-text output view', () => {
  const entry = exampleAgentsUi.agentOutputs?.[EXAMPLE_SUMMARIZE_TEXT_AGENT]

  it('parses the output with the shared schema and renders it from its lazy module', async () => {
    if (!entry) throw new Error('example-agents registers no output view for summarize-text')
    const parsed = entry.schema.safeParse(OUTPUT)
    expect(parsed.success).toBe(true)
    expect(entry.schema.safeParse({ summary: '' }).success).toBe(false)
    renderWithProviders(
      <Suspense fallback={null}>
        <entry.Component output={parsed.data} runId={RUN_ID} />
      </Suspense>
    )
    expect(await screen.findByText('Short summary')).toBeInTheDocument()
    expect(screen.getByText('One')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Open the indexed document/ })).toHaveAttribute(
      'href',
      `/documents/${DOC}`
    )
  })

  it('derives the summary and the indexed document as artifacts, for a run that stored none', () => {
    expect(entry?.artifacts?.(OUTPUT, RUN_ID).map(a => [a.id, a.kind])).toEqual([
      [`${RUN_ID}:summary`, 'markdown'],
      [`${RUN_ID}:document`, 'document'],
    ])
  })
})
