// @vitest-fixture-agents
/**
 * Who may READ a prompt (`canSeePrompt`, `services/prompt-visibility.ts`), as the prompts admin
 * service applies it (`listPromptsAs` / `getPromptAs`, `services/ai/prompt-admin.ts`). The kit's
 * own proof: it uses the fixture plugin's prompt (unit `fixture`), never an example domain, so it
 * holds in every app.
 *
 * - a core prompt is read by every member;
 * - a unit's prompt stamped `groups` is read by a tenant admin, an admin of THAT unit and a member
 *   whose group holds a grant in it — not by a plain member, nor by an admin of another unit;
 * - a unit's prompt, `tenant` or `groups`, is hidden from a member who may not open the unit;
 * - hidden is left out of the list and is the unknown-key 404, never a 403.
 */

import { getPromptAs, listPromptsAs } from '@rocketflare/kit-ai/prompts/prompt-admin'
import { buildAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { DomainRoles } from '@rocketflare/kit-core/permissions/internal/domains'
import { beforeAll, describe, expect, it } from 'vitest'
import { promptOverrides } from '@/db/schema'
import { kit } from '@/kit'
import {
  canSeePrompt,
  type PromptViewer,
} from '../../../../packages/kit-ai/src/prompts/prompt-visibility'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const UNIT = 'fixture'
const OTHER = 'some-other-unit'
const PROMPT = FIXTURE_AGENT as string
const CORE_PROMPT = 'chat'

type Role = 'owner' | 'admin' | 'member'

interface Viewer {
  role: Role
  domains?: string[]
  grantedDomains?: string[]
  domainRoles?: DomainRoles
}

function viewer(v: Viewer) {
  const domainRoles = v.domainRoles ?? {}
  return {
    user: { id: crypto.randomUUID() },
    isGlobalAdmin: false,
    tenantUser: { role: v.role },
    domainRoles,
    domains: v.domains ?? [UNIT],
    grantedDomains: v.grantedDomains ?? [],
    // Compiled when a test reads it, after the file's matrix is in place (`withKitDefaultRoles`).
    get ability() {
      return buildAbility(
        { role: v.role, isGlobalAdmin: false, features: [], domainRoles },
        kit.units
      )
    },
  }
}

const member = viewer({ role: 'member' })
const tenantAdmin = viewer({ role: 'admin' })
const unitAdmin = viewer({ role: 'member', domainRoles: { [UNIT]: 'admin' } })
const otherUnitAdmin = viewer({ role: 'member', domainRoles: { [OTHER]: 'admin' } })
const grantedMember = viewer({ role: 'member', grantedDomains: [UNIT] })
const elsewhereGranted = viewer({ role: 'member', grantedDomains: [OTHER] })
const shutOut = viewer({ role: 'member', domains: [], grantedDomains: [UNIT] })

const as = (v: PromptViewer) => (p: { domain: string; visibility: 'tenant' | 'groups' }) =>
  canSeePrompt(v, p)

describe('canSeePrompt', () => {
  it('lets every member read a core prompt', () => {
    expect(as(member)({ domain: 'core', visibility: 'tenant' })).toBe(true)
    expect(as(shutOut)({ domain: 'core', visibility: 'tenant' })).toBe(true)
  })

  it("keeps a unit's groups prompt to its admins and granted members", () => {
    const groups = { domain: UNIT, visibility: 'groups' as const }
    expect(as(tenantAdmin)(groups)).toBe(true)
    expect(as(unitAdmin)(groups)).toBe(true)
    expect(as(grantedMember)(groups)).toBe(true)
    expect(as(member)(groups)).toBe(false)
    expect(as(otherUnitAdmin)(groups)).toBe(false)
    expect(as(elsewhereGranted)(groups)).toBe(false)
  })

  it('hides a unit prompt from a member who may not open the unit', () => {
    expect(as(member)({ domain: UNIT, visibility: 'tenant' })).toBe(true)
    expect(as(shutOut)({ domain: UNIT, visibility: 'tenant' })).toBe(false)
    expect(as(shutOut)({ domain: UNIT, visibility: 'groups' })).toBe(false)
    expect(as(tenantAdmin)({ domain: UNIT, visibility: 'groups' })).toBe(true)
  })
})

describe('the prompts admin service', () => {
  let tenantId: string

  beforeAll(async () => {
    tenantId = (await createTestTenant(db)).id
    await db.insert(promptOverrides).values({
      tenantId,
      key: PROMPT,
      text: 'Fixture override, groups only.',
      domain: UNIT,
      visibility: 'groups',
    })
  })

  const keys = async (v: ReturnType<typeof viewer>) =>
    (await listPromptsAs({ units: testHost.units, db, tenantId, auth: v })).items.map(
      p => p.definition.key
    )

  it('lists a hidden prompt to nobody it hides it from', async () => {
    for (const v of [tenantAdmin, unitAdmin, grantedMember]) {
      expect(await keys(v)).toEqual(expect.arrayContaining([PROMPT, CORE_PROMPT]))
    }
    for (const v of [member, otherUnitAdmin, elsewhereGranted, shutOut]) {
      const listed = await keys(v)
      expect(listed).toContain(CORE_PROMPT)
      expect(listed).not.toContain(PROMPT)
    }
  })

  it('answers a hidden prompt as an unknown key', async () => {
    for (const v of [tenantAdmin, unitAdmin, grantedMember]) {
      await expect(
        getPromptAs({ units: testHost.units, db, tenantId, auth: v }, PROMPT)
      ).resolves.toMatchObject({
        domain: UNIT,
        visibility: 'groups',
      })
    }
    for (const v of [member, otherUnitAdmin, elsewhereGranted, shutOut]) {
      await expect(
        getPromptAs({ units: testHost.units, db, tenantId, auth: v }, PROMPT)
      ).rejects.toMatchObject({
        statusCode: 404,
        code: 'prompt_not_found',
      })
    }
    await expect(
      getPromptAs({ units: testHost.units, db, tenantId, auth: member }, CORE_PROMPT)
    ).resolves.toBeTruthy()
  })
})
