/**
 * Always allow, Needs approval and Off for an integration's ordinary tools (`src/native-tools.ts`), and
 * its products: what each choice does in chat, in an agent run and on the app's MCP server, that it
 * holds from the next call on, and who may make it.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { toolsFor } from '@rocketflare/kit-ai/knowledge/tools'
import {
  callNeedsApproval,
  type Tool,
  type ToolSurface,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { finishCallback } from '../../src/callback'
import { integrationTools } from '../../src/client/tools'
import { startConnectAs } from '../../src/connect'
import type { IntegrationsScope } from '../../src/connections'
import {
  apiKeyAuth,
  defineIntegration,
  type IntegrationClient,
  type IntegrationDefinition,
  oauth2Auth,
} from '../../src/define'
import { integrationOverviewAs, updateInstallationAs } from '../../src/installations'
import { alwaysAllowOwnTool, updateMyDeclaredToolsAs } from '../../src/mcp-personal'
import type { IntegrationUnit } from '../../src/registry'
import { fakeVendor, json, toolUnits } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()
type Who = keyof World['people']
type Approval = 'allow' | 'ask' | 'off'

const WARNING = 'Anyone can read what it publishes.'

/** One tool of each kind an author writes, each calling `/<its name>`. */
const deskTools = (_ctx: AgentToolContext, client: IntegrationClient): Tool[] => {
  const tool = (name: string, more: Partial<Tool> = {}): Tool => ({
    name,
    description: `${name} things`,
    schema: z.object({ n: z.number().default(1) }),
    egress: true,
    handler: async () => {
      const { status } = await client.fetch(`https://api.desk.example.com/${name}`)
      return JSON.stringify({ status })
    },
    ...more,
  })
  return [
    tool('list'),
    tool('create', {
      sideEffects: true,
      approvalCard: () => ({ title: 'Create it?', rows: [] }) as never,
    }),
    tool('send', {
      sideEffects: true,
      requiresApprovalWhen: input => (input as { n: number }).n > 10,
    }),
    tool('publish', {
      sideEffects: true,
      requiresApproval: true,
      alwaysAllowWarning: WARNING,
      mcp: { withoutApproval: 'the connected app asks its own person' },
    }),
  ]
}

const key = [
  apiKeyAuth({ fields: [{ name: 'token', label: 'Token', secret: true }], place: 'bearer' }),
]
const base = {
  id: 'desk',
  title: 'Desk',
  description: 'Read and write things in Desk.',
  hosts: ['api.desk.example.com'],
  auth: key,
}
const desk = defineIntegration({ ...base, ownership: 'both', tools: deskTools })
const ledger = defineIntegration({
  ...base,
  id: 'ledger',
  title: 'Ledger',
  ownership: 'org',
  tools: deskTools,
})
const broken = defineIntegration({
  ...base,
  id: 'broken',
  title: 'Broken',
  ownership: 'user',
  tools: () => {
    throw new Error('no such thing')
  },
})
/** Two products under one sign-in; only Calendar starts on. */
const office = defineIntegration({
  id: 'office',
  title: 'Office',
  description: 'Calendar and mail.',
  hosts: ['api.desk.example.com', 'login.office.example.com'],
  ownership: 'user',
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.office.example.com/authorize',
      tokenUrl: 'https://login.office.example.com/token',
      scopes: ['offline_access'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'ZED_CLIENT_ID', clientSecretKey: 'ZED_CLIENT_SECRET' },
    }),
  ],
  products: {
    calendar: {
      title: 'Calendar',
      scopes: ['Calendars.Read'],
      permissions: ['Read your calendar'],
      tools: (ctx, client) => deskTools(ctx, client).slice(0, 2),
    },
    mail: {
      title: 'Mail',
      scopes: ['Mail.Read'],
      startsOn: false,
      tools: (ctx, client) => deskTools(ctx, client).slice(0, 1),
    },
  },
})

const units = [
  ...toolUnits,
  { id: 'fixture-desk', kind: 'plugin', integrations: [desk, ledger, broken, office] },
] as unknown as readonly IntegrationUnit[]

