/**
 * What a tool call is called in the chat transcript. While it runs: the tool's own words
 * (`Tool.label`, a `kit.tool.label` event), else the kit's word for a kit tool, else a generic
 * label from its wire name ("Looking up opportunities"). Once its result arrives: the result's own
 * `summary` ("Found 3 open opportunities") when the tool returned one, else the running label.
 */
import { aguiRun, sseResponse } from '@rocketflare/kit-testkit/fixtures/sse'
import { renderWithProviders, stubFetch } from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toolLabel, toolResultLabel, useSendMessage } from '../../src/hooks/useChat'

describe('toolLabel: while a call runs', () => {
  it.each([
    ['search_knowledge', 'Searching the knowledge base'],
    ['crm_list_opportunities', 'Looking up opportunities'],
    ['crm_get_account', 'Looking up account'],
    ['crm_find_open_deals', 'Looking up open deals'],
    ['crm_propose_deal_stage', 'Preparing deal stage'],
    ['example_sales_leads', 'example_sales_leads'],
    ['unlabelled_tool', 'unlabelled_tool'],
    ['example_sales_get_lead', 'Looking up lead'],
    ['crm_create_ticket', 'crm_create_ticket'],
    ['crm_delete_deal', 'crm_delete_deal'],
    ['weather', 'weather'],
    ['crm_list', 'crm_list'],
  ])('%s → %s', (name, label) => {
    expect(toolLabel(name)).toBe(label)
  })
})

describe('toolResultLabel: once the result arrives', () => {
  it('takes the result’s summary, trimmed and capped', () => {
    expect(toolResultLabel('{"summary":"  Found 3 open opportunities  ","rows":[]}', 'x')).toBe(
      'Found 3 open opportunities'
    )
    expect(toolResultLabel(JSON.stringify({ summary: 'a'.repeat(300) }), 'x')).toHaveLength(140)
  })

  it.each([
    ['plain text', 'Three rows'],
    ['no summary', '{"rows":[]}'],
    ['a blank summary', '{"summary":"   "}'],
    ['a summary that is not a string', '{"summary":3}'],
    ['a JSON array', '[1,2]'],
    ['JSON null', 'null'],
    ['not a string', 4],
  ])('keeps the running label for %s', (_case, content) => {
    expect(toolResultLabel(content, 'Looking up deals')).toBe('Looking up deals')
  })
})

const CONV = '12121212-1212-4121-8121-121212121212'

function Turn() {
  const { send, turn } = useSendMessage(CONV)
  return (
    <>
      <button type="button" onClick={() => send('Hi')}>
        Send
      </button>
      <ul>
        {turn.toolSteps.map(step => (
          <li key={step.id}>
            {step.label}
            {step.done ? ' (done)' : ''}
          </li>
        ))}
      </ul>
    </>
  )
}

describe('the turn’s tool rows', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('labels a call in its own words, a generic one or its result’s summary', async () => {
    stubFetch({
      [`POST /api/chat/conversations/${CONV}/messages`]: () =>
        sseResponse(
          aguiRun({
            conversationId: CONV,
            userMessageId: '56565656-5656-4565-8565-565656565656',
            assistantMessageId: '34343434-3434-4343-8343-343434343434',
            tools: [
              { id: 't1', name: 'crm_list_opportunities', result: '{"rows":[]}' },
              {
                id: 't2',
                name: 'crm_get_account',
                result: '{"summary":"Found Acme","account":{}}',
              },
              { id: 't3', name: 'crm_lookup', label: 'Checking the pipeline', result: 'ok' },
            ],
            unterminated: true,
          })
        ),
    })
    renderWithProviders(<Turn />)
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Looking up opportunities (done)')).toBeInTheDocument()
    expect(await screen.findByText('Found Acme (done)')).toBeInTheDocument()
    expect(await screen.findByText('Checking the pipeline (done)')).toBeInTheDocument()
  })
})
