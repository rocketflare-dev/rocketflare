/**
 * Hand-written types for `kit-actor-rule.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */

export const SERVER_PACKAGES: readonly string[]
export const ACTOR_FILE: string
export const ACTOR_TYPES: readonly string[]

export interface NamedType {
  name: string
  file: string
  reason: string
}
export const CARRIER_TYPES: readonly NamedType[]

export interface ActorExemption {
  file: string
  name: string
  reason: string
}
export const ACTOR_EXEMPT: readonly ActorExemption[]

export type Reach = 'app' | 'kit' | 'none'
export type FunctionTier = 'public' | 'kit-internal' | 'private'

export interface JudgedFunction {
  file: string
  name: string
  line: number
  group: string
  tier: FunctionTier
  reach: Reach
  /** Its parameters reach a database view and a tenant. */
  touches: boolean
  /** Touches, reaches no actor, is no constructor and is not exempt. */
  fails: boolean
  /** Would fail, but its return type reaches `Actor`. */
  constructor: boolean
  /** A parameter is a `CARRIER_TYPES` type. */
  carrier: boolean
  /** No insert, update, delete or transaction call in its body. */
  readOnly: boolean
  /** Would fail, named in `ACTOR_EXEMPT`. */
  exempt?: true
}

export interface PluginUses {
  plugin: string
  uses: Record<string, readonly string[]>
}

export function measureActorRule(options?: {
  repoRoot?: string
  cache?: Map<string, unknown>
  uses?: readonly PluginUses[]
}): { functions: JudgedFunction[]; stale: ActorExemption[] }

export function summarise(functions: readonly JudgedFunction[]): {
  byPackage: Record<string, { functions: number; touch: number; fail: number }>
  byReach: Record<string, { pass: number; fail: number }>
}

export function formatActorMeasure(measure: {
  functions: readonly JudgedFunction[]
  stale: readonly ActorExemption[]
}): string[]

export function readUses(files: readonly string[]): PluginUses[]
