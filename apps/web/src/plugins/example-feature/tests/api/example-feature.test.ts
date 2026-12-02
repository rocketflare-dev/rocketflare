/**
 * The reference plugin's ENGINE behaviour, with no route of its own: the tenant hook, the flag read
 * off-request, the agent tool (directly and over MCP) and the agent a picker offers. The routes
 * are scaffold, tested in `routes/notes.test.ts`; this file creates its rows in the database
 * rather than through them, so it would run beside the engine alone.
 *
 * The flag is turned on with a per-tenant OVERRIDE, never with the platform row, for the reason
 * `routes/notes.test.ts` gives.
 */
import {
  EXAMPLE_FEATURE_FLAG,
  EXAMPLE_NOTE_CREATED_EVENT,
  EXAMPLE_NOTE_STATS_AGENT,
} from '@rocketflare/shared/plugins/example-feature/index'
import {
  callMcpTool,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
} from '@testkit/integration'
import { makeCronCtx, makeJobCtx, makeToolCtx } from '@testkit/unit'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { listBindableAgents } from '@/plugins/api'
import { allTables } from '@/plugins/api/peers'
import { exampleNotes } from '../../db/schema'
import { onTenantCreated } from '../../services/hooks'
import { exampleAgentTools, listExampleNotesTool } from '../../tools/list-example-notes'

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()

let tenantId: string
let otherTenantId: string
let ownerId: string
let memberId: string

/**
 * The flag, on for THIS FILE'S OWN organisations only, through an override. The platform row
 * exists solely to satisfy the override's foreign key and stays `off`.
 *
 * `feature_flags` is a core table, so it is reached through `allTables()` — the declared way to
 * name the merged schema — and CALLED rather than read at module scope, because that module reads
 * the plugin barrel and a module-scope call closes the cycle with one side still `undefined`.
 */
async function setFlagFor(tenant: string, enabled: boolean) {
  const { featureFlags, tenantFeatureOverrides } = allTables()
  await db
    .insert(featureFlags)
    .values({ key: EXAMPLE_FEATURE_FLAG, state: 'off' })
    .onConflictDoNothing()
  await db
    .insert(tenantFeatureOverrides)
    .values({ tenantId: tenant, flagKey: EXAMPLE_FEATURE_FLAG, enabled })
    .onConflictDoUpdate({
      target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flagKey],
      set: { enabled },
    })
}

/** A note written straight to the table: the engine's tests need no route to have rows. */
async function createNote(owner: string, title: string) {
  const [row] = await db
    .insert(exampleNotes)
    .values({ tenantId, ownerUserId: owner, title })
    .returning()
  if (!row) throw new Error('no row')
  return row
}

beforeAll(async () => {
  const tenant = await createTestTenant(db)
  tenantId = tenant.id
  otherTenantId = (await createTestTenant(db)).id

  const owner = await createTestUser(db)
  ownerId = owner.id
  await linkUserToTenant(db, owner.id, tenantId, 'owner')

  const member = await createTestUser(db)
  memberId = member.id
  await linkUserToTenant(db, member.id, tenantId, 'member')

  // Both of this file's organisations: the MCP isolation case asks as a member of tenant B, so B
  // needs the tool to be OFFERED in order to prove it cannot read A's rows through it.
  await setFlagFor(tenantId, true)
  await setFlagFor(otherTenantId, true)
})

/** Leave the database as we found it — our two override rows go, the `off` platform row stays. */
afterAll(async () => {
  const { tenantFeatureOverrides } = allTables()
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(
        eq(tenantFeatureOverrides.flagKey, EXAMPLE_FEATURE_FLAG),
        inArray(tenantFeatureOverrides.tenantId, [tenantId, otherTenantId])
      )
    )
})

describe('onTenantCreated', () => {
  it('writes nothing when the deployment does not ship the feature', async () => {
    const newcomer = await createTestUser(db)
    const cookie = {
      ...sessionCookieHeader(await createTestSession(db, newcomer.id, null)),
      Origin: 'http://localhost:3000',
    }
    const res = await request(
      '/api/tenants',
      { method: 'POST', headers: cookie },
      { json: { name: `Plugin Hook Org ${Date.now()}` } }
    )
    expect(res.status).toBe(201)
    const { id } = await json<{ id: string }>(res)
    // The platform flag is `off`, so a new organisation starts without the feature — and a hook
    // that creates rows must not seed a surface nobody can reach.
    const rows = await db.select().from(exampleNotes).where(eq(exampleNotes.tenantId, id))
    expect(rows).toHaveLength(0)
  })

  it('gives an organisation that starts with the feature its welcome note, once', async () => {
    const tenant = await createTestTenant(db)
    const ctx = { db, tenant, tenantId: tenant.id, userId: null, features: [EXAMPLE_FEATURE_FLAG] }
    await onTenantCreated(ctx as never)
    await onTenantCreated(ctx as never)
    const rows = await db.select().from(exampleNotes).where(eq(exampleNotes.tenantId, tenant.id))
    // Exactly one, and unowned — the hook runs post-commit with no person attached to it.
    expect(rows).toHaveLength(1)
    expect(rows[0]?.ownerUserId).toBeNull()
  })
})

