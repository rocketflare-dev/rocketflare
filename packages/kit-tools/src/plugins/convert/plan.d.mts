/**
 * Hand-written types for `plugin-convert-plan.mjs` (no `allowJs`). Keep in step with its exports.
 */
import type { AssemblyHalf } from './assembly.mjs'
import type { DerivedDependencies, Placement } from './rules.mjs'

/** The plugin cannot be converted at all; nothing was written. */
export class ConvertRefusal extends Error {}

/** One import a person must settle, where it is and of which kind (`LEFT_KINDS`). */
export interface LeftItem {
  file: string
  to: string | null
  line: number
  kind: string
  specifier: string
  detail?: string | null
}

export interface ConvertPlan {
  id: string
  scope: string
  packageName: string
  packageDir: string
  anchor: string
  placed: (Placement & { from: string })[]
  outside: string[]
  exports: Record<string, string>
  imports: {
    rewritten: number
    unchanged: number
    thirdParty: number
    already: number
    hostRewritten: number
  }
  left: LeftItem[]
  /** The assembly convert wrote (`./assembly.mjs`): each half, the declared files, the mounts removed. */
  assembly: {
    halves: AssemblyHalf[]
    declared: { server?: string; ui?: string; cli?: string }
    removed: string[]
  }
  deps: DerivedDependencies
  manifest: Record<string, unknown>
  packageJson: Record<string, unknown>
  barrels: { file: string; before: string; after: string }[]
  surface: Record<string, unknown>
  recordFile: string
  /** The host package.json files that gain `"<package>": "workspace:*"`. */
  hostPackageEdits: string[]
  /** Every file written, by repo path; nothing is written until `applyConvert`. */
  writes: Map<string, string | Uint8Array>
  deletes: string[]
  /** Reasons the plan cannot be applied (checked before the first write). */
  problems: string[]
  /** The tree plugin's version and the package's (the next major, or `--version`). */
  version: { was: string | null; now: string | null }
}

export function planConvert(
  root: string,
  id: string,
  options?: { scope?: string; version?: string | null }
): ConvertPlan
/** The plugin ids `requires.plugins` names: `"<id> <range>"` strings or 0.x `{ id, minVersion }` objects. */
export function requiredPluginIds(requires: unknown): Set<string>
export function nextMajor(version: string | null | undefined): string | null
export function leftSummary(plan: Pick<ConvertPlan, 'left'>): {
  total: number
  byKind: Record<string, number>
}
export function applyConvert(root: string, plan: ConvertPlan): string[]
export function renderConvertPlan(plan: ConvertPlan, options?: { apply?: boolean }): string
