/**
 * The `summarize-text` example agent through `/api/agents`: listed with its own prompt key, its
 * input schema renders a required `text` field, and an enqueue stores the input with the schema's
 * defaults applied (`style: 'bullets'`, `index: false`). The route behaviour every agent shares —
 * enqueue, dedupe, validation, visibility, cancel, reconcile — is `agent-run-routes.test.ts`, on
 * the fixture agent, so it outlives this example.
 */

import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import {
  agentListResponseSchema,
  createAgentRunResponseSchema,
} from '@rocketflare/shared/ai/agents'
import { describe, expect, it } from 'vitest'
import {
  SUMMARY_TITLE_MAX_CHARS,
  summaryDocumentTitle,
} from '@/api/services/agents/examples/summarize-text'
import { fieldsFromJsonSchema } from '../../../../packages/kit-ui/src/components/agents/fields/schemaFields'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()

async function actor() {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  return {
    user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

describe('summarize-text through /api/agents', () => {
  it('is listed with its prompt key, exclusive, and a schema the field renderer turns into a required text field', async () => {
    const a = await actor()
    const body = agentListResponseSchema.parse(
      await json(await request('/api/agents', { headers: a.cookie }))
    )
    const summarize = body.items.find(i => i.key === 'summarize-text')
    expect(summarize).toEqual(
      expect.objectContaining({
        key: 'summarize-text',
        promptKey: 'summarize-text',
        exclusive: true,
        title: expect.any(String),
      })
    )
    expect(fieldsFromJsonSchema(summarize?.inputJsonSchema)).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'text', required: true })])
    )
  })

  it('stores the input with its defaults applied', async () => {
    const a = await actor()
    const res = await request(
      '/api/agents/runs',
      { method: 'POST', headers: a.cookie },
      { env: createTestEnv(), json: { agentKey: 'summarize-text', input: { text: 'Some text.' } } }
    )
    expect(res.status).toBe(202)
    const run = createAgentRunResponseSchema.parse(await json(res))
    expect(run).toMatchObject({
      agentKey: 'summarize-text',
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
