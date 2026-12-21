/** Hand-written types for `inventory.mjs` (the workspace has no `allowJs`). */
import type { Disagreement, FileClass, HomeKind, OwnKind } from './classify.mjs'
import type { Formatter } from './normalise.mjs'

export const USAGE: string

export interface InventoryArgs {
  copy?: string
  json: boolean
  pin?: string
  to?: string
  kit?: string
  out?: string
  pluginSources: string[]
  help?: boolean
}
export function parseArgs(argv: readonly string[]): InventoryArgs | { error: string }

export function findProvenance(
  tree: Map<string, { oid: string }>,
  read: (oids: string[]) => Map<string, Buffer>
): { path: string; manifest: any } | null

export interface Pin {
  ref: string
  commit: string
  version: string | null
  source: 'flag' | 'kit.commit' | 'kit.version'
  notes: string[]
}
export function resolvePin(
  kitDir: string,
  kitBlock: { version?: string | null; commit?: string | null } | null | undefined,
  override?: string
): Pin | { error: string }
export function replantGate(version: string | null): { allowed: boolean; reason: string | null }

/** A test-homes row, as `scripts/lib/test-homes.json` holds it. */
export interface TestHomeRow {
  from: string
  to: string
  home: string
  kind: string
  rule: string
  reason?: string
}
export type LayoutHome = (oldPath: string) => string | string[] | null
/**
 * The layout's prediction, with a pin path followed through git's renames up to the layout's base
 * (the commit before the packages appeared) first.
 */
export function kitLayoutHome(
  kitDir?: string,
  options?: { pin?: string | null; target?: string }
): Promise<{ layout: LayoutHome; tests: Map<string, TestHomeRow[]>; base: string | null }>
/** The parent of the first commit on `target` that adds the sealed packages; null before 1.0. */
export function layoutBase(kitDir: string, target?: string): string | null
/** The kit commit a copy at `ref` is pinned to (its provenance file, or `override`). */
export function pinOfRef(
  copy: string,
  kitDir: string,
  options?: { ref?: string; override?: string }
): string | null
export function createHomes(options: {
  kitDir: string
  pin: string
  target: string
  kitPin: Map<string, unknown>
  kitTarget: Map<string, unknown>
  layout?: LayoutHome
  isKitOnly?: (p: string) => boolean
  changes?: boolean
  /** The examples the replant adds (`examplesToAdd`); every `copyFrom` example of the target when null. */
  examples?: readonly string[] | null
}): {
  homeOf: (oldPath: string) => FileHome
  disagreements: ({ path: string } & Disagreement)[]
  moves: unknown
}

export interface Comparison {
  identical: boolean
  via: 'bytes' | 'translated' | 'formatted' | 'whitespace' | 'domain' | 'comments' | null
  binary?: boolean
  kitNormal?: string
  copyNormal?: string
  patch?: string
  edit?: { added: number; removed: number }
}
export function comparePairs(
  pairs: readonly {
    key: string
    rel: string
    kit: Buffer | undefined
    copy: Buffer | undefined
    kitOid?: string
    copyOid?: string
  }[],
  context: {
    translate: (rel: string, text: string) => string
    isBinary: (buf: Buffer) => boolean
    formatter: Formatter
    /** Domains made one before comparing (`compareDomains`): the rename's swap is no edit. */
    domains?: readonly string[]
  }
): Map<string, Comparison>

