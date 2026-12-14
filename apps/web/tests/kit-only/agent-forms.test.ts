/**
 * The kit scaffold's agent forms (`apps/web/src/ui/pages/agents/forms.tsx`): the run modal's three
 * rungs — a registered form, a form built from the agent's input schema, the JSON textarea.
 * Kit-only: the page is the kit's scaffold (the agents feature surface), which an app may rewrite
 * or remove.
 */
import type { JsonSchema } from '@rocketflare/kit-contracts/ai/interrupts'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { describe, expect, it, vi } from 'vitest'
import { formFor, jsonForm } from '@/ui/pages/agents/forms'

/** A registered form for the first rung, contributed the way a plugin would (`UiPlugin.agentForms`). */
const fixtureForm = vi.hoisted(() => ({
  initial: '',
  schema: undefined as never,
  Component: () => null,
}))

vi.mock('@/plugins/ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@/plugins/ui')>()
  const plugins = [
    ...actual.uiPlugins,
    { shared: { id: 'fixture', label: 'Fixture' }, agentForms: { 'fixture-agent': fixtureForm } },
  ]
  return { ...actual, UI_PLUGINS: plugins, uiPlugins: plugins }
})

describe('formFor', () => {
  /**
   * The middle rung had never fired in the running app: the server left `inputJsonSchema`
   * undefined, so every unregistered agent fell to the JSON textarea. This pins the rung itself —
   * the route's half is `tests/api/agent-runs.test.ts`, which checks the registry really emits a
   * schema this renderer accepts.
   */
  it('builds a form from the schema for an agent with no registered form', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: { topic: { type: 'string', maxLength: 2000 } },
      required: ['topic'],
    }
    const built = formFor({ key: 'unregistered-agent' as never, inputJsonSchema: schema })
    expect(built).not.toBe(jsonForm)
    expect(built.initial).toEqual({ topic: '' })
    expect(formFor({ key: 'nope' as never, inputJsonSchema: null })).toBe(jsonForm)
    // A registered form still wins the first rung.
    expect(formFor({ key: FIXTURE_AGENT, inputJsonSchema: schema })).toBe(fixtureForm)
  })
})
