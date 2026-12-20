/**
 * The app's word for an organisation (`ORG_WORD` / `ORG_WORDS`, defaulted from `words` in its brand)
 * reaches what the server writes to a person: the kit's emails, and the message of every error the
 * error handler answers. Unset, both say "organisation", as before.
 */

import { loadConfig } from '@kit-app/config'
import { inOrgWords, orgWords } from '@rocketflare/kit-contracts/branding'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { orgWordsOf } from '../../src/config'
import { ssoRequiredEmail } from '../../src/email/outbound'

const db = setupTestDatabase()
const PROJECT = { ORG_WORD: 'project', ORG_WORDS: 'projects' }

describe('orgWordsOf and inOrgWords', () => {
  it('derive every form from the config, and leave the kit’s sentence alone by default', () => {
    const words = orgWordsOf(loadConfig(createTestEnv(PROJECT)))
    expect(words).toMatchObject({ organisation: 'project', Organisations: 'Projects' })
    expect(orgWords({ organisation: 'estate' }).organisations).toBe('estates')
    expect(inOrgWords('An organisation must keep at least one owner', words)).toBe(
      'A project must keep at least one owner'
    )
    expect(inOrgWords('Organisations are created by an administrator.', words)).toBe(
      'Projects are created by an administrator.'
    )
    expect(inOrgWords('organisational', words)).toBe('organisational')
    const text = 'Not a member of this organisation'
    expect(inOrgWords(text, orgWordsOf(loadConfig(createTestEnv())))).toBe(text)
    expect(inOrgWords('an organisation', orgWords({ organisation: 'estate' }))).toBe('an estate')
  })
})

describe('the app’s word in an email', () => {
  it('names the organisation in the configured word', () => {
    const configured = ssoRequiredEmail(
      loadConfig(createTestEnv(PROJECT)),
      'ada@example.test',
      'http://localhost/login'
    )
    expect(configured.text).toContain('Your project requires you to sign in')
    expect(configured.html).toContain('Your project requires you to sign in')

    const kit = ssoRequiredEmail(loadConfig(createTestEnv()), 'ada@example.test', 'http://x/login')
    expect(kit.text).toContain('Your organisation requires you to sign in')
  })
})

describe('the app’s word in a refused request', () => {
  it('words the 403 message with the configured word, and the kit’s by default', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const other = await createTestTenant(db)
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const select = (env: ReturnType<typeof createTestEnv>) =>
      request(
        '/auth/select-tenant',
        {
          method: 'POST',
          headers: { ...cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ tenantId: other.id }),
        },
        { env }
      )

    const configured = await select(createTestEnv(PROJECT))
    expect(configured.status).toBe(403)
    expect(await json(configured)).toMatchObject({
      statusCode: 403,
      error: 'You are not a member of that project',
    })

    const kit = await select(createTestEnv())
    expect(kit.status).toBe(403)
    expect(await json(kit)).toMatchObject({ error: 'You are not a member of that organisation' })
  })
})
