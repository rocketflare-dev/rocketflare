// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/units.ts`. Do not edit: it is written from the kit's own file.
/**
 * Every unit's shared half — the installed plugins, then the app's own domains — as ONE list, and
 * the app's ONE entry in the kit's type registry.
 *
 * The five composers (`ai/agents.ts`, `jobs.ts`, `permissions.ts`, `features.ts`, `realtime.ts`)
 * publish `contracts`, which the kit's generic builders (`kit/*.ts`) build from `CONTRACT_UNITS`
 * — the app's own agents' unit, then `SHARED_UNITS` — so a domain's job types, agent keys, subjects, flags and realtime roots
 * join the closed sets exactly as a plugin's do, and the kit's contracts never import this file.
 *
 * Plugins first, so a collision (which the boundary check refuses) resolves the way it did before
 * domains existed. Like the barrels it reads, this module never imports a composer (it builds what they publish).
 */

import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { defineRoles, type RoleKeyFrom } from '@rocketflare/kit-contracts/registry/roles'
import type { ContractUnit } from '@rocketflare/kit-contracts/registry/units'
import { exampleAgentsUnit } from './ai/example-agents'
import { SHARED_DOMAINS, sharedDomains } from './app'
import { SHARED_PLUGINS } from './plugins'

/**
 * The keys of the app's own agents that belong to no domain, re-exported for `ai/agents.ts`,
 * which publishes them (it reads this module already, so they cost it no second import).
 */
export * from './ai/example-agents'

export const SHARED_UNITS = [...SHARED_PLUGINS, ...SHARED_DOMAINS] as const

/** The list widened for iteration; `SHARED_UNITS` is for type derivation. */
export const sharedUnits: readonly SharedPlugin[] = SHARED_UNITS

/** The ids of the app's own domains — what tells a unit's kind apart in the shared half. */
export const sharedDomainIds: ReadonlySet<string> = new Set(sharedDomains.map(d => d.id))

/**
 * What the composers hand the kit's builders: the app's own agents first (their keys lead
 * `AGENT_KEYS`), then every plugin and domain. Not `SHARED_UNITS` itself, which other code iterates
 * as "the installed plugins and domains" and which the app's own agents are not.
 */
export const CONTRACT_UNITS = [
  exampleAgentsUnit,
  ...SHARED_UNITS,
] as const satisfies readonly ContractUnit[]

/**
 * The tenant roles this app adds beside the kit's four (`owner`, `admin`, `member`, `support`):
 * the ONE place a role is declared. Each names its label, its rank (display order, and "accepting
 * an invitation never lowers a membership": above member's 100, below owner's 300) and the
 * built-in role it starts as (`like`: its cells, row posture and unit grants), for example
 *
 *     reviewer: { label: 'Reviewer', rank: 150, like: 'member' },
 *
 * The server's matrix picks it up from the contracts (`withAppRoles` in `src/kit.ts`), where its
 * cells change as any role's do (`withCells`). Nothing in the database changes: a role is stored
 * as text.
 */
export const APP_ROLES = defineRoles({})

/**
 * The app's contracts, built ONCE from `CONTRACT_UNITS`: the closed job, agent, feature and realtime
 * sets (`buildKitContracts`, `./kit/contracts.ts`). The five composers publish their names from it,
 * and the server hands it to the kit as `kit.contracts`; `./contracts.ts` is its public path. Built
 * here, beside the tuple, because `contracts.ts` importing this module while this module imported
 * it would read `CONTRACT_UNITS` before it is initialised.
 */
export const contracts = buildKitContracts(CONTRACT_UNITS, APP_ROLES)

/**
 * The app's ONE entry in the kit's type registry. Every closed union generic code sees (agent keys,
 * job envelopes, feature names, subjects) is derived from this tuple inside `kit/` by the same
 * `…From<U>` functions the composers' builders use, so those types and the schemas built here
 * cannot disagree. Types only; it lives in this module because every composer imports it, so any
 * program that sees a composed schema sees the registry filled.
 */
declare module '@rocketflare/kit-contracts/registry/registry' {
  interface KitRegistry {
    units: typeof CONTRACT_UNITS
    roles: RoleKeyFrom<typeof APP_ROLES>
  }
}
