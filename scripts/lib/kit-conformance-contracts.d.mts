/** Types for `kit-conformance-contracts.mjs` (no `allowJs`). */

export type ContractStatus = 'covered' | 'declared, suite missing'

export interface ContractDeclaration {
  id: string
  what: string
  offers?: readonly { module: string; names?: readonly string[]; package?: string }[]
  routes?: readonly string[]
  implementedBy?: readonly { package: string; prefix?: string }[]
  callers: readonly string[]
  status: ContractStatus
}

export const ROUTE_CALLER_PACKAGES: readonly string[]
export const CONTRACT_ONLY_CALLER_PACKAGES: readonly string[]
export const CONFORMANCE_CONTRACTS: Readonly<Record<string, readonly ContractDeclaration[]>>
