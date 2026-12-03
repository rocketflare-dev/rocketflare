/**
 * The contracts object against the fixture registry (`tsconfig.kit-fixture.json`): built from the
 * registered tuple it is exactly `KitContracts`, a package function typed by a slice reads the
 * closed unions with no cast, and the failure cases the slice type exists for are refused.
 */
import { z } from 'zod'
import type { AgentKey, AgentRun } from '../../src/registry/agents'
import {
  buildKitContracts,
  type KitContracts,
  type KitContractsSlice,
} from '../../src/registry/contracts'
import type { FeatureName } from '../../src/registry/features'
import type { JobEnvelope, JobType } from '../../src/registry/jobs'
import type { ContractUnit } from '../../src/registry/units'
import type { Assert, Equal } from '../equal'
import { FIXTURE_ROLES, FIXTURE_UNITS } from './units'

const contracts = buildKitContracts(FIXTURE_UNITS, FIXTURE_ROLES)

/** Package functions as kit code writes them: each takes the slice it reads. */
export function statsKeys(c: KitContractsSlice<'agents'>): readonly AgentKey[] {
  return c.agents.AGENT_KEYS
}
export function jobTypes(c: KitContractsSlice<'jobs'>): readonly JobType[] {
  return c.jobs.JOB_TYPES
}
export function featureKeys(c: KitContractsSlice<'features'>): readonly FeatureName[] {
  return c.features.FEATURE_KEYS
}

export type ContractsChecks = [
  Assert<Equal<typeof contracts, KitContracts>>,
  Assert<Equal<KitContractsSlice<'agents'>, Pick<KitContracts, 'units' | 'agents'>>>,
  Assert<Equal<(typeof contracts.agents.AGENT_KEYS)[number], AgentKey>>,
  Assert<Equal<z.infer<typeof contracts.agents.agentRunSchema>, AgentRun>>,
  Assert<Equal<z.infer<typeof contracts.jobs.jobEnvelopeSchema>, JobEnvelope>>,
  Assert<Equal<(typeof contracts.features.FEATURES)[number], FeatureName>>,
]

export const fine = [statsKeys(contracts), jobTypes(contracts), featureKeys(contracts)]

// ---- The failure cases -------------------------------------------------------------------------

/** Contracts built from a SUBSET of the app's units: here, none of them. */
const subset = buildKitContracts([] as const)

// Without `units`, a subset fits silently: keys and variants are covariant.
export const silently: Pick<KitContracts, 'agents'> = subset

// The slice always carries `units`, so the compiler refuses the subset.
// @ts-expect-error contracts built from another unit list are not this app's
export const refusedSlice = statsKeys(subset)
// @ts-expect-error nor where the whole object is wanted
export const refusedWhole: KitContracts = subset

// A unit the app did not register does not fit either, whatever it declares.
const other = { id: 'other', agentKeys: ['other-agent'] } as const satisfies ContractUnit
// @ts-expect-error an agent key no registered unit declares
export const refusedOther = statsKeys(buildKitContracts([other] as const))

// A kit table keyed by the registered union refuses a key no unit declares.
export const handlers: { [T in JobType]?: () => void } = {
  'orders.sync': () => {},
  // @ts-expect-error not a registered job type
  'orders.unknown': () => {},
}

export const parsed = z.object({ run: contracts.agents.agentRunSchema })