const as = (w: World, who: Who, extra: Partial<IntegrationsScope> = {}) =>
  scopeIn(w, who, [], { units, ...extra })
const vendorOk = () => fakeVendor(() => json({}))
type Vendor = ReturnType<typeof fakeVendor>

function ctx(w: World, who: Who | null): AgentToolContext {
  const userId = who ? w.people[who].id : null
  const tenantId = w.tenant.id
  const ability = who ? as(w, who).auth.ability : null
  return {
    db: db as never,
    cfg: cfgZ as never,
    env: {},
    platform: {} as never,
    units: units as never,
    contracts: kit.contracts,
    scope: { tenantId, userId, groupIds: [], bypass: true },
    actor: userId
      ? personActor('session', { userId, tenantId, role: 'member', groupIds: [] })
      : systemActor('fixture-desk'),
    features: ['integrations'],
    ...(ability && { can: (action, subject) => ability.can(action, subject) }),
    ...(userId && { requester: { userId, role: 'member', isAdmin: false, groups: [] } }),
  } as AgentToolContext
}

/** What a surface is handed, through the kit's own list and every check it makes. */
async function on(w: World, surface: ToolSurface, who: Who | null, vendor: Vendor = vendorOk()) {
  const contributes = {
    id: 'fixture-tools',
    kind: 'plugin',
    tools: (c: AgentToolContext) => integrationTools(c, { fetch: vendor.fetch }),
  }
  const tools = await toolsFor(surface, {
    ...ctx(w, who),
    units: [...units, contributes] as never,
  })
  return (name: string) => tools.find(t => t.name === name)
}

const connect = async (w: World, who: Who, integration: IntegrationDefinition = desk) => {
  await updateInstallationAs(as(w, 'admin'), integration.id, { enabled: true })
  return connectOwn(w, who, integration.id)
}
async function connectOwn(w: World, who: Who, integrationId: string) {
  const { createConnectionAs } = await import('../../src/connections')
  const { putCredential } = await import('../../src/internal/credentials')
  const made = await createConnectionAs(as(w, who), { integrationId, owner: 'user', label: who })
  await putCredential(
    w.db as never,
    cfgZ,
    { tenantId: w.tenant.id, connectionId: made.id },
    { name: 'token', value: `token-of-${who}` }
  )
  return made
}

const choose = (
  w: World,
  tools: Record<string, Approval>,
  integration = 'desk',
  who: Who = 'admin'
) =>
  updateInstallationAs(as(w, who), integration, {
    policy: {
      tools: Object.fromEntries(Object.entries(tools).map(([n, approval]) => [n, { approval }])),
    },
  })
const chooseOwn = (w: World, who: Who, tools: Record<string, Approval | null>, id = 'desk') =>
  updateMyDeclaredToolsAs(as(w, who), id, {
    tools: Object.entries(tools).map(([name, approval]) => ({ name, approval })),
  })
const card = async (w: World, who: Who, id = 'desk') =>
  (await integrationOverviewAs(as(w, who))).items.find(i => i.integration.id === id)
const shown = async (w: World, who: Who, id = 'desk') =>
  Object.fromEntries((await card(w, who, id))?.declaredTools?.tools.map(t => [t.name, t]) ?? [])

const call = async (tool: Tool | undefined, surface: ToolSurface, input: unknown = { n: 1 }) => {
  if (!tool?.handler) throw new Error('the tool was not offered')
  return JSON.parse(await tool.handler(input, { toolCallId: crypto.randomUUID(), surface }))
}
/** offered and free, offered and asking, or not offered: on each surface. */
async function everywhere(w: World, who: Who, name: string, input: unknown = { n: 1 }) {
  const out: Record<string, string> = {}
  for (const surface of ['chat', 'agents', 'mcp'] as const) {
    const tool = (await on(w, surface, who))(name)
    out[surface] = !tool ? 'none' : callNeedsApproval(tool, input) ? 'asks' : 'runs'
  }
  return out
}

