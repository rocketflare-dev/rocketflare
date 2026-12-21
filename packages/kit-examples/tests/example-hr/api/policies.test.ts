/**
 * HR's policies live in HR's own knowledge collection (`POST /api/example-hr/policies`): only an
 * HR admin writes one, and once an admin restricts HR to its groups a member outside them neither
 * lists, opens nor finds it, while a member of a group granted in HR does. Nothing crosses an
 * organisation. The kit's rule itself is pinned in `packages/kit-ai/tests/api/knowledge-unit-collections.test.ts`.
 */

import {
  EXAMPLE_HR_FLAG,
  EXAMPLE_HR_ID,
  EXAMPLE_HR_POLICY_SEARCH_TOOL,
} from '@rocketflare/kit-examples/example-hr/shared'
import { exampleHrTools } from '@rocketflare/kit-examples/example-hr/web/server/tools'
import { allTables } from '@rocketflare/kit-sdk/db'
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
  stubs,
  withKitDefaultRoles,
} from '@rocketflare/kit-testkit/integration'
import { makeAgentToolContext } from '@rocketflare/kit-testkit/unit'
import { describe, expect, it } from 'vitest'

// Under the kit's default cells, on purpose: an example domain is written against the kit's
// default matrix (who reads its documents, prompts and leads is the kit's member, admin and owner),
// and it ships to be read, then deleted (`pnpm examples remove`) or adopted. An app that adopts it
// as its own domain writes these expectations to its own matrix and drops this line.
withKitDefaultRoles()

const db = setupTestDatabase()

/** Every text embeds to the same axis, so a search finds whatever it may read. */
const env = createTestEnv()
const ai = stubs(env).ai
if (ai) {
  ai.respond = (_model, inputs) => {
    const texts = Array.isArray(inputs.text) ? (inputs.text as string[]) : [String(inputs.text)]
    return {
      shape: [texts.length, 1024],
      data: texts.map(() => {
        const v = new Array<number>(1024).fill(0)
        v[0] = 1
        return v
      }),
    }
  }
}

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const t = allTables(db)
  await db
    .insert(t.featureFlags)
    .values({ key: EXAMPLE_HR_FLAG, state: 'off' })
    .onConflictDoNothing()
  await db
    .insert(t.tenantFeatureOverrides)
    .values({ tenantId, flagKey: EXAMPLE_HR_FLAG, enabled: true })
  const [type] = await db.insert(t.groupTypes).values({ tenantId, name: 'Department' }).returning()
  const person = async (role: 'owner' | 'member', inHr = false) => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    if (inHr) {
      const [group] = await db
        .insert(t.groups)
        .values({ tenantId, groupTypeId: type?.id ?? '', name: `HR ${user.id}` })
        .returning()
      await db
        .insert(t.groupMembers)
        .values({ tenantId, groupId: group?.id ?? '', userId: user.id })
      await db
        .insert(t.domainGrants)
        .values({ tenantId, domain: EXAMPLE_HR_ID, groupId: group?.id ?? '', role: 'member' })
    }
    return sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  }
  return {
    tenantId,
    owner: await person('owner'),
    member: await person('member'),
    hrMember: await person('member', true),
    restrict: () =>
      db.insert(t.domainSettings).values({ tenantId, domain: EXAMPLE_HR_ID, access: 'groups' }),
  }
}

const addPolicy = (cookie: Record<string, string>) =>
  request(
    '/api/example-hr/policies',
    { method: 'POST', headers: cookie },
    { env, json: { title: 'Annual leave', text: 'Annual leave is 25 days a year.' } }
  )

const sees = async (cookie: Record<string, string>, id: string) => {
  const list = JSON.stringify(
    await json(await request('/api/ai/documents', { headers: cookie }, { env }))
  )
  const search = JSON.stringify(
    await json(
      await request(
        '/api/ai/documents/search',
        { method: 'POST', headers: cookie },
        { env, json: { query: 'annual leave' } }
      )
    )
  )
  const open = (await request(`/api/ai/documents/${id}`, { headers: cookie }, { env })).status
  return { listed: list.includes(id), found: search.includes(id), open }
}

describe('HR policies', () => {
  it('only an HR admin adds one; a member gets the envelope 403', async () => {
    const o = await org()
    const res = await addPolicy(o.member)
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403 })
    expect((await addPolicy(o.owner)).status).toBe(201)
  })

  it('restricted to its groups, HR policies reach HR and admins only', async () => {
    const o = await org()
    const { documentId } = await json<{ documentId: string }>(await addPolicy(o.owner))
    expect(await sees(o.member, documentId)).toEqual({ listed: true, found: true, open: 200 })

    await o.restrict()
    expect(await sees(o.member, documentId)).toEqual({ listed: false, found: false, open: 404 })
    expect(await sees(o.hrMember, documentId)).toEqual({ listed: true, found: true, open: 200 })
    expect(await sees(o.owner, documentId)).toEqual({ listed: true, found: true, open: 200 })
  })

  it('never crosses an organisation', async () => {
    const a = await org()
    const b = await org()
    const { documentId } = await json<{ documentId: string }>(await addPolicy(a.owner))
    expect(await sees(b.owner, documentId)).toEqual({ listed: false, found: false, open: 404 })
  })

  it('has a policy search tool that finds HR policies and nothing else', async () => {
    const o = await org()
    const { documentId } = await json<{ documentId: string }>(await addPolicy(o.owner))
    // An ordinary document of the organisation's, on the same subject.
    const other = await request(
      '/api/ai/documents/ingest',
      { method: 'POST', headers: o.owner },
      { env, json: { title: 'Leave notes', text: 'Annual leave notes from the team.' } }
    )
    expect(other.status).toBe(201)
    const ctx = makeAgentToolContext({ db, env, tenantId: o.tenantId, role: 'owner' })
    const tool = (await exampleHrTools(ctx)).find(t => t.name === EXAMPLE_HR_POLICY_SEARCH_TOOL)
    const out = JSON.parse((await tool?.handler?.({ query: 'annual leave' })) ?? '{}') as {
      documents: { documentId: string }[]
    }
    expect(out.documents.map(d => d.documentId)).toEqual([documentId])
  })
})