export interface FileHome {
  path: string | null
  kind: HomeKind['kind']
  package?: string
  module?: string | null
  tier?: 'public' | 'kit-internal' | 'private' | null
  source: 'git' | 'layout' | 'example'
  /** An example the replant adds: the package file `pnpm examples add` copies to `path`. */
  example?: { id: string; from: string }
  split?: string[]
  status: 'unchanged' | 'modified' | 'renamed' | 'deleted'
  score: number | null
  kitChange: { added: number; removed: number; binary: boolean } | null
}
export interface Evidence {
  kitPath?: string
  kitOid?: string | null
  copyOid?: string
  via?: Comparison['via']
  kitNormal?: string | null
  copyNormal?: string | null
  binary?: boolean
}
export interface InventoryFile {
  id: string
  path: string
  class: FileClass
  /** own: the file's kind; regenerated: `generated` or `machinery`. */
  kind?: OwnKind | 'generated' | 'machinery'
  /** identical and edited: what the file is. */
  area?: string
  /** carry: the seam that takes it. */
  seam?: string
  home?: FileHome
  /** own: the last earlier release that had this path, and whether the text is that release's. */
  formerKit?: { release: string; same: boolean }
  appFile?: string
  seams?: string[]
  reappliesWithoutJudgement?: boolean
  testHomes?: { home: string; kind: string; to: string; rule: string }[]
  disposition?: string
  guidance?: {
    releases: number
    appBlocks: number
    appChars: number
    editedBlocks: number
    editedChars: number
    kitBlocks: number
    agentGuidance: boolean
  }
  plugin?: { id: string; origin: string; status: string; reason?: string; upstreamPath?: string }
  surface?: { id: string; kind: string } | null
  leaveOut?: 'ignored' | 'surface'
  evidence: Evidence
  edit?: { added: number; removed: number }
  patch?: string
  /** In the written JSON, in place of `patch`: the diff's file under the report folder. */
  diff?: string
}
export interface Summary {
  tracked: number
  classes: Record<FileClass, number>
  identical: { all: number; share: number; via: Record<string, number>; tests: number; guidance: number }
  own: Record<string, number>
  /** Own files at a path an earlier kit release had: offered for dropping. */
  formerKit: { all: number; same: number }
  edited: {
    all: number
    code: number
    config: number
    scaffold: number
    sealed: number
    gone: number
    pluginPackage: number
    seamTagged: number
    kitSideSmall: number
    changedLines: number
    sealedByPackage: Record<string, number>
  }
  tests: { changed: number; packageHomed: number; appHomed: number; other: number; own: number }
  guidance: { edited: number; withAppText: number; appChars: number; editedChars: number }
  regenerated: Record<string, number>
  carry: Record<string, number>
  plugin: Record<string, number>
  deleted: Record<string, number>
  agentItems: {
    all: number
    edited: number
    quick: number
    tests: number
    guidance: number
    /** Edits to kit example plugins: items. */
    plugins: number
    /** Files edited or added in published plugins: items, re-made on each plugin's package. */
    pluginsPublished: number
  }
  mechanicalShare: number
}
export interface PluginSummary {
  id: string
  itemId: string
  origin: 'kit' | 'app' | 'external'
  source: { repo: string | null; commit: string | null; version: string | null } | null
  files: number
  identical: number
  edited: number
  manifest: number
  notUpstream: number
  notCompared: number
  own: number
  reason: string | null
}
export interface Inventory {
  schema: 1
  tool: 'replant inventory'
  copy: {
    path: string
    head: string
    branch: string | null
    /** Set when the checkout had another branch out and `main` was read through git instead. */
    read: string | null
    provenance: string
    app: { slug: string; display: string; domain: string }
    tracked: number
    uncommitted: { changed: string[]; untracked: string[]; unmerged: string[] }
    midUpgrade: {
      active: boolean
      /** `check`'s own lines for an upgrade in flight (`upgradeInFlight`). */
      lines: string[]
      rejects: string[]
      unmerged: string[]
      upgradeFolder: boolean
    }
  }
  kit: { dir: string; pin: Pin; target: { ref: string; commit: string } }
  /** The examples the plant adds to the copy, whose files' homes are the app's. */
  examplesAdded: string[]
  replant: { allowed: boolean; reason: string | null }
  plugins: PluginSummary[]
  surfacesRemoved: { id: string; kind: string; anchor: string }[]
  disagreements: ({ path: string } & Disagreement)[]
  summary: Summary
  files: InventoryFile[]
  elapsedMs: number
}
export interface InventoryOptions {
  copy: string
  kitDir?: string
  to?: string
  /** A commit of the copy read through git alone, instead of its checkout's HEAD and status. */
  ref?: string
  /** The copy's branch the replant starts from: read through git when another is checked out. */
  main?: string
  pin?: string
  layout?: LayoutHome
  testHomes?: Map<string, TestHomeRow[]>
  pluginSources?: string[]
  biome?: string
  biomeConfig?: unknown
}
export function takeInventory(options: InventoryOptions): Promise<Inventory>
export class InventoryError extends Error {}
export function testDisposition(rows: TestHomeRow | readonly TestHomeRow[] | null | undefined): string
export function summarise(files: readonly InventoryFile[], tracked: number): Summary
/** What to do about a published plugin whose files could not be compared with its release. */
export function notComparedAdvice(id: string, reason: string | null): string
export function renderReport(report: Inventory): string
export function reportJson(report: Inventory): Inventory
export function reportDir(options: {
  out?: string
  kitDir: string
  copy: string
  slug: string
}): { dir: string } | { error: string }
export function writeReport(report: Inventory, dir: string): void
export function main(
  argv: readonly string[],
  io?: { out?: (line: string) => void; err?: (line: string) => void }
): Promise<number>

/** A kit example plugin's 0.x host file in its 1.0 package, among the target's files, or null. */
export function pluginPackageHome(path: string, files: readonly string[]): string | null
/** True when every line a formatted diff changes is a comment line or blank, for the file's kind. */
export function commentOnlyPatch(rel: string, patch: string): boolean
/** Mark the own files at a path an earlier kit release had (`formerKit`), in place. */
export function markFormerKit(files: InventoryFile[], context: any): void