describe('features(tenantId) off-request', () => {
  it('answers what the session would, for a tenant named per call, from a job and a cron', async () => {
    const dark = await createTestTenant(db)
    for (const ctx of [makeJobCtx({ db }), makeCronCtx({ db })]) {
      expect(await ctx.features(tenantId)).toContain(EXAMPLE_FEATURE_FLAG)
      expect(await ctx.features(dark.id)).not.toContain(EXAMPLE_FEATURE_FLAG)
    }
  })
})

describe('tools', () => {
  it('offers the tool only to an organisation with the flag', async () => {
    const dark = await createTestTenant(db)
    const names = async (tenant: string) =>
      (await exampleAgentTools(makeToolCtx({ db, tenantId: tenant }))).map(t => t.name)
    expect(await names(tenantId)).toEqual(['list_example_notes'])
    // Dark: no tool, so the prompt of every chat turn and run carries nothing for the feature.
    expect(await names(dark.id)).toEqual([])
  })
})

describe('list_example_notes', () => {
  it('answers the run’s own tenant, and says so when there is nothing to read', async () => {
    const note = await createNote(ownerId, 'Depot handover')
    const tool = listExampleNotesTool(makeToolCtx({ db, tenantId }))
    const answer = JSON.parse((await tool.handler?.({})) ?? '{}') as {
      total: number
      notes: { noteId: string; title: string }[]
      hint?: string
    }
    expect(answer.notes.map(n => n.noteId)).toContain(note.id)

    const emptyTenant = await createTestTenant(db)
    const empty = JSON.parse(
      (await listExampleNotesTool(makeToolCtx({ db, tenantId: emptyTenant.id })).handler?.({})) ??
        '{}'
    ) as { total: number; hint?: string }
    expect(empty.total).toBe(0)
    expect(empty.hint).toMatch(/No example notes/)
  })
})

/**
 * The same tool over the MCP server — no code of the plugin's own: `/mcp` lists it from `tools`,
 * under the organisation's exposure, and runs it with the caller's `ToolCtx`. The organisation comes
 * from the connection, never from an argument, so the isolation proof is the mount's proof again:
 * a member of the OTHER organisation is offered the tool and gets none of this one's notes.
 */
describe('list_example_notes over MCP', () => {
  it('is listed with its title under the default read-only exposure and answers its own tenant', async () => {
    const note = await createNote(ownerId, 'Shift rota')
    const result = await callMcpTool(db, 'list_example_notes', {
      as: memberId,
      tenant: tenantId,
      scopes: ['mcp:read'],
      exposure: 'read_only',
    })
    expect(result.listed).toBe(true)
    expect(result.listing?.title).toBe('List example notes')
    expect(result.listing?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false })
    expect(result.isError).toBe(false)
    const answer = result.json as { notes: { noteId: string }[] }
    expect(answer.notes.map(n => n.noteId)).toContain(note.id)
  })

  it('never lets one organisation read another’s notes through it', async () => {
    const note = await createNote(ownerId, 'Only for tenant A')
    const outsider = await createTestUser(db)
    await linkUserToTenant(db, outsider.id, otherTenantId, 'member')
    const result = await callMcpTool(db, 'list_example_notes', {
      as: outsider.id,
      tenant: otherTenantId,
    })
    // Offered — B has the flag too — so this is the predicate, not the gate, being proved.
    expect(result.listed).toBe(true)
    const answer = result.json as { notes: { noteId: string; title: string }[] }
    expect(answer.notes.map(n => n.noteId)).not.toContain(note.id)
    expect(result.text).not.toContain('Only for tenant A')
  })

  it('is not offered to an organisation without the flag, nor when it is not selected', async () => {
    const dark = await createTestTenant(db)
    const darkOwner = await createTestUser(db)
    await linkUserToTenant(db, darkOwner.id, dark.id, 'owner')
    expect(
      (await callMcpTool(db, 'list_example_notes', { as: darkOwner.id, tenant: dark.id })).listed
    ).toBe(false)
    const unticked = await callMcpTool(db, 'list_example_notes', {
      as: memberId,
      tenant: tenantId,
      exposure: 'selected',
      exposedTools: [],
    })
    expect(unticked.listed).toBe(false)
  })
})

describe('its event (D42)', () => {
  it('offers its agent to a picker for the event', async () => {
    expect((await listBindableAgents(EXAMPLE_NOTE_CREATED_EVENT)).map(a => a.key)).toContain(
      EXAMPLE_NOTE_STATS_AGENT
    )
  })
})
