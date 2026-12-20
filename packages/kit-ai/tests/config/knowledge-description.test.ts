/**
 * A unit's `knowledgeDescription` reaches chat's system prompt through `search_knowledge`'s prompt
 * hint, no database, over `FakeChatClient`:
 *
 *   - the sentence of a unit the reader may open is sent on a chat request that offers search;
 *   - a unit turned off, or closed to the reader, adds nothing;
 *   - with no description the system prompt is sent unchanged, and search carries no hint.
 */

import { loadConfig } from '@kit-app/config'
import type { Database } from '@rocketflare/kit-core/db/client'
import { fullAccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import { PUBLIC_ACTOR } from '@rocketflare/kit-core/permissions/internal/actor'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { describe, expect, it } from 'vitest'
import { type AgentToolContext, knowledgeRegistered, toolsFor } from '../../src/knowledge/tools'
import { runStreamingChat } from '../../src/tool-loop/agent-loop'

const TENANT = '00000000-0000-4000-8000-0000000000d1'
const LEASES =
  'Leases for each property this organisation manages: rent, dates, break clauses, tenants.'
const MANUALS =
  'Service manuals for the equipment this organisation maintains: parts, intervals, faults.'

const leases = { id: 'leases', kind: 'domain', knowledgeDescription: LEASES } as const
const manuals = { id: 'manuals', kind: 'plugin', knowledgeDescription: MANUALS } as const

const env = createTestEnv()
const cfg = loadConfig(env)

// With `features` given, building the list never queries: the built-in tools only close over `db`.
function ctxFor(over: Partial<AgentToolContext> = {}): AgentToolContext {
  return {
    db: {} as Database,
    units: [...testHost.units, leases, manuals],
    contracts: testHost.contracts,
    cfg,
    env,
    platform: testPlatform(env),
    scope: fullAccessScope(TENANT),
    features: [],
    actor: PUBLIC_ACTOR,
    ...over,
  }
}

async function systemSent(ctx: AgentToolContext) {
  const client = new FakeChatClient([{ text: 'Done.' }])
  await runStreamingChat(client, {
    model: 'm',
    system: 'sys',
    messages: [{ role: 'user', content: 'When does the lease on unit 4 end?' }],
    tools: await toolsFor('chat', ctx),
    onDelta: () => {},
  })
  return client.calls[0]?.system as string
}

describe.skipIf(!knowledgeRegistered(testHost.units))('knowledgeDescription', () => {
  it('sends the sentence of every open unit when search is offered', async () => {
    const system = await systemSent(ctxFor())
    expect(system.startsWith('sys\n\n')).toBe(true)
    expect(system).toContain(LEASES)
    expect(system).toContain(MANUALS)
  })

  it('leaves out a unit the reader may not open, and one turned off', async () => {
    const closed = await systemSent(
      ctxFor({
        requester: {
          userId: 'u',
          role: 'member',
          isAdmin: false,
          groups: [],
          domains: ['manuals'],
        },
      })
    )
    expect(closed).not.toContain(LEASES)
    expect(closed).toContain(MANUALS)

    const off = await systemSent(ctxFor({ unitsOff: new Set(['leases']) }))
    expect(off).not.toContain(LEASES)
    expect(off).toContain(MANUALS)
  })

  it('sends the prompt unchanged when no unit declares one', async () => {
    const ctx = ctxFor({ units: [...testHost.units, { id: 'leases', kind: 'domain' }] })
    const search = (await toolsFor('chat', ctx)).find(t => t.name === 'search_knowledge')
    expect(search).toBeDefined()
    expect(search?.promptHint).toBeUndefined()
    expect(await systemSent(ctx)).toBe('sys')
  })
})
