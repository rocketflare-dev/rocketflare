/**
 * Fixture agents for the kit's CORE tests — the runtime, the routes, the run pages — so that none
 * of them borrows one of the example agents (`kind: "example"` surfaces in `.rocketflare.json`). An
 * app deletes an example by deleting its surface's `paths` and its registry lines; a core test that
 * named one would go red with it (`tests/kit-only/example-surfaces.test.ts` keeps it that way).
 *
 * The fixtures arrive through the seam a real plugin uses: a `SharedPlugin` declaring two
 * agent keys and two prompt keys, and a `ServerPlugin` carrying the definitions and the prompts.
 * An api test does not install them itself: it starts with `// @vitest-fixture-agents` and runs
 * in the `api-fixtures` project, whose setup (`tests/api-fixtures-setup.ts`) pushes
 * `fixtureShared` and `fixtureServer` into the real barrels once per worker, before the app is
 * imported. The UI reads only the contracts its assembly hands it (it validates `agentKey` with the
 * same enum), so a ui test mocks nothing: it renders with a `kitUi` whose `contracts` are built with
 * `fixtureShared` among the units (`apps/web/tests/kit-only/ui/helpers/fixture-agents.ts`), and
 * shares its worker's module registry. One that also needs a unit's UI half in the barrel, which
 * the forms and outputs registries read when they load, mocks both barrels ({@link
 * withFixtureShared}) and is isolated.
 *
 * A test that needs a different body or meta still swaps `AGENTS[FIXTURE_AGENT]` for the test, as
 * before. A test that only stores a key as an opaque string (a row, a trace name) uses the
 * constant without mocking anything.
 *
 * This module is imported from inside a `vi.mock` factory and by the project setup before the
 * app, so it imports nothing at runtime but `zod`: a value import of a composer
 * (`@rocketflare/shared/ai/agents`) would read a barrel before the fixture is in it.
 */

import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import type { PromptDefinition } from '@rocketflare/kit-contracts/ai/prompts'
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import { z } from 'zod'

const KEY_A = 'fixture-agent'
const KEY_B = 'fixture-agent-b'

/** An exclusive agent taking `{ text }`. Typed as a key so a test can pass it where one belongs. */
export const FIXTURE_AGENT = KEY_A as string as AgentKey
/** A second exclusive agent taking `{ topic }` — for "another agent beside it". */
export const FIXTURE_AGENT_B = KEY_B as string as AgentKey

const FIXTURE_PLUGIN_ID = 'fixture'

/**
 * The fixture unit's own feature flag: a key only the app's contracts know (the kit declares no
 * such flag), for a test proving a context reads the APP's flags. Off by default, as a unit's are.
 */
export const FIXTURE_FLAG = FIXTURE_PLUGIN_ID

const prompt = (key: string, title: string): PromptDefinition => ({
  key,
  title,
  description: `System prompt for the \`${key}\` test fixture agent.`,
  variables: ['appName', 'tenantName'],
  defaultText: `You are ${title} inside {{appName}}, working for {{tenantName}}.`,
})

/** The shared half: what the agent-key enum and the prompt-key list read. */
export const fixtureShared: SharedPlugin = {
  id: FIXTURE_PLUGIN_ID,
  label: 'Fixture agents (tests)',
  agentKeys: [FIXTURE_AGENT, FIXTURE_AGENT_B],
  promptKeys: [FIXTURE_AGENT, FIXTURE_AGENT_B],
  features: {
    [FIXTURE_FLAG]: {
      label: 'Fixture (tests)',
      description: 'The fixture unit’s flag: known only to contracts built with the fixture unit.',
      defaultState: 'off',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    },
  },
}

const fixtureAgent = (
  key: AgentKey,
  title: string,
  inputSchema: z.ZodTypeAny
): AnyAgentDefinition => ({
  meta: {
    key,
    title,
    description: `${title} (a test fixture).`,
    inputSchema,
    outputSchema: z.any(),
    promptKey: key,
    exclusive: true,
  },
  run: async () => ({}),
})

/**
 * The server half: the definitions and their prompts. Typed by what it carries, not as the app's
 * plugin type: the app's setup (`tests/api-fixtures-setup.ts`) puts it in the app's barrel.
 */
export const fixtureServer: FixtureServerPlugin = {
  shared: fixtureShared,
  // Keyed by the plain strings: `AgentKey` may be a single literal (an app with one agent), and
  // two computed keys of one literal type are a duplicate property to the compiler.
  agents: {
    [KEY_A]: fixtureAgent(
      FIXTURE_AGENT,
      'Fixture agent',
      z.object({ text: z.string().trim().min(1) })
    ),
    [KEY_B]: fixtureAgent(
      FIXTURE_AGENT_B,
      'Fixture agent B',
      z.object({ topic: z.string().trim().min(1) })
    ),
  },
  prompts: {
    [KEY_A]: prompt(KEY_A, 'Fixture agent'),
    [KEY_B]: prompt(KEY_B, 'Fixture agent B'),
  },
}

/** A fixture server plugin as these fixtures build one: its shared half, agents and prompts. */
export interface FixtureServerPlugin {
  readonly shared: SharedPlugin
  readonly agents: Readonly<Record<string, AnyAgentDefinition>>
  readonly prompts: Readonly<Record<string, PromptDefinition>>
}

/** The shared plugin barrel as a `vi.mock` factory receives it: what is appended to. */
export interface SharedBarrelLike {
  readonly sharedPlugins: readonly SharedPlugin[]
}

/** `@rocketflare/shared/plugins` with the fixture plugin appended. */
export function withFixtureShared<B extends SharedBarrelLike>(actual: B): B {
  const plugins = [...actual.sharedPlugins, fixtureShared]
  return { ...actual, SHARED_PLUGINS: plugins, sharedPlugins: plugins }
}
