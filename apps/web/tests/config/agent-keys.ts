/**
 * `AgentKey` as the type tests pin it: the closed union of the keys the app's units declare. An
 * app that declares no agent at all (every example agent removed, none of its own yet) types a key
 * as `string` instead (`AgentKeyFrom`, `@rocketflare/shared/kit/agents`), so a test asserting
 * "never widened to string" asserts it of this type, which is a key no string can be when there is
 * nothing to narrow to. Types only.
 */
import type { AgentKey, DeclaredAgentKeyFrom } from '@rocketflare/kit-contracts/registry/agents'
import type { CONTRACT_UNITS } from '@rocketflare/shared/units'

/** Whether the app's units declare at least one agent. */
export type DeclaresAgents = [DeclaredAgentKeyFrom<typeof CONTRACT_UNITS>] extends [never]
  ? false
  : true

/** `AgentKey` where the app declares agents; a key nothing matches where it declares none. */
export type ClosedAgentKey = DeclaresAgents extends true ? AgentKey : 'no agent is declared'
