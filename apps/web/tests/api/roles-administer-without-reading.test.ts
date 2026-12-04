// @vitest-fixture-agents
/**
 * "Administer without reading": an app turns admin's `seesAllRows` off and gives admin the
 * member's own-runs cell — no kit file edited, the matrix built into kit-core's unit
 * (`createKitCoreUnit`). The admin then still manages members and the organisation's settings,
 * but lists only the runs they requested and the documents a member would see, cannot open or
 * cancel another person's run, and is not one of a run's admins (an `approvers: 'admin'` ask
 * goes to the owner alone). The kit's own matrix, in the same file, is the control.
 *
 * Also: `seesAllRows` off ALONE (admin's run cell left unconditional) hides the restricted rows —
 * a run stamped `groups` of a unit the admin holds no grant in, a document shared with a group
 * they are not in — and keeps the rest.
 */
import { documentGroups, documents } from '@rocketflare/kit-ai/schema'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import {
  kitRoles,
  type RoleMatrix,
  roleMatrixOf,
  withCells,
  withProperties,
} from '@rocketflare/kit-core/permissions/internal'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '@/api/index'
import { agentRuns, domainSettings, groups, groupTypes } from '@/db/schema'
import { kit } from '@/kit'
import { recipientsFor } from '../../../../packages/kit-agents/src/interrupts/hitl'
import { requestInterrupt } from '../../../../packages/kit-agents/src/interrupts/interrupts'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'

const db = setupTestDatabase()
const env = createTestEnv()

const appWith = (roles: RoleMatrix<string>) => {
  const units = kit.units.map(u =>
    u.id === KIT_UNIT_IDS.core ? createKitCoreUnit(roles) : u
  ) as typeof kit.units
  return { app: createApp(units as never), units }
}
const blind = withProperties(kitRoles, 'admin', { seesAllRows: false })
const ownRuns = withCells(blind, 'admin', {
  AgentRun: kitRoles.roles.member.cells.AgentRun,
})
/** Admin keeps `seesAllRows` but holds only the member's own-runs cell. */
const ownCellOnly = withCells(kitRoles, 'admin', {
  AgentRun: kitRoles.roles.member.cells.AgentRun,
})
const apps = {
  kit: appWith(kitRoles),
  blind: appWith(blind),
  ownRuns: appWith(ownRuns),
  ownCellOnly: appWith(ownCellOnly),
}
type AppName = keyof typeof apps

const ids: Record<string, string> = {}
const label = new Map<string, string>()
let cookies: Record<string, Record<string, string>> = {}
let tenantId = ''

beforeAll(async () => {
  const tenant = await createTestTenant(db)
  tenantId = tenant.id
  cookies = {}
  for (const [who, role] of [
    ['owner', 'owner'],
    ['admin', 'admin'],
    ['member', 'member'],
  ] as const) {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    ids[who] = user.id
    cookies[who] = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  }
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Dept' }).returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId: type?.id ?? '', name: 'Nobody here' })
    .returning()
  await db.insert(domainSettings).values({ tenantId, domain: 'fixture', access: 'groups' })

  const doc = async (name: string, owner: string, shared?: string[]) => {
    const [d] = await db
      .insert(documents)
      .values({
        tenantId,
        title: name,
        contentType: 'text/plain',
        content: name,
        status: 'indexed',
        ownerUserId: owner,
        visibility: shared ? 'groups' : 'tenant',
      })
      .returning()
    label.set(d?.id ?? '', name)
    for (const groupId of shared ?? []) {
      await db.insert(documentGroups).values({ tenantId, documentId: d?.id ?? '', groupId })
    }
  }
  await doc('dTenantMember', ids.member ?? '')
  await doc('dAdmin', ids.admin ?? '')
  await doc('dSharedWithGroup', ids.owner ?? '', [group?.id ?? ''])

  const run = async (name: string, by: string, visibility: 'tenant' | 'groups' = 'tenant') => {
    const [r] = await db
      .insert(agentRuns)
      .values({
        tenantId,
        agentKey: FIXTURE_AGENT,
        status: 'awaiting_input',
        input: { text: name },
        requestedByUserId: by,
        domain: 'fixture',
        visibility,
      })
      .returning()
    label.set(r?.id ?? '', name)
    ids[name] = r?.id ?? ''
    return r?.id ?? ''
  }
  await run('rAdmin', ids.admin ?? '')
  await run('rMember', ids.member ?? '')
  await run('rOwnerGroups', ids.owner ?? '', 'groups')
  const ask: AgentInterruptSpec = { kind: 'approval', message: 'Go?' }
  await requestInterrupt(db, { tenantId, runId: ids.rMember ?? '', key: 'a', spec: ask })
})

