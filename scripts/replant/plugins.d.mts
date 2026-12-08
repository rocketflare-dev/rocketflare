/** Hand-written types for `plugins.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'
import type { Item, ReplantState } from './state.mjs'

export const USAGE: string
/** The item the plugins step opens while the carried packages are not installed. */
export const INSTALL_ITEM: "plugins:install"
export function parsePluginArgs(argv: readonly string[]):
  | { error: string }
  | {
      positional: string[]
      apply: boolean
      check: boolean
      json: boolean
      help: boolean
      sources: string[]
      own: string[]
    }
/** The command: its exit code. */
export function main(argv: readonly string[], io?: Io): Promise<number>
/** A `plugin-check` item for `id`'s typecheck errors, the files other open items hold attached to them. */
export function typecheckCheckItem(
  id: string,
  byFile: ReadonlyMap<string, string[]>,
  openItems: readonly Item[],
  options: { cause: string; key?: string }
): { item: Item | null; attached: Map<string, Map<string, string[]>> }
/** The app's plugin packages that depend on `id`'s package. */
export function dependentPlugins(wt: string, id: string): string[]
/** After a close that changed plugin packages: their importers typechecked again; the ids opened. */
export function rederiveDependents(
  state: ReplantState,
  wt: string,
  changed: readonly string[],
  options?: { typecheck?: (wt: string, id: string) => string }
): string[]
/** The files of `dir` a Biome run's output names, sorted and once each. */
export function biomeReportedFiles(out: string, dir: string): string[]
