/** Hand-written types for `carry-lib.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const postcss: any
export const TOML: { parse(text: string): any; stringify(value: any): string }
export const THEMES: readonly string[]
export function normWs(text: string | null | undefined): string
export function sameText(a: string | null, b: string | null): boolean
export function fixThemeNames(text: string, slug: string): string
/** The prefix of the app's theme names in its 0.x ThemeToggle.tsx, or null. */
export function themePrefixOf(text: string | null | undefined): string | null
/** What a seam could not carry: a state item once applied. */
export interface Dependency {
  file?: string
  section: string
  name: string
  pin: string | null
  app: string
  ten: string | null
  change: 'changed' | 'added'
}
export interface Leftover {
  key: string
  paths: string[]
  title: string
  detail?: string
  inventory?: string
  package?: string
  /** A dependency version the config carry kept (`carry-config`): the loop's `range-kept` rule. */
  dependency?: Dependency
  proposal?: { path: string; text: string; conflicts: number }
}
export function leftover(
  key: string,
  paths: string | readonly (string | null)[],
  title: string,
  detail?: string | null,
  extra?: Partial<Leftover>
): Leftover
export function unifiedDiff(a: string, b: string, labels?: { from?: string; to?: string }): string
export function threeWay(
  texts: { base: string | null; ours: string; theirs: string },
  labels?: Record<string, string>
): { text: string; conflicts: number }
export function parseKeyed(text: string, flavor?: 'toml' | 'dotenv'): any
export function renderKeyed(doc: any): string
export interface KeyedConflict {
  name: string
  base: string | null
  ours: string | null
  theirs: string | null
  kept: 'ours' | 'theirs'
}
export function mergeKeyed(
  texts: { base: string | null; ours: string; theirs: string },
  flavor?: 'toml' | 'dotenv',
  options?: { appValues?: (blockKey: string | null) => boolean }
): {
  text: string
  added: string[]
  changed: string[]
  removed: string[]
  kept: string[]
  fresh: string[]
  held: string[]
  conflicts: KeyedConflict[]
}
export function cssIndex(root: any): Map<string, any>
export function mergeCss(args: {
  base: string
  ours: string
  targets: Record<string, string>
  appendTo: string
  filter?: (key: string) => boolean
}): { texts: Record<string, string>; applied: string[]; leftovers: Leftover[] }
export function parseTs(file: string, text: string): any
export function constInit(program: any, name: string): any
export function unwrap(node: any): any
export function stringOf(node: any): string | null
export function propsOf(node: any): Map<string, any>
export function functionDecl(program: any, name: string): { decl: any; stmt: any } | null
export function jsString(value: string): string
export function splice(text: string, edits: readonly [number, number, string][]): string
export function masked(text: string, nodes: readonly any[]): string