const call = (name: AppName, who: string, method: string, path: string, body?: unknown) =>
  request(
    path,
    { method, headers: cookies[who] },
    { app: apps[name].app, env, ...(body !== undefined && { json: body }) }
  )
const rows = async (name: AppName, path: string) => {
  const res = await call(name, 'admin', 'GET', path)
  expect(res.status).toBe(200)
  const body = (await json(res)) as { items: { id: string }[] }
  return body.items
    .map(i => label.get(i.id))
    .filter(Boolean)
    .sort()
}

describe('the kit matrix (control): admin reads everything', () => {
  it('lists every run', async () => {
    expect(await rows('kit', '/api/agents/runs?pageSize=100')).toEqual([
      'rAdmin',
      'rMember',
      'rOwnerGroups',
    ])
  })
  it('lists every document', async () => {
    expect(await rows('kit', '/api/ai/documents?pageSize=100')).toEqual([
      'dAdmin',
      'dSharedWithGroup',
      'dTenantMember',
    ])
  })
})

describe('seesAllRows off alone: the restricted rows are hidden', () => {
  it('lists the tenant-wide runs, not a groups run of a unit they hold no grant in', async () => {
    expect(await rows('blind', '/api/agents/runs?pageSize=100')).toEqual(['rAdmin', 'rMember'])
  })
  it('lists the tenant-wide documents, not one shared with a group they are not in', async () => {
    expect(await rows('blind', '/api/ai/documents?pageSize=100')).toEqual([
      'dAdmin',
      'dTenantMember',
    ])
  })
})

describe('the own-runs cell alone: seeing every row does not make a run admin', () => {
  it('lists only the runs they requested', async () => {
    expect(await rows('ownCellOnly', '/api/agents/runs?pageSize=100')).toEqual(['rAdmin'])
  })
  it('still lists every document', async () => {
    expect(await rows('ownCellOnly', '/api/ai/documents?pageSize=100')).toEqual([
      'dAdmin',
      'dSharedWithGroup',
      'dTenantMember',
    ])
  })
  it('cannot cancel another person’s run', async () => {
    const res = await call('ownCellOnly', 'admin', 'POST', `/api/agents/runs/${ids.rMember}/cancel`)
    expect(res.status).toBe(404)
  })
})

describe('seesAllRows off and the own-runs cell: administer without reading', () => {
  it('still manages members', async () => {
    const res = await call('ownRuns', 'admin', 'GET', '/api/members?pageSize=100')
    expect(res.status).toBe(200)
    const invite = await call('ownRuns', 'admin', 'POST', '/api/invitations', {
      email: `n-${crypto.randomUUID()}@example.com`,
      role: 'member',
    })
    expect(invite.status).toBe(201)
  })
  it('still changes the organisation’s settings', async () => {
    const res = await call('ownRuns', 'admin', 'PATCH', '/api/tenant', { name: 'Renamed' })
    expect(res.status).toBe(200)
  })
  it('lists only the runs they requested', async () => {
    expect(await rows('ownRuns', '/api/agents/runs?pageSize=100')).toEqual(['rAdmin'])
  })
  it('lists the documents a member would see', async () => {
    expect(await rows('ownRuns', '/api/ai/documents?pageSize=100')).toEqual([
      'dAdmin',
      'dTenantMember',
    ])
  })
  it('cannot open another person’s run (the same 404 as none)', async () => {
    const res = await call('ownRuns', 'admin', 'GET', `/api/agents/runs/${ids.rMember}?events=0`)
    expect(res.status).toBe(404)
  })
  it('cannot cancel another person’s run', async () => {
    const res = await call('ownRuns', 'admin', 'POST', `/api/agents/runs/${ids.rMember}/cancel`)
    expect(res.status).toBe(404)
  })
  it('sees no ask of another person’s run in the inbox', async () => {
    const res = await call('ownRuns', 'admin', 'GET', '/api/agents/interrupts?status=pending')
    expect(((await json(res)) as { items: unknown[] }).items).toEqual([])
  })
  it('is not one of a run’s admins: an approvers admin ask goes to the owner alone', async () => {
    const run = { tenantId, requestedByUserId: null, domain: 'fixture' }
    const ask = { assigneeUserIds: [], assigneeGroupIds: [] } as never
    const matrix = roleMatrixOf(apps.ownRuns.units)
    expect(await recipientsFor(db, run, 'admin', ask, matrix)).toEqual([ids.owner])
    expect(
      (await recipientsFor(db, run, 'admin', ask, roleMatrixOf(apps.kit.units))).sort()
    ).toEqual([ids.owner, ids.admin].sort())
  })
})
