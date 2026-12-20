/**
 * The UI fixtures for an agent run and an upload ticket answer what their routes answer: each
 * parses against its contract's schema (the app's `agentRunWithEventsSchema`, the uploads route's
 * response), and a page that follows a run renders from `makeAgentRun()` as served.
 */
import { createUploadResponseSchema } from '@rocketflare/kit-contracts/uploads'
import { useAgentRun } from '@rocketflare/kit-ui/hooks/useAgents'
import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { testAppKitUi } from '../../src/fixtures/test-app'
import { makeAgentRun, makeUploadTicket, stubFetch } from '../../src/fixtures/ui'
import { renderWithProviders } from '../../src/integration'

describe('makeAgentRun', () => {
  it('parses against the app’s run-with-events schema, as served', () => {
    const schema = testAppKitUi().contracts.agents.agentRunWithEventsSchema
    const run = makeAgentRun()
    expect(schema.parse(JSON.parse(JSON.stringify(run)))).toEqual(run)
    expect(run.events).toHaveLength(1)
  })

  it('takes overrides, and refuses one the schema refuses', () => {
    expect(makeAgentRun({ status: 'succeeded', output: { checked: 3 } }).status).toBe('succeeded')
    expect(() => makeAgentRun({ attempt: -1 })).toThrow()
  })

  it('a page following the run renders from it', async () => {
    const run = makeAgentRun({ status: 'awaiting_input' })
    stubFetch({ [`GET /api/agents/runs/${run.id}`]: run })
    function RunStatus() {
      const { data } = useAgentRun(run.id)
      return <p>{data ? `${data.status}: ${data.events[0]?.type}` : 'loading'}</p>
    }
    renderWithProviders(<RunStatus />)
    await waitFor(() => expect(screen.getByText('awaiting_input: step')).toBeInTheDocument())
  })
})

describe('makeUploadTicket', () => {
  it('parses against the uploads route’s response schema, as served', () => {
    const ticket = makeUploadTicket()
    expect(createUploadResponseSchema.parse(JSON.parse(JSON.stringify(ticket)))).toEqual(ticket)
    expect(ticket.expiresAt.getTime()).toBeGreaterThan(Date.now())
  })

  it('takes overrides, and refuses one the schema refuses', () => {
    expect(makeUploadTicket({ url: 'https://storage.example.test/other' }).url).toBe(
      'https://storage.example.test/other'
    )
    expect(() => makeUploadTicket({ url: 'not a url' })).toThrow()
  })
})
