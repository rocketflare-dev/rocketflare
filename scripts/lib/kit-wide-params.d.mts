/**
 * Hand-written types for `kit-wide-params.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-wide-params.test.ts` typechecks against this.
 */

export type WideType = 'Database' | 'AppConfig'

export const WIDE_TYPES: readonly WideType[]
export interface Carrier {
  type: WideType
  file: string
  name: string
  reason: string
}

export const CARRIERS: readonly Carrier[]

export interface WideFunction {
  name: string
  line: number
  types: WideType[]
}

export interface PlacedWideFunction {
  file: string
  name: string
  line: number
  group: string
}

export type WideCounts = Record<WideType, Record<string, number>>

export function wideFunctions(file: string, text: string): WideFunction[]

export function measureWideParams(
  repoRoot: string,
  options?: { files?: { file: string; kind: string | null; group: string | null }[] }
): { counts: WideCounts; functions: Record<WideType, PlacedWideFunction[]> }

export function total(byPackage: Record<string, number>): number

export interface CarrierProblem {
  type: WideType
  file: string
  name: string
  line?: number
  group?: string
  problem: 'unjustified' | 'stale'
}

export function compareCarriers(
  functions: Record<WideType, { file: string; name: string; line?: number; group?: string }[]>,
  carriers?: readonly Pick<Carrier, 'type' | 'file' | 'name'>[]
): CarrierProblem[]

export function formatMeasure(
  counts: WideCounts,
  carriers?: readonly Pick<Carrier, 'type'>[]
): string[]
