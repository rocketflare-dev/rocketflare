/** Hand-written types for `maps.mjs` (the workspace has no `allowJs`). */
import type { LayoutHome } from './inventory.mjs'

export const MAPS_FORMAT: 1
export const CODE_FILE: RegExp
/** A retired 0.x module and what replaces it in 1.0. */
export const GONE_MODULES: Readonly<Record<string, string>>

/** Where a 0.x file went: its 1.0 homes, and the specifier an app writes for it. */
export interface PathRecord {
  homes: string[]
  kind: 'sealed' | 'scaffold' | 'gone' | 'kit-only' | string
  source: 'git' | 'layout' | 'example' | null
  /** A kit example's file: the package file `pnpm examples add` copies to its home. */
  example?: { id: string; from: string }
  split?: string[]
  tier: 'public' | 'kit-internal' | 'private' | 'scaffold' | null
  spec: string | null
  /** A deprecated `export *` stub at the old path, followed to its target. */
  stub?: string
  file: string | null
  replacement?: string
  /** The one specifier that stands for the whole module (an `export *` stub, a testkit alias). */
  whole?: { spec: string }
  /** A module 1.0 cut in two or more: every entry that holds a part. */
  parts?: string[]
}
/** What one name a 0.x module exported is in 1.0. */
export interface SymbolRecord {
  to: 'entry' | 'internal' | 'private' | 'renamed' | 'gone' | 'ambiguous' | 'external'
  /** The specifier that reaches it (an entry, or the kit-internal one for `internal`). */
  spec?: string
  /** Its name in 1.0 (differs from `from` when renamed). */
  name: string
  from?: string
  tier?: string
  file?: string
  /** How the entry was found: its own home, a re-export of its declaration, or by name. */
  via?: 'home' | 'declaration' | 'name'
  /** Other entries that also export it, when the choice was made among several. */
  others?: string[]
  deprecated?: { use: string }
  unexported?: boolean
  replacement?: string | null
  candidates?: string[]
  /**
   * An `entry` only the test kit exports: a test may import it there; production code may not
   * (`internal` is the kit-internal entry that also exports it, when there is one).
   */
  testKitOnly?: { file: string; internal: string | null }
}
export interface Maps {
  format: 1
  pin: string
  target: string
  paths: Record<string, PathRecord>
  /** Old file → name → its record. */
  symbols: Record<string, Record<string, SymbolRecord>>
  /** Every name a 1.0 public entry exports → its entries, the one to import first. */
  exportedBy?: Record<string, string[]>
  /** Tokens 1.0's packages write as `rocketflare.<token>`. */
  namespace: string[]
  problems: { file: string; error: string }[]
  built: string
  cached?: string | null
}

export function extractTree(
  repo: string,
  ref: string,
  paths: string[]
): { dir: string; cleanup: () => void }
export function webAliases(readText: (p: string) => string | null): [string, string][]
export function throughAliases(aliases: [string, string][], specifier: string): string | null
export function workspacePackages(
  files: Iterable<string>,
  readText: (p: string) => string | null
): Map<string, { dir: string; exports: unknown }>
export function throughPackage(
  packages: Map<string, { dir: string; exports: unknown }>,
  specifier: string
): string | null
export function createTreeResolver(options: {
  aliases: [string, string][]
  packages: Map<string, { dir: string; exports: unknown }>
}): (fromFile: string, specifier: string, has: (p: string) => boolean) => any
export function probeFile(has: (p: string) => boolean, modulePath: string): string | null
export function createTargetSpecs(options: {
  packages: Map<string, { dir: string; exports: unknown }>
  aliases: [string, string][]
}): Map<string, { spec: string; tier: string; package: string; all: string[] }>
export function stubSource(file: string, text: string): string | null
export interface EntryChoice {
  spec: string
  package?: string
  file?: string
}
export function isTestKitEntry(e: { spec: string; package?: string }): boolean
export function chooseEntry(
  list: readonly EntryChoice[],
  options?: { direct?: string | null; declFile?: string; appFacing?: ReadonlySet<string> }
): { chosen: EntryChoice; others: string[] }
export function mapsCachePath(kitDir: string, pin: string, target: string): string
export function loadMaps(options: {
  kitDir?: string
  pin: string
  target?: string
  layout?: LayoutHome
  cache?: boolean
}): Promise<Maps>
export function buildMaps(options: {
  kitDir?: string
  pin: string
  target: string
  layout?: LayoutHome
}): Maps
export function placeOwn(
  p: string,
  options: {
    slug: string
    pinDirs: Set<string>
    targetDirs: Set<string>
    domain?: string | null
    /** Files directly in each folder at the pin and in 1.0: a folder keeping < EMPTIED_SHARE is emptied. */
    pinCounts?: Map<string, number> | null
    targetCounts?: Map<string, number> | null
  }
): string
/** The share of a folder's kit files below which 1.0 has emptied it. */
export const EMPTIED_SHARE: number
/** The number of files directly in each folder. */
export function directCounts(files: Iterable<string>): Map<string, number>
export function inDomain(p: string, domain: string): string
export function domainOf(p: string | undefined, domains: Set<string>): string | null
export function copyDomains(
  files: Iterable<string>,
  options: { pinDirs: Set<string>; slug: string }
): Set<string>
export function homeDomains(
  importers: Map<string, Set<string>>,
  domainOfFile: (file: string) => string | null
): Map<string, string>
export function foldersOf(files: Iterable<string>): Set<string>
