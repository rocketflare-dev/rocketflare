/**
 * `/api/ai/prompts`: the registry lists with effective text; PUT overrides (admin+), DELETE
 * reverts; `resolvePrompt` interpolates `{{vars}}` from override or default; unknown key → 404;
 * member 403 on writes; tenant isolation (an override in A is invisible in B).
 */

import {
  promptListResponseSchema,
  promptWithResolvedSchema,
} from '@rocketflare/kit-contracts/ai/prompts'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import {
  CORE_PROMPT_REGISTRY,
  promptAppendix,
  promptRegistry,
  resolvePrompt,
} from '../../src/prompts/internal/registry'

const db = setupTestDatabase()

/** Row-level security off, a mode an app may run: only the query's own tenant filter is left. */
const queryFilterOnly = createTestEnv({ TENANT_SCOPE_MODE: 'off' })

async function actor(role: 'owner' | 'admin' | 'member' = 'admin') {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return {
    user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

describe('/api/ai/prompts', () => {
  it('GET lists the registry with defaults; PUT overrides; DELETE reverts; resolvePrompt interpolates', async () => {
    const a = await actor()
    let list = promptListResponseSchema.parse(
      await json(await request('/api/ai/prompts', { headers: a.cookie }))
    )
    // The core prompts, in order; an installed plugin's follow them.
    const core: readonly string[] = Object.keys(CORE_PROMPT_REGISTRY)
    expect(list.items.map(i => i.definition.key).filter(key => core.includes(key))).toEqual(core)
    // `chat` leads; the rest are pinned by name, never an example agent's (an app may delete one).
    expect(core[0]).toBe('chat')
    expect(core).toEqual(expect.arrayContaining(['chat-compaction', 'agent-decide']))
    expect(list.items[0]).toMatchObject({
      isOverridden: false,
      override: null,
      effectiveText: promptRegistry(testHost.units).chat.defaultText,
    })
    expect(list.items[0]?.definition.variables).toEqual(['appName', 'tenantName', 'userName'])

    const put = await request(
      '/api/ai/prompts/chat',
      { method: 'PUT', headers: a.cookie },
      { json: { text: 'Be terse, {{userName}} of {{tenantName}}. {{unknown}}' } }
    )
    expect(put.status).toBe(200)
    const overridden = promptWithResolvedSchema.parse(await json(put))
    expect(overridden).toMatchObject({
      isOverridden: true,
      effectiveText: 'Be terse, {{userName}} of {{tenantName}}. {{unknown}}',
    })
    expect(overridden.override).toMatchObject({
      tenantId: a.tenant.id,
      key: 'chat',
      updatedByUserId: a.user.id,
    })

    // The override, interpolated, then whatever the app appends to `chat` (`AppPrompts.appendix`):
    // nothing in the kit, the app's own text in an app that hands the base unit one.
    const appendix = promptAppendix(testHost.units, 'chat')
    expect(
      await resolvePrompt(db, testHost.units, a.tenant.id, 'chat', {
        userName: 'Ada',
        tenantName: 'Acme',
      })
    ).toBe(`Be terse, Ada of Acme. {{unknown}}${appendix ? `\n\n${appendix}` : ''}`)
    // Another tenant still resolves the default, interpolated.
    const b = await actor()
    expect(
      await resolvePrompt(db, testHost.units, b.tenant.id, 'chat', {
        appName: 'Kit',
        tenantName: 'B',
        userName: 'Bob',
      })
    ).toContain('built into Kit, helping Bob at B')
    const env = queryFilterOnly
    list = promptListResponseSchema.parse(
      await json(await request('/api/ai/prompts', { headers: b.cookie }, { env }))
    )
    expect(list.items[0]?.isOverridden).toBe(false)
    // Reverting there leaves the override here.
    expect(
      (await request('/api/ai/prompts/chat', { method: 'DELETE', headers: b.cookie }, { env }))
        .status
    ).toBe(200)
    expect(
      promptWithResolvedSchema.parse(
        await json(await request('/api/ai/prompts/chat', { headers: a.cookie }))
      ).isOverridden
    ).toBe(true)

    // Idempotent re-PUT updates in place; GET /:key shows it; DELETE reverts.
    await request(
      '/api/ai/prompts/chat',
      { method: 'PUT', headers: a.cookie },
      { json: { text: 'v2' } }
    )
    const single = promptWithResolvedSchema.parse(
      await json(await request('/api/ai/prompts/chat', { headers: a.cookie }))
    )
    expect(single.effectiveText).toBe('v2')
    const del = await request('/api/ai/prompts/chat', { method: 'DELETE', headers: a.cookie })
    expect(del.status).toBe(200)
    expect(promptWithResolvedSchema.parse(await json(del))).toMatchObject({
      isOverridden: false,
      effectiveText: promptRegistry(testHost.units).chat.defaultText,
    })
    expect(
      await resolvePrompt(db, testHost.units, a.tenant.id, 'chat', {
        appName: 'X',
        tenantName: 'Y',
        userName: 'Z',
      })
    ).toContain('built into X')
  })

  it('unknown key → 404 prompt_not_found; empty text → 400; member 403 on write, 200 on read; 401 anon', async () => {
    const a = await actor()
    const nf = await request(
      '/api/ai/prompts/nope',
      { method: 'PUT', headers: a.cookie },
      { json: { text: 'x' } }
    )
    expect(nf.status).toBe(404)
    expect(await json(nf)).toMatchObject({
      error: expect.any(String),
      statusCode: 404,
      code: 'prompt_not_found',
    })
    expect(
      (
        await request(
          '/api/ai/prompts/chat',
          { method: 'PUT', headers: a.cookie },
          { json: { text: '   ' } }
        )
      ).status
    ).toBe(400)

    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, a.tenant.id, 'member')
    const mc = sessionCookieHeader(await createTestSession(db, member.id, a.tenant.id))
    expect(
      (
        await request(
          '/api/ai/prompts/chat',
          { method: 'PUT', headers: mc },
          { json: { text: 'x' } }
        )
      ).status
    ).toBe(403)
    expect((await request('/api/ai/prompts/chat', { method: 'DELETE', headers: mc })).status).toBe(
      403
    )
    expect((await request('/api/ai/prompts', { headers: mc })).status).toBe(200)
    expect((await request('/api/ai/prompts')).status).toBe(401)
  })
})
