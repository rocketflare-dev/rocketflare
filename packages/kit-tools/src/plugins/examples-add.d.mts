/** Hand-written types for `examples-add.mjs` (the workspace has no `allowJs`). */
import type { CopiedFile } from './example-copies.mjs'
import type { ExampleEdit, ExampleSurface } from './internal/examples-lib.mjs'

export interface AddWrite {
  file: string
  before: string
  after: string
  results: { surface: string; edit: ExampleEdit; added: string[] }[]
}

export interface AddPlan {
  /** Every example added, each after the ones it requires. */
  ids: string[]
  /** The ones added only because another needs them. */
  pulled: string[]
  /** The requested ones already in the app. */
  already: string[]
  refused: string[]
  copies: CopiedFile[]
  /** The eval files left out: the app has no `apps/evals` (`feature-evals` removed). */
  skippedEvals: string[]
  writes: AddWrite[]
  run: string[]
  steps: string[]
}

/** The app's eval package, where an example's `evals` root lands. */
export const EVALS_DIR: string

export function addableSurfaces(manifest: unknown): ExampleSurface[]
export function planAdd(
  root: string,
  manifest: unknown,
  request: { ids?: readonly string[]; all?: boolean }
): AddPlan
export function addMigrationName(plan: Pick<AddPlan, 'ids'>): string
export function renderAddPlan(
  plan: AddPlan,
  options?: { applied?: boolean; verbose?: boolean }
): string
export function writeAdd(root: string, plan: AddPlan): string[]
