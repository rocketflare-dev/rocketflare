/**
 * The example sales domain's `leads` command, run in-process against a recorded answer: a domain's
 * CLI test is written with the kit's test context (`@rocketflare/kit-testkit/fixtures/cli`), not a
 * copy of the kit's own helpers. The command parses only its domain's own schema, so the context
 * needs none of the app's contracts.
 */
import { commandTestContext, jsonResponse } from '@rocketflare/kit-testkit/fixtures/cli'
import { describe, expect, it } from 'vitest'
import { runLeadsList } from './index'

const lead = {
  id: '11111111-2222-4333-8444-555555555555',
  tenantId: '11111111-2222-4333-8444-555555555556',
  name: 'Ada Lovelace',
  company: 'Analytical Engines',
  notes: '',
  stage: 'qualified',
  score: 87,
  ownerUserId: null,
  owner: null,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-02T10:00:00.000Z',
}
const body = { items: [lead], pagination: { page: 2, pageSize: 1, total: 3, totalPages: 3 } }

describe('example-sales leads', () => {
  it('lists the leads as a table, asking for the page it was given', async () => {
    const t = await commandTestContext({
      routes: { '/api/example-sales/leads': () => jsonResponse(body) },
    })
    await runLeadsList(t.ctx, { page: '2', pageSize: '1' })
    expect(t.calls[0].url.searchParams.get('page')).toBe('2')
    expect(t.out.content()).toMatch(/Ada Lovelace.*Analytical Engines.*Qualified.*87/)
  })

  it('prints the server’s JSON as it came under --json', async () => {
    const t = await commandTestContext({
      json: true,
      routes: { '/api/example-sales/leads': () => jsonResponse(body) },
    })
    await runLeadsList(t.ctx)
    expect(JSON.parse(t.out.content())).toEqual(body)
  })
})
