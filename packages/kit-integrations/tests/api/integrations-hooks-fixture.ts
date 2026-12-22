/**
 * A fixture plugin for the inbox job's tests, installed the way a real one is: by mocking the two
 * barrels in a `// @vitest-isolate` file (`integrations-webhooks-inbox.test.ts`). It declares one
 * integration, `hookfix`, whose `toEvents` is steered by the delivery's `mode`, and one agent a
 * `hookfix.changed` event starts. Its ids are its own: no plugin's key is borrowed.
 *
 * Imported from inside `vi.mock` factories, so it imports only `zod` and the declaration helpers.
 */
import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import { z } from 'zod'
import { defineIntegration, defineWebhooks, noAuth } from '../../src/define'

export const HOOKFIX_ID = 'hookfix'
export const HOOKFIX_EVENT = 'hookfix.changed'
export const HOOKFIX_AGENT = 'hookfix.auto' as string as AgentKey

/** What a test reads of what `toEvents` was handed. */
export const seen: {
  deliveryId: string
  hasClient: boolean
  connectionId: string | null
}[] = []
/** How many times `toEvents` ran. */
export const counter = { toEvents: 0 }

export const SECRET_IN_PAYLOAD = 'payload-secret-7f3a91'
export const SECRET_IN_ERROR = 'error-secret-c04d52'

const events = {
  changed: z.object({ thingId: z.string(), text: z.string() }).strict(),
  other: z.object({ n: z.number() }),
}

export const hookfix = defineIntegration({
  id: HOOKFIX_ID,
  title: 'Hookfix',
  description: 'A fixture vendor that sends webhooks.',
  hosts: ['api.hookfix.example.com'],
  auth: [noAuth],
  ownership: 'org',
  events,
  webhooks: defineWebhooks(events, {
    mode: 'endpoint',
    toEvents: async (payload, ctx) => {
      counter.toEvents++
      seen.push({
        deliveryId: ctx.deliveryId,
        hasClient: ctx.client !== null,
        connectionId: ctx.connection?.id ?? null,
      })
      const body = payload as { mode?: string; thingId?: string; text?: string }
      switch (body.mode) {
        case 'two':
          return [
            { name: 'changed', payload: { thingId: 'a', text: body.text ?? 'one' } },
            { name: 'other', payload: { n: 2 } },
          ]
        case 'throw':
          throw new Error(`the vendor said ${SECRET_IN_ERROR} and ${JSON.stringify(payload)}`)
        case 'bad':
          return [{ name: 'changed', payload: { thingId: 5 } as never }]
        case 'extra':
          return [
            { name: 'changed', payload: { thingId: 'a', text: 'ok', secret: SECRET_IN_PAYLOAD } },
          ]
        case 'undeclared':
          return [{ name: 'nope', payload: {} } as never]
        case 'fetch': {
          const res = await ctx.client?.fetch('https://api.hookfix.example.com/changes')
          const text = res ? await res.text() : ''
          return [{ name: 'changed', payload: { thingId: 'f', text } }]
        }
        default:
          return [
            { name: 'changed', payload: { thingId: body.thingId ?? 't', text: 'Look at it.' } },
          ]
      }
    },
  }),
})

export const hookfixShared: SharedPlugin = {
  id: HOOKFIX_ID,
  label: 'Hookfix (tests)',
  agentKeys: [HOOKFIX_AGENT],
  promptKeys: ['hookfix-auto'],
}

const agent = {
  meta: {
    key: HOOKFIX_AGENT,
    title: 'Hookfix agent',
    description: 'Started by a hookfix event (a test fixture).',
    inputSchema: z.object({ text: z.string().trim().min(1) }),
    outputSchema: z.any(),
    promptKey: 'hookfix-auto',
    exclusive: false,
  },
  run: async () => ({}),
  triggers: [{ event: HOOKFIX_EVENT, input: (p: { text: string }) => ({ text: p.text }) } as never],
} as unknown as AnyAgentDefinition

export const hookfixServer = {
  shared: hookfixShared,
  integrations: [hookfix],
  agents: { [HOOKFIX_AGENT as string]: agent },
  prompts: {
    'hookfix-auto': {
      key: 'hookfix-auto',
      title: 'hookfix-auto',
      description: 'System prompt for hookfix-auto.',
      variables: [],
      defaultText: 'You are hookfix-auto.',
    },
  },
}

interface SharedBarrelLike {
  readonly sharedPlugins: readonly SharedPlugin[]
}
interface ServerBarrelLike {
  readonly serverPlugins: readonly unknown[]
}

export function withHookfixShared<B extends SharedBarrelLike>(actual: B): B {
  const plugins = [...actual.sharedPlugins, hookfixShared]
  return { ...actual, SHARED_PLUGINS: plugins, sharedPlugins: plugins }
}

export function withHookfixServer<B extends ServerBarrelLike>(actual: B): B {
  const plugins = [...actual.serverPlugins, hookfixServer]
  return { ...actual, SERVER_PLUGINS: plugins, serverPlugins: plugins }
}
