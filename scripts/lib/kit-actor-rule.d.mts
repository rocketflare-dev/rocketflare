/**
 * Hand-written types for `kit-actor-rule.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */

export const SERVER_PACKAGES: readonly string[]
export const PLUGIN_ENTRIES: readonly string[]
export const PLUGIN_ENTRY_GROUP: string
export const ACTOR_FILE: string
export const ACTOR_TYPES: readonly string[]
export const ACTOR_BASELINE_FILE: string
export const DEPRECATED_REASON: string
export const EXEMPTION_KINDS: readonly ExemptionKind[]

export interface NamedType {
  name: string
  file: string
  reason: string
}
export const CARRIER_TYPES: readonly NamedType[]

export type ExemptionKind = 'deprecated' | 'read-only' | 'by-design'

export interface ActorExemption {
  file: string
  name: string
  /** What the checker confirms: a `@deprecated` tag, a body that writes nothing, or nothing more. */
  kind: ExemptionKind | string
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
  /** Touches tenant data and is public: the rule applies to it. */
  judged: boolean
  /** Touches, reaches no actor, is no constructor and is not exempt. */
  fails: boolean
  /** Would fail, but its return type reaches `Actor`. */
  constructor: boolean
  /** A parameter is a `CARRIER_TYPES` type. */
  carrier: boolean
  /** Its declaration carries a `@deprecated` JSDoc tag. */
  deprecated: boolean
  /** No insert, update, delete, transaction or execute call in its body. */
  readOnly: boolean
  /** Would fail, named in `ACTOR_EXEMPT` by a confirmed exemption. */
  exempt?: true
}

export interface ActorMeasure {
  functions: JudgedFunction[]
  /** Confirmed exemptions that exempt nothing. */
  stale: ActorExemption[]
  /** Exemptions the checker could not confirm (no reason, no tag, a body that writes). */
  problems: string[]
}

export interface PluginUses {
  plugin: string
  uses: Record<string, readonly string[]>
}

export function judgeFunctions(options: {
  ts: unknown
  // biome-ignore lint/suspicious/noExplicitAny: a TypeScript checker from `typescript6`
  checker: any
  // biome-ignore lint/suspicious/noExplicitAny: TypeScript source files
  sourceFiles: readonly { sf: any; file: string; group: string }[]
  actorSymbols: ReadonlySet<unknown>
  // biome-ignore lint/suspicious/noExplicitAny: a TypeScript declaration node
  isCarrierDeclaration?: (name: string, declaration: any) => boolean
  tierOf?: (origin: string) => FunctionTier
  reachOf?: (origin: string, group: string) => Reach
  exemptions?: readonly ActorExemption[]
}): ActorMeasure

export function measureActorRule(options?: {
  repoRoot?: string
  cache?: Map<string, unknown>
  uses?: readonly PluginUses[]
  exemptions?: readonly ActorExemption[]
  pluginEntries?: readonly string[]
}): ActorMeasure

export interface ActorCheck {
  /** Every judged failing function, `file#name`. */
  failing: string[]
  /** Judged failing and not on the baseline. */
  failures: string[]
  /** On the baseline and no longer failing. */
  fixed: string[]
  stale: ActorExemption[]
  problems: string[]
}

export function readActorBaseline(repoRoot?: string): string[]
export function formatActorBaseline(lines: readonly string[]): string
/** The shell barrel whose own functions the rule must judge. */
export const PLUGIN_BARREL_FILE: string
/** A problem when none of the shell barrel's own functions was judged, else null. */
export function pluginBarrelProblem(measure: {
  functions: readonly { file: string; judged: boolean }[]
}): string | null
export function checkActorRule(
  measure: Pick<ActorMeasure, 'stale' | 'problems'> & {
    functions: readonly Pick<JudgedFunction, 'file' | 'name' | 'judged' | 'fails'>[]
  },
  baseline: readonly string[]
): ActorCheck
export function updatedActorBaseline(check: ActorCheck, baseline: readonly string[]): string[]

export function summarise(functions: readonly JudgedFunction[]): {
  byPackage: Record<string, { functions: number; touch: number; fail: number }>
  byReach: Record<string, { pass: number; fail: number }>
}

export function formatActorMeasure(measure: {
  functions: readonly JudgedFunction[]
  stale: readonly ActorExemption[]
  problems?: readonly string[]
}): string[]

export function readUses(files: readonly string[]): PluginUses[]
/** A baseline line as `<package>/<subpath>#<name>` for a package file, else as is. */
export function actorLineKey(line: string): string