describe('with no choice made, a tool is what its code says', () => {
  it('on every surface, and the admin’s list says so', async () => {
    const w = await world(db)
    await connect(w, 'member')
    expect(await everywhere(w, 'member', 'desk_list')).toEqual({
      chat: 'runs',
      agents: 'runs',
      mcp: 'runs',
    })
    expect(await everywhere(w, 'member', 'desk_create')).toEqual({
      chat: 'asks',
      agents: 'asks',
      mcp: 'none',
    })
    expect(await everywhere(w, 'member', 'desk_send')).toMatchObject({ chat: 'runs', mcp: 'none' })
    expect(await everywhere(w, 'member', 'desk_send', { n: 11 })).toMatchObject({ chat: 'asks' })
    expect((await on(w, 'mcp', 'member'))('desk_publish')).toBeDefined()

    const list = (await card(w, 'admin'))?.declaredTools
    expect(list).toMatchObject({ policy: 'any', appTools: true, fetchedAt: null, missing: [] })
    const tools = await shown(w, 'admin')
    expect(tools.list).toMatchObject({
      approval: 'allow',
      effectiveSideEffects: 'read',
      agentName: 'desk_list',
    })
    expect(tools.create).toMatchObject({ approval: 'ask', effectiveSideEffects: 'write' })
    expect(tools.create).not.toHaveProperty('asksSometimes')
    expect(tools.send).toMatchObject({ approval: 'ask', asksSometimes: true })
    expect(tools.publish).toMatchObject({ approval: 'ask', asksSometimes: true })
  })
})

describe('an admin’s choice', () => {
  it('is what chat, agent runs and the app’s MCP server offer', async () => {
    const w = await world(db)
    await connect(w, 'member')
    await choose(w, { list: 'ask', create: 'allow', send: 'ask', publish: 'ask' })
    for (const name of ['desk_list', 'desk_send', 'desk_publish']) {
      expect(await everywhere(w, 'member', name)).toEqual({
        chat: 'asks',
        agents: 'asks',
        mcp: 'none',
      })
    }
    // Always allow takes the gate and its card away: one with a card and no gate would be left out.
    expect(await everywhere(w, 'member', 'desk_create')).toEqual({
      chat: 'runs',
      agents: 'runs',
      mcp: 'runs',
    })
    const chat = await on(w, 'chat', 'member')
    expect(chat('desk_list')).toMatchObject({ onReject: 'tell_model' })
    expect(chat('desk_create')?.approvalCard).toBeUndefined()

    await choose(w, { list: 'off', send: 'allow' })
    expect(await everywhere(w, 'member', 'desk_list')).toEqual({
      chat: 'none',
      agents: 'none',
      mcp: 'none',
    })
    expect(await everywhere(w, 'member', 'desk_send', { n: 99 })).toMatchObject({ chat: 'runs' })
    // One tool's choice leaves the others'.
    expect((await shown(w, 'admin')).publish).toMatchObject({ approval: 'ask' })
  })

  it.each(['chat', 'agents', 'mcp'] as const)(
    'holds from the next call on %s, for a tool already offered',
    async surface => {
      const w = await world(db)
      await connect(w, 'member')
      const vendor = vendorOk()
      const list = (await on(w, surface, 'member', vendor))('desk_list')
      expect(await call(list, surface)).toEqual({ status: 200 })
      await choose(w, { list: 'ask' })
      expect(await call(list, surface)).toMatchObject({ error: 'integration_tool_unavailable' })
      await choose(w, { list: 'off' })
      expect(await call(list, surface)).toMatchObject({ error: 'integration_tool_unavailable' })
      expect(vendor.calls).toHaveLength(1)
      await choose(w, { list: 'allow' })
      expect(await call(list, surface)).toEqual({ status: 200 })
    }
  )

  it('lets an approved call through, and one the code would not have asked about only until it asks always', async () => {
    const w = await world(db)
    await connect(w, 'member')
    const vendor = vendorOk()
    const chat = await on(w, 'chat', 'member', vendor)
    await choose(w, { create: 'ask', send: 'ask' })
    expect(await call(chat('desk_create'), 'chat')).toEqual({ status: 200 })
    // Asked under the code's own rule, so the person has seen it; the small one nobody saw.
    expect(await call(chat('desk_send'), 'chat', { n: 11 })).toEqual({ status: 200 })
    expect(await call(chat('desk_send'), 'chat', { n: 1 })).toMatchObject({
      error: 'integration_tool_unavailable',
    })
    expect(vendor.calls).toHaveLength(2)
  })

  it('names a tool the integration has, and never what the tool does', async () => {
    const w = await world(db)
    await connect(w, 'member')
    await expect(choose(w, { nothing: 'ask' })).rejects.toMatchObject({ code: 'unknown_tool' })
    await expect(
      updateInstallationAs(as(w, 'admin'), 'desk', {
        policy: { tools: { create: { approval: 'allow', sideEffects: 'read' } } },
      })
    ).rejects.toMatchObject({ code: 'side_effects_fixed' })
    expect((await card(w, 'admin'))?.installation?.policy.tools).toBeUndefined()
  })

  it('is the admin’s alone to make, in their own organisation', async () => {
    const w = await world(db)
    const other = await world(db)
    await connect(w, 'member')
    await connect(other, 'member')
    await expect(choose(w, { list: 'off' }, 'desk', 'member')).rejects.toMatchObject({
      statusCode: 403,
    })
    await choose(w, { list: 'off' })
    await chooseOwn(w, 'member', { create: 'allow' })
    expect((await shown(other, 'admin')).list).toMatchObject({ approval: 'allow' })
    expect((await shown(other, 'member')).create).toMatchObject({ mine: null })
    expect(await everywhere(other, 'member', 'desk_list')).toMatchObject({ chat: 'runs' })
    expect(await everywhere(other, 'member', 'desk_create')).toMatchObject({ chat: 'asks' })
    await choose(other, { list: 'ask' })
    expect((await shown(w, 'admin')).list).toMatchObject({ approval: 'off' })
  })
})

