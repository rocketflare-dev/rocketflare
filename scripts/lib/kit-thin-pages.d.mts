/**
 * Hand-written types for `kit-thin-pages.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-thin-pages.test.ts` typechecks against this.
 */

export type Reason = 'api' | 'query' | 'access' | 'state' | 'hook' | 'logic' | 'widget'

export const BASELINE_FILE: string
export const PAGES_ROOT: string
export const SOURCE_ROOT: string
export const ROUTE_TABLE: string
export const REASONS: readonly Reason[]
export const LIMITS: Readonly<{
  effects: number
  states: number
  logicLines: number
  importers: number
  helperLines: number
}>
export const BASELINE_HEADER: readonly string[]

export interface Found {
  reason: Reason
  /** The evidence, one entry per distinct finding. */
  why: string[]
}

export interface PageVerdict {
  file: string
  lines: number
  /** Empty: the file is thin. */
  reasons: Found[]
}

export interface Importer {
  file: string
  /** `default`, `*` or the imported name. */
  names: Set<string>
}

export type Resolve = (importer: string, specifier: string) => { file?: string } | null

export function pageReasons(input: {
  file: string
  text: string
  // biome-ignore lint/suspicious/noExplicitAny: an oxc-parser Program, untyped here.
  program?: any
  resolve: Resolve
  importers?: Importer[]
}): Found[]

export function analysePages(
  repoRoot: string,
  options?: { pagesRoot?: string; sourceRoot?: string }
): PageVerdict[]

export function baselineLines(pages: PageVerdict[]): string[]
export function formatBaseline(pages: PageVerdict[]): string
export function parseBaseline(text: string): string[]
export function compareBaseline(
  pages: PageVerdict[],
  recordedLines: string[]
): { added: string[]; fixed: string[] }
export function formatReport(pages: PageVerdict[], options?: { root?: string }): string

/** Pages left fat because thinning them needs a decision: file → the decision, in words. */
export const AWAITING_DECISION: Readonly<Record<string, string>>
