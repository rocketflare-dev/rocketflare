/** Hand-written types for `divergent-recipe.mjs` (no `allowJs`). */
export interface RecipeContext {
  root: string
  state: { schemaChanged: boolean; installNeeded: boolean; typesNeeded: boolean }
  run(cmd: string, args: string[], options?: { allowFail?: boolean; input?: string }): unknown
  read(rel: string): string
  write(rel: string, text: string): void
  edit(rel: string, ...subs: [string | RegExp, string | ((...m: string[]) => string)][]): void
  exists(rel: string): boolean
  remove(rel: string): void
  slot(rel: string, name: string, text: string): void
  generate(name: string): void
  commit(message: string): void
  finish(): Promise<void>
}
export interface Divergence {
  id: string
  reason: string
  source: string
  required?: boolean
  needs?: string[]
  expect?: string[]
  /** Kit checks the choice must not trigger (a wiring it must not lose). */
  absent?: string[]
  blocked?: string
  apply(copyRoot: string, ctx: RecipeContext): void | Promise<void>
}
export const SLUG: string
export const SNAKE: string
export const DOMAIN: string
export const EXTRA_FILES: number
export const DIVERGENCES: readonly Divergence[]
/** A check over the finished copy, before its gate: no problem is a pass. */
export interface RecipeCheck {
  id: string
  reason: string
  run(copyRoot: string, options: { workDir: string }): { problems: string[]; lines: string[] }
}
export const CHECKS: readonly RecipeCheck[]
export function recipeContext(
  root: string,
  options?: { env?: NodeJS.ProcessEnv; log?: string }
): RecipeContext
export function selectDivergences(
  only?: string[],
  recipe?: readonly Divergence[]
): { ids: string[] } | { error: string }
export function expectedWarnings(output: string): Set<string>
export function missingWarnings(expected?: string[], seen?: Set<string>): string[]
export function unexpectedWarnings(absent?: string[], seen?: Set<string>): string[]