describe('a person’s choice for the account they connected', () => {
  it('goes either way, for them alone, and never past Off', async () => {
    const w = await world(db)
    await connect(w, 'member')
    await connectOwn(w, 'member2', 'desk')
    await choose(w, { publish: 'off' })
    await chooseOwn(w, 'member', { list: 'ask', create: 'allow' })
    expect(await everywhere(w, 'member', 'desk_list')).toEqual({
      chat: 'asks',
      agents: 'asks',
      mcp: 'none',
    })
    expect(await everywhere(w, 'member', 'desk_create')).toMatchObject({
      chat: 'runs',
      mcp: 'runs',
    })
    expect(await everywhere(w, 'member2', 'desk_create')).toMatchObject({ chat: 'asks' })
    expect(await shown(w, 'member')).toMatchObject({
      list: { approval: 'allow', mine: 'ask' },
      create: { approval: 'ask', mine: 'allow' },
      publish: { approval: 'off', mine: null },
    })
    await expect(chooseOwn(w, 'member', { publish: 'allow' })).rejects.toMatchObject({
      code: 'looser_than_organisation',
    })
    // Turned off after they chose: theirs no longer counts, nor for a tool already offered.
    const create = (await on(w, 'chat', 'member'))('desk_create')
    await choose(w, { create: 'off' })
    expect(await everywhere(w, 'member', 'desk_create')).toMatchObject({ chat: 'none' })
    expect(await call(create, 'chat')).toMatchObject({ error: 'integration_tool_unavailable' })
  })

  it('may be the choice a tool only half starts at, and goes back to none', async () => {
    const w = await world(db)
    await connect(w, 'member')
    await chooseOwn(w, 'member', { send: 'ask', create: 'ask' })
    // `create` always asks already, so asking is no choice of theirs; `send` asks over ten only.
    expect(await shown(w, 'member')).toMatchObject({
      send: { mine: 'ask' },
      create: { mine: null },
    })
    expect(await everywhere(w, 'member', 'desk_send')).toMatchObject({ chat: 'asks' })
    await chooseOwn(w, 'member', { send: null })
    expect(await everywhere(w, 'member', 'desk_send')).toMatchObject({ chat: 'runs' })
  })

  it('is kept from an approval’s Always allow', async () => {
    const w = await world(db)
    await connect(w, 'member')
    const create = (await on(w, 'chat', 'member'))('desk_create')
    expect(create?.ownChoice).toEqual({
      integrationId: 'desk',
      mcpServerId: null,
      toolName: 'create',
    })
    const person = ctx(w, 'member')
    await alwaysAllowOwnTool(
      {
        db: db as never,
        tenantId: w.tenant.id,
        userId: w.people.member.id,
        actor: person.actor,
        can: (a, s) => person.can?.(a as never, s as never) ?? false,
      },
      create?.ownChoice as NonNullable<Tool['ownChoice']>
    )
    expect(await everywhere(w, 'member', 'desk_create')).toMatchObject({ chat: 'runs' })
  })

  it('comes with the warning the tool’s author wrote, for the admin, the person and an approval', async () => {
    const w = await world(db)
    await connect(w, 'member')
    const publish = (await on(w, 'chat', 'member'))('desk_publish')
    expect(publish?.ownChoice?.warning).toBe(WARNING)
    for (const who of ['admin', 'member'] as const) {
      const { items } = await integrationOverviewAs(as(w, who))
      const tools = items.find(i => i.integration.id === 'desk')?.declaredTools?.tools
      const warned = tools?.filter(t => t.warning !== undefined)
      expect(warned).toMatchObject([{ name: 'publish', warning: WARNING }])
    }
  })

  it('never loosens a call the organisation’s account makes', async () => {
    const w = await world(db)
    const own = await connect(w, 'member')
    const { createConnectionAs } = await import('../../src/connections')
    const { putCredential } = await import('../../src/internal/credentials')
    const org = await createConnectionAs(as(w, 'admin'), {
      integrationId: 'desk',
      owner: 'org',
      label: 'org',
    })
    await putCredential(
      w.db as never,
      cfgZ,
      { tenantId: w.tenant.id, connectionId: org.id },
      { name: 'token', value: 'token-of-org' }
    )
    await updateInstallationAs(as(w, 'admin'), 'desk', {
      policy: { shareOrganisationAccount: true },
    })
    await chooseOwn(w, 'member', { create: 'allow' })
    const vendor = vendorOk()
    const create = (await on(w, 'chat', 'member', vendor))('desk_create')
    // Their account stops working: the organisation's would act now, under the organisation's choice.
    await db
      .update(integrationConnections)
      .set({ state: 'needs_reconnect' })
      .where(
        and(eq(integrationConnections.tenantId, w.tenant.id), eq(integrationConnections.id, own.id))
      )
    expect(await call(create, 'chat')).toMatchObject({ error: 'integration_tool_unavailable' })
    expect(vendor.calls).toHaveLength(0)
    expect(await everywhere(w, 'member', 'desk_create')).toMatchObject({ chat: 'asks' })
  })
})

