/** Hand-written types for `rewrite.mjs` (the workspace has no `allowJs`). */
import type { LayoutHome } from './inventory.mjs'
import type { Maps } from './maps.mjs'
import type { RewriteItem } from './rewrite-lib.mjs'

export const USAGE: string
export class RewriteError extends Error {}

export interface RewriteArgs {
  worktree?: string
  apply: boolean
  json: boolean
  from?: string
  pin?: string
  to?: string
  kit?: string
  also: string[]
  help?: boolean
}
export function parseArgs(argv: readonly string[]): RewriteArgs | { error: string }
/** Throws unless `worktree` is a linked worktree of a repository, and not the kit's checkout. */
export function checkWorktree(worktree: string, kitDir: string): void
export function pluginPackageOf(file: string | null | undefined): string | null
export function suggestHome(
  kitPath: string,
  slug: string,
  domain?: string | null,
  importer?: string | null
): string
export function specifiersOf(text: string): string[]

export interface RewriteFile {
  path: string
  from: string
  carried: boolean
  status: 'carry' | 'rewrite' | 'unchanged' | 'edited' | 'collision' | 'refused' | 'removed'
  reason?: string
  moved?: boolean
  items?: number
  counts?: { specifiers: number; statements: number; renamed: number; reversed: number }
}
export interface RewriteSummary {
  files: number
  byStatus: Record<string, number>
  moved: number
  specifiers: number
  statements: number
  renamed: number
  reversed: number
  items: number
  byKind: Record<string, number>
}
export interface RewritePlan {
  copy: {
    worktree: string
    from: string
    commit: string
    app: { slug: string; display: string | null }
  }
  pin: { version: string | null; commit: string }
  target: string
  maps: { cached: string | null; built: string | null }
  formatter: string
  skipped: { plugin: number; migrations: number }
  files: RewriteFile[]
  items: RewriteItem[]
  summary: RewriteSummary
  /** Old paths of moved own files, the copy's bytes the own-files carry left there. */
  removed: string[]
  written: string[]
  /** A run after the first with `--also`: the files it named, the only ones it reads and writes. */
  also?: string[]
  /** With `plugins`: each rewritten file's text, by path (nothing is written). */
  texts?: Map<string, string>
}
export function planRewrite(options: {
  worktree: string
  kitDir?: string
  from?: string
  pin?: string
  to?: string
  also?: string[]
  apply?: boolean
  /** The maps' cache under the kit's `.upgrade/`; off in tests. */
  cache?: boolean
  format?: boolean
  layout?: LayoutHome
  maps?: Maps
  /** Measuring only: these copy paths as the own files, in place of the computed list. */
  own?: string[]
  /** The plugin step's: these app-owned plugins' files alone, rewritten in place, never written. */
  plugins?: string[]
}): Promise<RewritePlan>
export function summarise(files: RewriteFile[], items: RewriteItem[]): RewriteSummary
export function planJson(plan: RewritePlan): RewritePlan
export function renderPlan(plan: RewritePlan, options?: { applied?: boolean }): string
export function main(
  argv: readonly string[],
  io?: { out?: (s: string) => void; err?: (s: string) => void }
): Promise<number>
