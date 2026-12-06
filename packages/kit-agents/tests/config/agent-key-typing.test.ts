/**
 * `AgentKey` is the closed union of the keys the app's units declare, and the places a caller
 * names an agent are typed by it — never widened to `string`, which would let a misspelt key
 * compile and fail only at run time. Only an app that declares no agent at all types it as
 * `string` (there is nothing to narrow to; the runtime refuses every key). The `expectTypeOf` lines are checked by `pnpm typecheck`.
 */

import type { AgentKeyFrom } from '@rocketflare/kit-contracts/registry/agents'
import type { StartAgentRunInput } from '@rocketflare/kit-sdk/jobs'
import type { ClosedAgentKey, DeclaresAgents } from '@rocketflare/kit-testkit/internal/agent-keys'
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import type { CONTRACT_UNITS } from '@rocketflare/shared/units'
import { describe, expectTypeOf, it } from 'vitest'
import { type AgentDirectory, isInstalledAgent } from '../../src/definition'

/** What `isInstalledAgent(agents, key)` narrows `key` to: checked by the compiler, never called. */
function narrowed(agents: AgentDirectory, key: string): void {
  if (isInstalledAgent(agents, key)) expectTypeOf(key).toEqualTypeOf<AgentKey>()
}

describe('AgentKey', () => {
  it('is the units’ declared keys, not string', () => {
    expectTypeOf<AgentKey>().toEqualTypeOf<AgentKeyFrom<typeof CONTRACT_UNITS>>()
    expectTypeOf<string>().not.toExtend<ClosedAgentKey>()
    expectTypeOf<'not-an-agent-key'>().not.toExtend<ClosedAgentKey>()
  })

  it('is string only in an app that declares no agent at all', () => {
    expectTypeOf<DeclaresAgents extends true ? string : AgentKey>().toEqualTypeOf<string>()
  })

  it('types what a plugin starts a run with, and what an installed-agent check narrows to', () => {
    expectTypeOf<StartAgentRunInput['agentKey']>().toEqualTypeOf<AgentKey>()
    expectTypeOf(narrowed).toBeFunction()
    expectTypeOf<AgentDirectory['get']>().parameter(0).toEqualTypeOf<string>()
  })
})