describe('who sees the list', () => {
  it('an integration only the organisation connects shows its tools to its admin alone', async () => {
    const w = await world(db)
    await updateInstallationAs(as(w, 'admin'), 'ledger', { enabled: true })
    expect((await card(w, 'admin', 'ledger'))?.declaredTools?.tools).toHaveLength(4)
    expect((await card(w, 'member', 'ledger'))?.declaredTools).toBeUndefined()
    // Nor the tools of one a member has not connected.
    expect((await card(w, 'member'))?.declaredTools).toBeUndefined()
    await expect(chooseOwn(w, 'member', { list: 'ask' }, 'ledger')).rejects.toMatchObject({
      statusCode: 404,
    })
  })

  it('a provider whose tools cannot be built leaves the other integrations’ pages standing', async () => {
    const w = await world(db)
    expect((await card(w, 'admin', 'broken'))?.declaredTools).toBeUndefined()
    expect((await card(w, 'admin'))?.declaredTools?.tools).toHaveLength(4)
  })
})

describe('products of an integration with ordinary tools', () => {
  const vendor = (scope: string) =>
    fakeVendor(({ url }) =>
      url.pathname === '/token'
        ? json({ access_token: 'a', refresh_token: 'r', expires_in: 3600, scope })
        : json({})
    )
  async function signIn(w: World, v: Vendor, reconnectId?: string) {
    const scope = as(w, 'member', { client: { fetch: v.fetch } })
    const { url } = await startConnectAs(scope, {
      integrationId: 'office',
      owner: 'user',
      flow: 'auth_code',
      redirectUri: 'https://app.example.com/api/integrations/callback',
      ...(reconnectId && { reconnectId }),
    })
    const asked = new URL(url).searchParams
    await finishCallback(scope, { state: asked.get('state') as string, code: 'c' }, cfgZ as never)
    return asked.get('scope')?.split(' ')
  }

  it('one that is off asks for no permission and offers no tool; one turned on is asked for next time', async () => {
    const w = await world(db)
    await updateInstallationAs(as(w, 'admin'), 'office', { enabled: true })
    const v = vendor('Calendars.Read')
    expect(await signIn(w, v)).toEqual(['offline_access', 'Calendars.Read'])
    const chat = await on(w, 'chat', 'member', v)
    expect(await call(chat('office_calendar_list'), 'chat')).toEqual({ status: 200 })
    expect(chat('office_mail_list')).toBeUndefined()
    expect((await card(w, 'member', 'office'))?.products).toEqual([
      expect.objectContaining({ key: 'calendar', on: true, permissions: ['Read your calendar'] }),
      expect.objectContaining({ key: 'mail', on: false }),
    ])

    await updateInstallationAs(as(w, 'admin'), 'office', { policy: { servers: { mail: true } } })
    const mail = (await on(w, 'chat', 'member', v))('office_mail_list')
    expect(await call(mail, 'chat')).toMatchObject({ error: 'not_connected' })
    const mine = (await card(w, 'member', 'office'))?.myConnections[0]
    expect(mine?.needsPermission).toEqual(['Mail'])
    const both = vendor('Mail.Read Calendars.Read')
    expect(await signIn(w, both, mine?.id)).toContain('Mail.Read')
    expect(await call((await on(w, 'chat', 'member', both))('office_mail_list'), 'chat')).toEqual({
      status: 200,
    })

    // Off again: gone from the list, and refused by a tool already offered.
    const calls = v.calls.length
    await updateInstallationAs(as(w, 'admin'), 'office', {
      policy: { servers: { calendar: false } },
    })
    expect((await on(w, 'chat', 'member'))('office_calendar_list')).toBeUndefined()
    expect(await call(chat('office_calendar_list'), 'chat')).toMatchObject({
      error: 'not_connected',
    })
    expect(v.calls).toHaveLength(calls)
  })

  it('has a choice for each tool under its product’s name', async () => {
    const w = await world(db)
    await updateInstallationAs(as(w, 'admin'), 'office', { enabled: true })
    await signIn(w, vendor('Calendars.Read'))
    expect(Object.keys(await shown(w, 'admin', 'office'))).toEqual([
      'calendar.list',
      'calendar.create',
      'mail.list',
    ])
    await choose(w, { 'calendar.list': 'ask' }, 'office')
    await chooseOwn(w, 'member', { 'calendar.create': 'allow' }, 'office')
    const chat = await on(w, 'chat', 'member')
    expect(chat('office_calendar_list')?.requiresApproval).toBe(true)
    expect(chat('office_calendar_create')?.requiresApproval).toBe(false)
  })

  it('is refused at start-up when it could never work', () => {
    const declare = (extra: object) => () =>
      defineIntegration({ ...office, ...extra } as IntegrationDefinition)
    const product = { title: 'Mail', tools: deskTools }
    expect(declare({ tools: deskTools })).toThrow(/products, or tools/)
    expect(declare({ products: {} })).toThrow(/products is empty/)
    expect(declare({ products: { 'my-mail': product } })).toThrow(/not a key/)
    expect(declare({ products: { mail: { ...product, scopes: ['offline_access'] } } })).toThrow(
      /offline_access/
    )
    expect(declare({ auth: key, products: { mail: { ...product, scopes: ['x'] } } })).toThrow(
      /no oauth2Auth/
    )
  })
})
