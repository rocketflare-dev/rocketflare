/** Hand-written types for `guidance-lib.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Block } from '../../packages/kit-tools/src/upgrade/guidance-split.mjs'

export const SIZE_LIMIT: number
export function isSealedPath(p: string): boolean
export function isAutoLoaded(p: string): boolean
export function parkedPath(p: string): string
export interface GuidanceHome {
  target: string
  kind: 'claude-md' | 'rule' | 'doc' | 'skill-edit' | 'skill-diff' | 'parked' | 'own'
  reason?: string
}
export function guidanceHome(old: string, lookups: { has(p: string): boolean }): GuidanceHome
export function ownGuidanceHome(p: string, lookups: { has(p: string): boolean }): GuidanceHome
export interface Resemblance {
  block: Block
  kit: { text: string; releases: string[] } | null
  score: number
}
export function resemblances(
  edited: readonly Block[],
  releases: readonly { release: string; text: string }[]
): Resemblance[]
export function releaseSpan(list: readonly string[]): string
export function pathTokens(text: string, roots: readonly string[]): { token: string; index: number }[]
export type PathLookup = (token: string) => { to: string } | { stale: true } | null
export function rewritePaths(
  text: string,
  roots: readonly string[],
  lookup: PathLookup
): { text: string; rewritten: { from: string; to: string }[]; stale: string[] }
export interface PathMap {
  file(old: string): { path: string | null; split?: string[] }
  dir(old: string): string | null
  isPinFile(p: string): boolean
  isPinDir(p: string): boolean
}
export const SEALED_INTERNAL: RegExp
export function pathLookup(map: PathMap, has: (p: string) => boolean): PathLookup
export function ruleGlob(glob: string): RegExp
export function rulePaths(text: string): string[] | null
export interface DeadGlob {
  glob: string
  before: number
  sample: string[]
  wentTo: { where: string; files: number }[]
}
export function deadGlobs(
  globs: readonly string[] | null,
  context: { now: readonly string[]; before: readonly string[]; home(p: string): string | null }
): DeadGlob[]
export function baseFor(
  home: GuidanceHome,
  context: { kitBeside: boolean; frontmatter: string }
): string
export function foldDomains(text: string, domains: readonly string[]): string
export function compareDomains(appDomain: string | null | undefined): string[]
/**
 * Blocks of `text` with each table row placed in its table: `table` (its first line), `separator`
 * on a header row, `header` (the table's header and separator rows) on any other.
 */
export function withTableSeparators<B extends Block>(
  blocks: readonly B[],
  text: string
): (B & { table?: number; separator?: string; header?: { text: string; separator: string } })[]
export function renderAppFile(
  base: string,
  blocks: { own: readonly Block[]; resembled: readonly Resemblance[] },
  context: { source: string; pin: string; release: string }
): string
export interface SizeReport {
  chars: number
  /** The file's own folder ('' at the root). */
  own: string
  sections: { heading: string; chars: number; folder: string | null }[]
}
export function sizeReport(
  file: string,
  text: string,
  context: { roots: readonly string[]; folderOk(dir: string): boolean; top?: number }
): SizeReport
export function sizeProposal(file: string, report: SizeReport): string[]
/** A guidance text with ports and the app's domains made equal, for comparing only. */
export function normaliseForCompare(text: string, options?: { domains?: readonly string[] }): string
/** The kit's guidance split over normalised texts, answered with the copy's own blocks. */
export function separateNormalised(
  local: string,
  kitTexts: readonly (string | null | undefined)[],
  options?: { domains?: readonly string[] }
): { app: Block[]; edited: Block[]; kit: number }

/** `text` moved from the file `from` to `to`, its relative markdown links rebased to `to`'s folder. */
export function rebaseLinks(text: string, from: string, to: string): string
