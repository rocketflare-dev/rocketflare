/**
 * Prompts follow their unit (`services/prompt-visibility.ts`), shown on `example-sales`'s own
 * prompt: with no grants and no settings every member reads it, as before; an override stamped
 * `groups` is read only by members of a group granted in `example-sales` and by its admins — not
 * by an admin of ANOTHER unit (cross-domain) nor a member of a group granted elsewhere
 * (cross-group); a unit restricted to its groups hides its prompts from everyone it does not
 * admit; a first save takes the unit's mode; a core prompt cannot be `groups`; and nothing
 * crosses an organisation.
 */
import {
  promptListResponseSchema,
  promptWithResolvedSchema,
} from '@rocketflare/kit-contracts/ai/prompts'
import { EXAMPLE_QUALIFY_LEAD_PROMPT } from '@rocketflare/kit-examples/example-sales/shared'
import { allTables } from '@rocketflare/kit-sdk/db'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
  withKitDefaultRoles,
} from '@rocketflare/kit-testkit/integration'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

// Under the kit's default cells, on purpose: an example domain is written against the kit's
// default matrix (who reads its documents, prompts and leads is the kit's member, admin and owner),
// and it ships to be read, then deleted (`pnpm examples remove`) or adopted. An app that adopts it
// as its own domain writes these expectations to its own matrix and drops this line.
withKitDefaultRoles()

const db = setupTestDatabase()
const SALES = 'example-sales'
const PATH = `/api/ai/prompts/${EXAMPLE_QUALIFY_LEAD_PROMPT}`

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const { domainGrants, groupMembers, groups, groupTypes } = allTables(db)
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Team' }).returning()
  const person = async (
    role: 'owner' | 'member',
    grant?: { domain: string; role: 'admin' | 'member' }
  ) => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    if (grant) {
      const [group] = await db
        .insert(groups)
        .values({ tenantId, groupTypeId: type?.id ?? '', name: `g ${user.id}` })
        .returning()
      await db.insert(groupMembers).values({ tenantId, groupId: group?.id ?? '', userId: user.id })
      await db.insert(domainGrants).values({ tenantId, groupId: group?.id ?? '', ...grant })
    }
    return sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  }
  return {
    tenantId,
    owner: await person('owner'),
    member: await person('member'),
    salesMember: await person('member', { domain: SALES, role: 'member' }),
    salesAdmin: await person('member', { domain: SALES, role: 'admin' }),
    hrAdmin: await person('member', { domain: 'example-hr', role: 'admin' }),
    hrMember: await person('member', { domain: 'example-hr', role: 'member' }),
  }
}

const list = async (cookie: Record<string, string>) => {
  const res = await request('/api/ai/prompts', { headers: cookie })
  expect(res.status).toBe(200)
  return promptListResponseSchema.parse(await json(res)).items
}
const listKeys = async (cookie: Record<string, string>) =>
  (await list(cookie)).map(p => p.definition.key)
/**
 * A core prompt of this app, read from its own list rather than named: which core prompts there
 * are depends on the units it composes (chat's and knowledge's leave with them).
 */
const corePrompt = async (cookie: Record<string, string>) => {
  const key = (await list(cookie)).find(p => p.domain === 'core')?.definition.key
  if (!key) throw new Error('the app lists no core prompt')
  return key
}

const save = (cookie: Record<string, string>, body: unknown, path = PATH) =>
  request(path, { method: 'PUT', headers: cookie }, { json: body })

describe('prompt visibility', () => {
  it('with no grants and no settings, every member reads a unit prompt (the old rule)', async () => {
    const o = await org()
    expect(await listKeys(o.member)).toContain(EXAMPLE_QUALIFY_LEAD_PROMPT)
    const res = await request(PATH, { headers: o.member })
    expect(res.status).toBe(200)
    expect(promptWithResolvedSchema.parse(await json(res))).toMatchObject({
      domain: SALES,
      visibility: 'tenant',
    })
  })

  it('a groups override is read by the unit’s groups and admins only', async () => {
    const o = await org()
    expect((await save(o.owner, { text: 'Qualify carefully.', visibility: 'groups' })).status).toBe(
      200
    )
    for (const cookie of [o.owner, o.salesMember, o.salesAdmin]) {
      expect(await listKeys(cookie)).toContain(EXAMPLE_QUALIFY_LEAD_PROMPT)
      expect((await request(PATH, { headers: cookie })).status).toBe(200)
    }
    // Cross-domain (an admin of HR) and cross-group (a group granted only in HR), and nobody.
    for (const cookie of [o.hrAdmin, o.hrMember, o.member]) {
      expect(await listKeys(cookie)).not.toContain(EXAMPLE_QUALIFY_LEAD_PROMPT)
      const res = await request(PATH, { headers: cookie })
      expect(res.status).toBe(404)
      expect(await json(res)).toMatchObject({ statusCode: 404, code: 'prompt_not_found' })
    }
    // Core prompts are untouched by any of it.
    expect(await listKeys(o.hrMember)).toContain(await corePrompt(o.owner))
  })

  it('a unit restricted to its groups hides its prompts from everyone it does not admit', async () => {
    const o = await org()
    const { domainSettings } = allTables(db)
    await db
      .insert(domainSettings)
      .values({ tenantId: o.tenantId, domain: SALES, access: 'groups' })
    expect(await listKeys(o.member)).not.toContain(EXAMPLE_QUALIFY_LEAD_PROMPT)
    expect(await listKeys(o.hrAdmin)).not.toContain(EXAMPLE_QUALIFY_LEAD_PROMPT)
    expect(await listKeys(o.salesMember)).toContain(EXAMPLE_QUALIFY_LEAD_PROMPT)

    // A first save without a visibility takes the unit's mode, so it stays narrow when reopened.
    const saved = await save(o.owner, { text: 'Qualify.' })
    expect(promptWithResolvedSchema.parse(await json(saved)).visibility).toBe('groups')
    await db.delete(domainSettings).where(eq(domainSettings.tenantId, o.tenantId))
    expect(await listKeys(o.member)).not.toContain(EXAMPLE_QUALIFY_LEAD_PROMPT)
    expect(await listKeys(o.salesMember)).toContain(EXAMPLE_QUALIFY_LEAD_PROMPT)
  })

  it('refuses groups on a core prompt, a member’s write and an anonymous read', async () => {
    const o = await org()
    const core = await save(
      o.owner,
      { text: 'Hi.', visibility: 'groups' },
      `/api/ai/prompts/${await corePrompt(o.owner)}`
    )
    expect(core.status).toBe(400)
    expect(await json(core)).toMatchObject({ code: 'invalid_visibility' })
    expect((await save(o.salesAdmin, { text: 'x', visibility: 'tenant' })).status).toBe(403)
    expect((await request('/api/ai/prompts')).status).toBe(401)
  })

  it('never crosses an organisation', async () => {
    const a = await org()
    const b = await org()
    expect((await save(b.owner, { text: 'B only.', visibility: 'groups' })).status).toBe(200)
    const res = await request(PATH, { headers: a.member })
    expect(res.status).toBe(200)
    const prompt = promptWithResolvedSchema.parse(await json(res))
    expect(prompt.isOverridden).toBe(false)
    expect(prompt.visibility).toBe('tenant')
  })
})
