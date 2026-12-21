/**
 * The `summarize-text` example agent through `/api/agents`: listed with its own prompt key, its
 * input schema renders a required `text` field, and an enqueue stores the input with the schema's
 * defaults applied (`style: 'bullets'`, `index: false`). The route behaviour every agent shares —
 * enqueue, dedupe, validation, visibility, cancel, reconcile — is the kit's, on its fixture agent.
 *
 * Under the kit's default matrix, as the other examples' tests: it acts as a role that may start a
 * run, whichever that is in the matrix's cells.
 */

import {
  EXAMPLE_SUMMARIZE_TEXT_AGENT,
  EXAMPLE_SUMMARIZE_TEXT_PROMPT,
} from '@rocketflare/kit-examples/example-agents/shared'
import {
  SUMMARY_TITLE_MAX_CHARS,
  summaryDocumentTitle,
} from '@rocketflare/kit-examples/example-agents/web/server/summarize-text'
import {
  createTestEnv,
  createTestSession,
  createTestTenantWithUser,
  json,
  request,
  roleThatCan,
  sessionCookieHeader,
  setupTestDatabase,
  withKitDefaultRoles,
} from '@rocketflare/kit-testkit/integration'
import { describe, expect, it } from 'vitest'

withKitDefaultRoles()

const db = setupTestDatabase()
const NOBODY = 'no role of this app may start an agent run'

/** Someone who may start a run (the app's matrix decides who), or null when no role may. */
async function actor() {
  const role = roleThatCan('create', 'AgentRun')
  if (!role) return null
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return {
    user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

describe('summarize-text through /api/agents', () => {
  it('is listed with its prompt key, exclusive, and a schema the field renderer turns into a required text field', async ({
    skip,
  }) => {
    const a = await actor()
    if (!a) return skip(NOBODY)
    const body = await json<{ items: Array<{ key: string; inputJsonSchema?: unknown }> }>(
      await request('/api/agents', { headers: a.cookie })
    )
    const summarize = body.items.find(i => i.key === EXAMPLE_SUMMARIZE_TEXT_AGENT)
    expect(summarize).toEqual(
      expect.objectContaining({
        key: EXAMPLE_SUMMARIZE_TEXT_AGENT,
        promptKey: EXAMPLE_SUMMARIZE_TEXT_PROMPT,
        exclusive: true,
        title: expect.any(String),
      })
    )
    // The schema the run form is built from: `text` is a required string field.
    expect(summarize?.inputJsonSchema).toMatchObject({
      type: 'object',
      properties: { text: { type: 'string' } },
      required: expect.arrayContaining(['text']),
    })
  })

  it('stores the input with its defaults applied', async ({ skip }) => {
    const a = await actor()
    if (!a) return skip(NOBODY)
    const res = await request(
      '/api/agents/runs',
      { method: 'POST', headers: a.cookie },
      {
        env: createTestEnv(),
        json: { agentKey: EXAMPLE_SUMMARIZE_TEXT_AGENT, input: { text: 'Some text.' } },
      }
    )
    expect(res.status).toBe(202)
    expect(await json(res)).toMatchObject({
      agentKey: EXAMPLE_SUMMARIZE_TEXT_AGENT,
      status: 'queued',
      input: { text: 'Some text.', style: 'bullets', index: false },
    })
  })

  it('titles an indexed summary by its subject: the heading, else the first sentence, clipped at a word', () => {
    expect(summaryDocumentTitle('# Q3 carrier review\n\nNineteen joined.', 'x')).toBe(
      'Summary: Q3 carrier review'
    )
    expect(
      summaryDocumentTitle('Carrier onboarding review, Q3. Nineteen new carriers joined.', 'x')
    ).toBe('Summary: Carrier onboarding review, Q3')
    const long = summaryDocumentTitle(
      'This week marks the 25th anniversary of the Nintendo GameCube, the first console I ever bought with my own money.',
      'x'
    )
    expect(long).toBe(
      'Summary: This week marks the 25th anniversary of the Nintendo GameCube, the first…'
    )
    expect(long.length).toBeLessThanOrEqual('Summary: '.length + SUMMARY_TITLE_MAX_CHARS)
    // Never a timestamp: two summaries of different texts are told apart by name.
    expect(summaryDocumentTitle('**Bold** opening line', 'x')).toBe('Summary: Bold opening line')
  })
})
