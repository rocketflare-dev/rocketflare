/**
 * The contracts object with NOTHING registered (`tsconfig.kit.json`): built over the empty tuple it
 * is exactly `KitContracts`, and a package function typed by a slice compiles alone.
 */
import type { AgentKey } from '../../src/registry/agents'
import {
  buildKitContracts,
  type KitContracts,
  type KitContractsSlice,
} from '../../src/registry/contracts'
import type { FeatureDefinition, FeatureName } from '../../src/registry/features'
import type { CoreJobType } from '../../src/registry/jobs'
import type { Role } from '../../src/registry/permissions'
import type { Assert, Equal } from '../equal'

const empty = buildKitContracts([] as const)

/** A package function as kit code writes one: it takes a slice, never the app's object. */
export function agentKeysOf(contracts: KitContractsSlice<'agents'>): readonly AgentKey[] {
  return contracts.agents.AGENT_KEYS
}

export type ContractsChecks = [
  Assert<Equal<typeof empty, KitContracts>>,
  Assert<Equal<KitContracts['units'], readonly []>>,
  Assert<Equal<(typeof empty.jobs.JOB_TYPES)[number], CoreJobType>>,
  Assert<Equal<(typeof empty.agents.AGENT_KEYS)[number], never>>,
  // No unit declares a flag: the registry is the core flags, and indexing it is a definition, never
  // `never` (found in the field when a copy's flag list could be empty).
  Assert<Equal<(typeof empty.features.FEATURE_FLAGS)[FeatureName], FeatureDefinition>>,
  // Nothing registered: the roles are the kit's four.
  Assert<Equal<(typeof empty.roles.keys)[number], 'owner' | 'admin' | 'member' | 'support'>>,
  Assert<Equal<Role, 'owner' | 'admin' | 'member' | 'support'>>,
]

export const keys = agentKeysOf(empty)
