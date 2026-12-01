/**
 * Agent keys, the generic half. The kit owns NO agent key: the agents it ships are examples an app
 * keeps, changes or deletes, so their keys are the app's and arrive like any unit's
 * (`../ai/example-agents.ts`). The closed set may therefore be EMPTY — compiled alone it is `never`
 * — and `agentKeySchema` is a refined string rather than a `z.enum`, which needs a non-empty tuple.
 *
 * Nothing derives JSON Schema from `agentKeySchema` (a tool's input schema never embeds it, and
 * `agentInfoSchema.inputJsonSchema` is the AGENT's input), so the enum's `enum: […]` listing was
 * never shown to a model or an MCP client. The UI's agent filter and the CLI list `AGENT_KEYS`.
 */
import { z } from 'zod'
import type { RegisteredUnits } from './registry'
import type { ContractUnit, DeclaredBy } from './units'

/** The agent keys the given units declare, in unit order. */
export type AgentKeyFrom<U extends readonly ContractUnit[]> = NonNullable<
  DeclaredBy<U[number], 'agentKeys'>
>[number]

/** An agent key carried without checking it against an app's agents (a row, a log line). */
export const agentKeyBaseSchema = z.string().min(1)

/**
 * The closed agent-key contracts for a unit tuple: `AGENT_KEYS` (every unit's, in unit order),
 * `isAgentKey`, and `agentKeySchema`, which accepts exactly those keys.
 */
export function buildAgentContracts<const U extends readonly ContractUnit[]>(units: U) {
  type Key = AgentKeyFrom<U>
  // Cast: `flatMap` answers `string[]`, which a generic body cannot relate to the deferred
  // `AgentKeyFrom<U>` (not even as comparable, hence through `unknown`).
  const AGENT_KEYS = units.flatMap(unit => unit.agentKeys ?? []) as unknown as readonly Key[]
  const known: ReadonlySet<string> = new Set(AGENT_KEYS)
  const isAgentKey = (value: string): value is Key => known.has(value)
  const agentKeySchema = z.string().refine(isAgentKey, { message: 'Unknown agent' })
  return { AGENT_KEYS, isAgentKey, agentKeySchema }
}

/** What `buildAgentContracts` returns for a unit tuple. */
export type AgentContractsFrom<U extends readonly ContractUnit[]> = ReturnType<
  typeof buildAgentContracts<U>
>

// ---- The registered app's closed set, for generic code -------------------------------------

/** The app's agent keys; `never` when nothing is registered. */
export type AgentKey = AgentKeyFrom<RegisteredUnits>
