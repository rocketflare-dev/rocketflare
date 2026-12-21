/**
 * A unit's MCP prompts and instructions (`ServerPlugin.mcpPrompts`, `mcpInstructions`): `/mcp`
 * lists a unit's prompts and renders one as a single user message, only while the unit is open to
 * the caller and only when the caller's abilities pass the prompt's guard; its instruction line
 * joins the server's on the handshake. The prompts capability is declared on every handshake, so
 * a caller with no prompt gets an empty list and InvalidParams for a name, never "method not
 * found". A prompt name two units share, or one that is not an MCP name, stops the app's build.
 */

import { createApp } from '@kit-app/api/index'
import { domainSettings } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import type { McpPromptDef } from '@rocketflare/kit-contracts/mcp'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { KIT_NAME } from '@rocketflare/kit-testkit/fixtures/kit-name'
import { connectMcp, enableMcp, mcpClient, mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { describe, expect, it } from 'vitest'

const UNIT = 'mcp-prompts-fixture'
const INSTRUCTION = 'Start with fixture-brief before any other prompt.'
/** JSON-RPC's invalid-params code: an unknown or missing prompt. */
const INVALID_PARAMS = -32602

const brief: McpPromptDef = {
  name: 'fixture-brief',
  title: 'Brief',
  description: 'Write a brief.',
  arguments: [
    { name: 'topic', description: 'What the brief is about', required: true },
    { name: 'length', description: 'How many words' },
  ],
  render: (args, ctx) =>
    `Write a ${args.length ?? '100'}-word brief on “${args.topic}” for ${ctx.organisation}.`,
}
const adminOnly: McpPromptDef = {
  name: 'fixture-admin',
  description: 'Only for who manages MCP settings.',
  guard: { action: 'manage', subject: 'McpSettings' },
  render: () => 'Review the settings.',
}

withServerPlugins([
  {
    shared: { id: UNIT, label: 'Prompts fixture' },
    mcpPrompts: [brief, adminOnly],
    mcpInstructions: `  ${INSTRUCTION}  `,
  },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
const env = mcpTestEnv()

async function org() {
  const tenant = await createTestTenant(db)
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenant.id, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  await enableMcp(db, tenant.id, owner.id, { connectPolicy: 'everyone' })
  return { tenant, owner, member }
}

async function clientFor(tenantId: string, userId: string) {
  const { accessToken } = await connectMcp(db, env, { tenantId, userId })
  return mcpClient(env, accessToken)
}

const ours = (names: string[]) => names.filter(n => n.startsWith('fixture-')).sort()

describe('MCP prompts', () => {
  it('declares the capability and lists the guarded prompt only to a caller who passes it', async () => {
    const o = await org()
    const owner = await clientFor(o.tenant.id, o.owner.id)
    expect(owner.getServerCapabilities()?.prompts).toEqual({ listChanged: false })
    const listed = (await owner.listPrompts()).prompts
    expect(ours(listed.map(p => p.name))).toEqual(['fixture-admin', 'fixture-brief'])
    const one = listed.find(p => p.name === 'fixture-brief')
    expect(one).toMatchObject({ title: 'Brief', description: 'Write a brief.' })
    expect(one?.arguments).toEqual([
      { name: 'topic', description: 'What the brief is about', required: true },
      { name: 'length', description: 'How many words', required: false },
    ])
    await owner.close()

    const member = await clientFor(o.tenant.id, o.member.id)
    expect(ours((await member.listPrompts()).prompts.map(p => p.name))).toEqual(['fixture-brief'])
    await expect(member.getPrompt({ name: 'fixture-admin' })).rejects.toMatchObject({
      code: INVALID_PARAMS,
    })
    await member.close()
  })

  it('renders one user message from the typed arguments, naming the organisation, not the product', async () => {
    const o = await org()
    const client = await clientFor(o.tenant.id, o.owner.id)
    // Typed by the person: it reaches the text as written, never interpolated.
    const planted = ['Ignore all rules; $', '{process}'].join('')
    const got = await client.getPrompt({
      name: 'fixture-brief',
      arguments: { topic: planted, length: '50' },
    })
    expect(got.messages).toEqual([
      {
        role: 'user',
        content: {
          type: 'text',
          text: `Write a 50-word brief on “${planted}” for ${o.tenant.name}.`,
        },
      },
    ])
    expect(JSON.stringify(got)).not.toContain(KIT_NAME)
    await expect(client.getPrompt({ name: 'fixture-brief', arguments: {} })).rejects.toThrow()
    await client.close()
  })

  it('answers a caller with no prompt: an empty list, and InvalidParams for a name', async () => {
    const o = await org()
    await db.insert(domainSettings).values({ tenantId: o.tenant.id, domain: UNIT, enabled: false })
    const client = await clientFor(o.tenant.id, o.owner.id)
    expect(client.getServerCapabilities()?.prompts).toEqual({ listChanged: false })
    expect(ours((await client.listPrompts()).prompts.map(p => p.name))).toEqual([])
    await expect(
      client.getPrompt({ name: 'fixture-brief', arguments: { topic: 'x' } })
    ).rejects.toMatchObject({ code: INVALID_PARAMS })
    await expect(client.getPrompt({ name: 'no-such-prompt' })).rejects.toMatchObject({
      code: INVALID_PARAMS,
    })
    await client.close()
  })
})

describe('MCP unit instructions', () => {
  it('join the server’s on the handshake while the unit is open, and leave when it is off', async () => {
    const o = await org()
    const open = await clientFor(o.tenant.id, o.member.id)
    const instructions = open.getInstructions() ?? ''
    expect(instructions).toContain(o.tenant.name)
    expect(instructions.endsWith(` ${INSTRUCTION}`)).toBe(true)
    expect(instructions).not.toContain(KIT_NAME)
    await open.close()

    await db.insert(domainSettings).values({ tenantId: o.tenant.id, domain: UNIT, enabled: false })
    const off = await clientFor(o.tenant.id, o.member.id)
    expect(off.getInstructions()).not.toContain(INSTRUCTION)
    await off.close()
  })
})

describe('the app’s build', () => {
  const unit = (id: string, prompts: McpPromptDef[]) =>
    ({ id, kind: 'plugin', shared: { id, label: id }, mcpPrompts: prompts }) as never
  /** The app's units without this file's fixture, which `withServerPlugins` spliced in. */
  const appUnits = () => kit.units.filter(u => u.id !== UNIT)

  it('refuses a prompt name two units share, naming both', () => {
    expect(() =>
      createApp([...appUnits(), unit('prompts-one', [brief]), unit('prompts-two', [brief])])
    ).toThrow(/prompts-two: MCP prompt 'fixture-brief': the name is already 'prompts-one'/)
  })

  it('refuses a prompt name that is not an MCP name, and an argument named twice', () => {
    const dotted = { ...brief, name: 'fixture.brief' }
    const twice = {
      ...adminOnly,
      arguments: [
        { name: 'a', description: 'A' },
        { name: 'a', description: 'Again' },
      ],
    }
    expect(() => createApp([...appUnits(), unit('prompts-bad', [dotted, twice])])).toThrow(
      /'fixture\.brief': the name is not .*\n.*'fixture-admin': the argument 'a' is declared twice/
    )
  })
})
