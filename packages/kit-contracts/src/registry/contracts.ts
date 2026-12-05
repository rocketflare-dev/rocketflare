/**
 * The kit's contracts for one app, as ONE object: the closed job, agent, feature and realtime sets
 * the app's units open, each built by its generic builder (`./jobs.ts`, `./agents.ts`,
 * `./features.ts`, `./realtime.ts`) from the same unit tuple, with the tuple itself beside them.
 *
 * The app builds it once (`packages/shared/src/contracts.ts`) and hands it to the kit: a request
 * carries it (`contractsOf(c)`), a job, cron, email or Workflow step its context, the jobs
 * capability its job schemas, a tool script its shell entry's argument. Kit code never imports the
 * app's object; it takes the slice it needs as a parameter, typed {@link KitContractsSlice}.
 *
 * Generic like the rest of `src/kit/`: it imports zod-built siblings only, never the app's unit
 * lists, so a package compiled alone sees the kit's own members (`RegisteredUnits` is empty).
 */
import { buildAgentContracts } from './agents'
import { buildFeatureContracts } from './features'
import { buildJobSchemas } from './jobs'
import { buildRealtime } from './realtime'
import type { RegisteredRole, RegisteredUnits } from './registry'
import {
  type AddedRole,
  type AddedRoles,
  type BuiltInRole,
  buildRoleContracts,
  type RoleContractOptions,
  type RoleKeyFrom,
} from './roles'
import type { ContractUnit } from './units'

/** The contracts object over `units` and the app's added roles `A`. */
function composeContracts<
  const U extends readonly ContractUnit[],
  const A extends AddedRoles = Record<never, AddedRole>,
>(units: U, roles: A, roleOptions?: RoleContractOptions<RoleKeyFrom<A>>) {
  return {
    units,
    jobs: buildJobSchemas(units),
    agents: buildAgentContracts(units),
    features: buildFeatureContracts(units),
    realtime: buildRealtime(units),
    roles: buildRoleContracts<A>(roles, roleOptions),
  }
}

/**
 * Every closed contract over `units`, in one object. `features` is the merged flag registry
 * (`FEATURES`, `FEATURE_FLAGS`, `FEATURE_KEYS`, `isFeatureName`, `featureNameSchema`) and every
 * contract that embeds its keys, with the evaluator bound to it. `roles` is the kit's four tenant
 * roles and the ones the app adds (`roles`, `./roles.ts`): labels, ranks, who may be given each,
 * and the role schemas a request embeds. With no `roles` argument, the kit's four alone (two
 * signatures, so contracts built without an app's roles never type as that app's).
 */
export function buildKitContracts<const U extends readonly ContractUnit[]>(
  units: U
): ReturnType<typeof composeContracts<U>>
export function buildKitContracts<
  const U extends readonly ContractUnit[],
  const A extends AddedRoles,
>(
  units: U,
  roles: A,
  roleOptions?: RoleContractOptions<RoleKeyFrom<A>>
): ReturnType<typeof composeContracts<U, A>>
export function buildKitContracts(
  units: readonly ContractUnit[],
  roles: AddedRoles = {},
  roleOptions?: RoleContractOptions<string>
): unknown {
  return composeContracts(units, roles, roleOptions)
}

/**
 * What `buildKitContracts` returns for a unit tuple, with the role contracts over `R` (the kit's
 * four unless the app registers more: `RegisteredRole`).
 */
export type KitContractsFrom<
  U extends readonly ContractUnit[],
  R extends string = RegisteredRole,
> = ReturnType<typeof composeContracts<U, Record<Exclude<R, BuiltInRole>, AddedRole>>>

/** The registered app's contracts: what `kit.contracts` is, and what kit code is handed. */
export type KitContracts = KitContractsFrom<RegisteredUnits>

/**
 * What a kit function takes: the parts it reads, and ALWAYS `units`. Keys and variants are
 * covariant, so contracts built from a SUBSET of the app's units would fit a slice of `agents`
 * alone without a word; the unit tuple is what makes the compiler refuse them.
 */
export type KitContractsSlice<K extends Exclude<keyof KitContracts, 'units'>> = Pick<
  KitContracts,
  'units' | K
>
