// @vitest-fixture-agents
/**
 * The kit's own units sit in the app's unit list (`kit.units`, the kit's first), and none of
 * them is ever the app's to govern: not grantable, not restricted, not turned off, never in a list
 * an admin sees, never among the units a person may open. Each assertion runs through the real
 * app, whose request carries the whole list, kit units included. In the `api-fixtures` project, so
 * the fixture unit (`packages/kit-testkit/src/fixtures/fixture-agents.ts`) is a governed unit beside them even in an
 * app that has removed every example.
 */

import { agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { contracts } from '@kit-app/shared/contracts'
import { assertBudgetTarget, budgetOverview } from '@rocketflare/kit-agents/budgets/budgets'
import { assertAutonomyTarget } from '@rocketflare/kit-agents/governance/autonomy-limits'
import { buildInventory } from '@rocketflare/kit-agents/governance/inventory'
import { knowledgeEntityTypes } from '@rocketflare/kit-ai/knowledge/facts/internal/registry'
import { openUnits } from '@rocketflare/kit-ai/knowledge/tools'
import { pluginToolUnits } from '@rocketflare/kit-ai/knowledge/tools/internal/tool-units'
import { promptDomain, promptOwner } from '@rocketflare/kit-ai/prompts/internal/registry'
import { stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import { domainGrantListResponseSchema } from '@rocketflare/kit-contracts/org/domain-grants'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { ingestDocument } from '@rocketflare/kit-sdk/knowledge'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { assertGrantableUnit, setDomainGrant } from '../../src/org/internal/domain-grants'
import { openDomainsFor, unitSettingsView } from '../../src/org/internal/domain-settings'
import { systemActor } from '../../src/permissions/internal/system-actor'
import { type CoreUnit, isGovernedUnit, KIT_UNIT_IDS } from '../../src/units/units'

const db = setupTestDatabase()
const KIT_IDS: string[] = Object.values(KIT_UNIT_IDS)
const GOVERNED_IDS = kit.units.filter(isGovernedUnit).map(u => u.id)

describe('the kit units in kit.units', () => {
  it('are in the list a request carries', () => {
    // Chat and knowledge are kit units an app may leave out; the others are always there.
    const optional: string[] = [KIT_UNIT_IDS.chat, KIT_UNIT_IDS.knowledge]
    expect(kit.units.map(u => u.id)).toEqual(
      expect.arrayContaining(KIT_IDS.filter(id => !optional.includes(id)))
    )
    expect(GOVERNED_IDS.length).toBeGreaterThan(0)
  })

  it('are not listed, grantable or switchable on /api/domain-grants', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request('/api/domain-grants', { headers: cookie })
    expect(res.status).toBe(200)
    const listed = domainGrantListResponseSchema.parse(await json(res))
    expect(listed.units.map(u => u.id)).toEqual(GOVERNED_IDS)
    expect(listed.settings.map(s => s.domain)).toEqual(GOVERNED_IDS)
  })

  it('keeps the list behind a session and `manage Group`', async () => {
    expect((await request('/api/domain-grants')).status).toBe(401)
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request('/api/domain-grants', { headers: cookie })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, error: expect.any(String) })
  })

  it('are refused by the grant and settings services, even when named directly', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    for (const id of KIT_IDS) {
      expect(() => assertGrantableUnit(kit.units, id)).toThrow(
        expect.objectContaining({ code: 'unknown_domain' })
      )
      await expect(
        setDomainGrant(db, tenant.id, kit.units, {
          domain: id,
          groupId: crypto.randomUUID(),
          role: 'admin',
          grantedByUserId: user.id,
        })
      ).rejects.toMatchObject({ code: 'unknown_domain' })
    }
    const view = await unitSettingsView(db, tenant.id, kit.units)
    expect(view.map(s => s.domain)).toEqual(GOVERNED_IDS)
  })

  it('never appear among the units a person may open, on a cookie or an API key', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const session = (await json(await request('/auth/session', { headers: cookie }))) as {
      domains?: string[]
    }
    expect(session.domains).toEqual(GOVERNED_IDS)

    const { key } = await createTestApiKey(db, tenant.id, user.id, { scopes: ['*'] })
    const res = await request('/api/home/summary', { headers: bearerHeader(key) })
    expect(res.status).toBe(200)

    // A kit unit named in a stored setting or grant is still not opened: only governed units are.
    const open = openDomainsFor(kit.units, {
      tenantRole: 'member',
      bypass: true,
      grants: KIT_IDS.map(domain => ({ domain, role: 'admin' as const })),
      settings: KIT_IDS.map(domain => ({ domain, access: 'tenant' as const, enabled: true })),
    })
    expect(open.domains).toEqual(GOVERNED_IDS)
  })
})

/**
 * A kit unit carrying everything a governed unit can declare — a prompt, a budget, tools, an entity
 * type — is still never governed: every reader that lists units to a person, or applies grants,
 * budgets, autonomy limits or the kill switch to them, passes it by (`isGovernedUnit`).
 */
describe('a kit unit that declares what a governed unit does', () => {
  const ID = 'kit-governance-fixture'
  const fixture = {
    id: ID,
    kind: 'kit',
    prompts: {
      'kit-governance-fixture': {
        key: 'kit-governance-fixture',
        title: 'Fixture',
        description: 'Fixture prompt',
        variables: [],
        defaultText: 'x',
      },
    },
    budget: { dailyCostUsd: 1, maxActiveRuns: 1 },
    tools: () => [],
    knowledgeEntityTypes: [{ type: 'kit-governance-fixture', label: 'Fixture' }],
  } as unknown as CoreUnit
  const units = [fixture, ...kit.units] as never as typeof kit.units

  it('owns no prompt: its prompt is the kit core one', () => {
    expect(promptOwner(units, 'kit-governance-fixture')).toBeNull()
    expect(promptDomain(units, 'kit-governance-fixture')).toBe('core')
  })

  it('is no budget or autonomy target, and not in the budget overview', async () => {
    expect(() => assertBudgetTarget(agentDirectory, units, 'domain', ID)).toThrow()
    expect(() => assertAutonomyTarget(agentDirectory, units, 'domain', ID)).toThrow()
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const cfg = loadConfig(createTestEnv())
    const overview = await budgetOverview(db, cfg, agentDirectory, units, tenant.id)
    expect(overview.targets.map(t => t.key)).not.toContain(ID)
  })

  it('contributes no tool unit, opens no tools and is not in the inventory', async () => {
    expect(pluginToolUnits(units).map(u => u.id)).not.toContain(ID)
    const ctx = stubToolContext({ units, contracts }, loadConfig)
    expect(openUnits(ctx).map(u => u.id)).not.toContain(ID)
    expect(openUnits({ ...ctx, requester: undefined }).map(u => u.id)).not.toContain(ID)
    const inventory = await buildInventory({ loadConfig, agents: agentDirectory, units, contracts })
    expect(JSON.stringify(inventory)).not.toContain(ID)
  })

  it('registers no knowledge entity type', () => {
    expect(knowledgeEntityTypes(units).map(t => t.type)).not.toContain('kit-governance-fixture')
  })

  it('is no unit a plugin may file knowledge under', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const config = loadConfig(env)
    await expect(
      ingestDocument(
        {
          db,
          config,
          env,
          logger: console as never,
          platform: testPlatform(env),
          units,
          contracts,
          actor: systemActor(ID),
        },
        { tenantId: tenant.id, source: `${ID}:doc`, title: 'x', text: 'x', domain: ID } as never
      )
    ).rejects.toMatchObject({ statusCode: 400 })
  })
})
