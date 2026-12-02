/**
 * Hand-written types for `kit-host-pairs.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-host-pairs.test.ts` typechecks against this.
 */

export interface PairException {
  file: string
  name: string
  reason: string
}

export const PAIR_EXCEPTIONS: readonly PairException[]
export const PAIR_CEILINGS: Readonly<Record<string, number>>
export const HOST_OF_FILE: string

export interface PairFunction {
  name: string
  line: number
  exported: boolean
}

export interface PlacedPairFunction extends PairFunction {
  file: string
  group: string
}

type Placed = { file: string; kind: string | null; group: string | null }[]

export function pairFunctions(file: string, text: string): PairFunction[]

export function measureHostPairs(
  repoRoot: string,
  options?: { files?: Placed }
): { counts: Record<string, number>; functions: PlacedPairFunction[] }

export interface PairProblem {
  file?: string
  name?: string
  line?: number
  group?: string
  count?: number
  ceiling?: number
  problem: 'unjustified' | 'over-ceiling' | 'stale-ceiling' | 'stale'
}

export function comparePairs(
  measure: {
    counts: Record<string, number>
    functions: { file: string; name: string; group: string; line?: number }[]
  },
  lists?: {
    exceptions?: readonly Pick<PairException, 'file' | 'name'>[]
    ceilings?: Readonly<Record<string, number>>
  }
): PairProblem[]

export function formatPairs(
  counts: Record<string, number>,
  lists?: { exceptions?: readonly unknown[]; ceilings?: Readonly<Record<string, number>> }
): string

export function pairSites(file: string, text: string): { line: number; kind: 'call' | 'object' }[]

export function measurePairSites(
  repoRoot: string,
  options?: { files?: Placed }
): { file: string; group: string; line: number; kind: 'call' | 'object' }[]
