/**
 * An app that narrows a built-in role with no edit to any kit file: its composition passes a matrix
 * with one member cell replaced (`withCells(kitRoles, 'member', …)`) and the kit builds it into
 * kit-core's unit. Here the "app" is the real Hono app built over the real unit list with kit-core's
 * unit rebuilt from that matrix (`createApp(units)`); the composition's own `kit.roles` is untouched.
 *
 * - a member who reads no invitations: the session the browser is sent differs from the kit's by
 *   exactly `read Invitation`, and an owner's not at all;
 * - a member who reads no prompts: `GET /api/ai/prompts` answers them 403 where the kit's app
 *   answers 200, while an admin is unaffected.
 */

import { createApp } from '@kit-app/api/index'
import { kit } from '@kit-app/kit'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import {
  abilityFromPackedRules,
  kitRoles,
  type RoleCells,
  type RoleMatrix,
  withAppRoles,
  withCells,
} from '../../src/permissions/internal'
import { createKitCoreUnit } from '../../src/unit'
import { KIT_UNIT_IDS } from '../../src/units/units'

const db = setupTestDatabase()

const appNarrowing = (cells: RoleCells) => {
  // Over the app's role contracts, as the matrix it is compared with carries them, so the roles an
  // app runs ahead of rollout (`aheadOfRollout`) are the same on both sides.
  const roles: RoleMatrix<string> = withCells(
    withAppRoles(kitRoles, kit.contracts.roles),
    'member',
    cells
  )
  return createApp(
    kit.units.map(u => (u.id === KIT_UNIT_IDS.core ? createKitCoreUnit(roles) : u)) as never
  )
}

/** Rules as `action subject` pairs, `manage` subsuming the rest on its subject. */
function canonical(packed: SessionResponse['permissions']): string[] {
  const atoms = new Set<string>()
  for (const rule of abilityFromPackedRules(packed).rules) {
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : [String(v)])
    for (const a of list(rule.action)) for (const s of list(rule.subject)) atoms.add(`${a} ${s}`)
  }
  return [...atoms]
    .filter(atom => atom.startsWith('manage ') || !atoms.has(`manage ${atom.split(' ')[1]}`))
    .sort()
}

async function people() {
  const tenant = await createTestTenant(db)
  const person = async (role: 'owner' | 'admin' | 'member') => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenant.id, role)
    return sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  }
  return {
    owner: await person('owner'),
    admin: await person('admin'),
    member: await person('member'),
  }
}

async function permissions(headers: Record<string, string>, app?: ReturnType<typeof createApp>) {
  const res = await request('/auth/session', { headers }, app ? { app } : {})
  expect(res.status).toBe(200)
  return canonical((await json<SessionResponse>(res)).permissions)
}

describe('an app that replaces one member cell', () => {
  it('changes the session by exactly that cell, and only for a member', async () => {
    const app = appNarrowing({ Invitation: [] })
    const { owner, member } = await people()
    const kitMember = await permissions(member)
    const appMember = await permissions(member, app)
    expect(kitMember.filter(r => !appMember.includes(r))).toEqual(['read Invitation'])
    expect(appMember.filter(r => !kitMember.includes(r))).toEqual([])
    expect(await permissions(owner, app)).toEqual(await permissions(owner))
  })

  it('is enforced by the service the route calls', async () => {
    const app = appNarrowing({ Prompt: [] })
    const { admin, member } = await people()
    expect((await request('/api/ai/prompts', { headers: member })).status).toBe(200)
    const refused = await request('/api/ai/prompts', { headers: member }, { app })
    expect(refused.status).toBe(403)
    expect(await json(refused)).toMatchObject({ statusCode: 403 })
    expect((await request('/api/ai/prompts', { headers: admin }, { app })).status).toBe(200)
  })
})
