/** Types for `plugin-package.mjs`: a plugin that is a sealed package, added, upgraded, removed. */
import type { ModuleImport } from '../internal/surface.mjs'

export const PACKAGE_PLUGIN_MANIFEST: string
export const PLUGIN_PACKAGE_EXPORTS: readonly string[]
export const WORKSPACE_RANGE: string
export const UNDO: string
export const NOT_UNDONE: string
export const UNSIGNED: string
export const TRUST: string
export const PLUGIN_MANIFEST_FORMAT: number
export function packageNameProblem(name: unknown, id: string): string | null

export function packageDirOf(id: string): string
export function isPackageSource(has: (rel: string) => boolean): boolean
export function isPackageSurface(surface: unknown): boolean
export function packageState(surface: any): string | null
export function pluginWorkDir(root: string, id: string, key: string): string

export interface PackageSource {
  kind: 'git' | 'local'
  dir: string
  files: string[]
  modes: Record<string, string>
  commit: string | null
  ref: string | null
  work: string
}
export function fetchPackageRelease(input: {
  root: string
  gitDir: string
  ref: string
  subdir?: string
  id: string
}): PackageSource | { problems: string[] }
export function copyPackageRelease(input: {
  root: string
  from: string
  id: string
}): PackageSource | { problems: string[] }

/** A release read and checked; one that could not be read carries only `id` and `problems`. */
export interface PackageRelease {
  id: string
  dir?: string
  source?: PackageSource
  manifest?: any
  text?: string | null
  pluginJson?: any
  packageJson?: any
  notes?: { version: string; text: string }[]
  problems: string[]
  appOwned?: boolean
  files?: string[]
}
export function readPackageRelease(
  source: PackageSource,
  options: { id: string; version?: string | null }
): PackageRelease
export function unsupportedManifestProblems(pluginJson: unknown, files?: string[] | null): string[]
export function packageBarrelView(pluginJson: any, packageJson: any): any
export function packageBarrelKinds(view: any): string[]
export function scaffoldSources(packageFiles: readonly string[], pluginJson: any): Map<string, string>
export type Formatter = (files: Map<string, string>, label: string) => Map<string, string>
export function renderScaffold(
  entries: Map<string, Buffer>,
  options: { names: unknown; format: Formatter; label: string }
): Map<string, Buffer>
export function packageSurface(input: {
  id: string
  pluginJson: any
  packageName?: string | null
  appPaths: readonly string[]
  kinds: readonly string[]
  source: Record<string, unknown>
  today: string
  appOwned?: boolean
}): Record<string, unknown>

export interface Refusal {
  code: string
  reason: string
  details: string[]
  ways: string[]
}
export interface PackagePlan {
  format: 1
  /** `rewire`: `plugin add` of the app's own package, already installed (its barrels only). */
  command: 'add' | 'upgrade' | 'remove' | 'rewire'
  id: string
  status: 'plan' | 'refused'
  from: string | null
  to: string | null
  refusals: Refusal[]
  warnings: string[]
  notes: string[]
  writes: { path: string; kind: string; bytes: Buffer | null; section: string }[]
  diffs: { path: string; text?: string; bytes?: Buffer }[]
  runsCode: any[]
  package: any
  scaffold: Record<string, any[]>
  barrels: { path: string; lines: string[]; removed: string[] }[]
  /** The host files (`hostFiles`): `seeded` where absent, `kept` (already there) or `left` (remove). */
  hostFiles: { path: string; state: 'seeded' | 'kept' | 'left' }[]
  /** The Claude Code hooks the plan adds and removes in `.claude/settings.json`, or null. */
  claudeHooks: {
    added: { event: string; matcher?: string; command: string; timeout?: number }[]
    removed: { event: string; matcher?: string; command: string; timeout?: number }[]
    created: boolean
    deleted: boolean
  } | null
  dependencies: { path: string; dependency: string; add: boolean }[]
  records: { path: string; what: string }[]
  tables: string[]
  /** The roles the plugin offers (`roles`) that the app has not registered, and the lines that do. */
  roles: { offered: string[]; file: string; lines: string[] } | null
  declarations: string[]
  commands: { id: string; cmd: string; args: string[] }[]
  surface?: Record<string, unknown>
}
export interface ApiVerdict {
  refuse: string[]
  warn: string[]
  note: string[]
}
export function exitOf(plan: PackagePlan): number
export function planPackageAdd(input: {
  root: string
  release: PackageRelease
  names: unknown
  format: Formatter
  api?: ApiVerdict | null
  source: { repo: string | null; subdir: string; version: string | null; commit: string | null }
  today: string
  recordsFile?: string
  sidecar?: string | null
  installedIds?: readonly string[]
  /** The installed plugins the app wrote itself: one is never offered an upgrade. */
  ownIds?: readonly string[]
}): PackagePlan
export function installedPackage(
  root: string,
  id: string
): PackageRelease | { error: string }
export function planPackageUpgrade(input: {
  root: string
  id: string
  installed: any
  target: PackageRelease
  base?: PackageRelease | null
  names: unknown
  format: Formatter
  api?: ApiVerdict | null
  /** No longer read: an app's edits to the package are merged, never refused. */
  verify?: any
  kitManifest?: any
  today: string
  source: { repo: string | null; commit: string | null }
  recordsFile?: string
  rehearsal?: string | null
  /** Scratch space for the three-way merges (a temporary folder by default). */
  scratch?: string
  installedIds?: readonly string[]
}): PackagePlan
export function planPackageRemove(input: {
  root: string
  id: string
  surface: any
  /** The app's names, to render the scaffold as born (null in the kit repository). */
  names?: any
  format: Formatter
  force?: boolean
  kitManifest?: any
  recordsFile?: string
  sidecar?: string | null
  installedIds?: readonly string[]
}): PackagePlan
export function renderPackagePlan(
  plan: PackagePlan,
  options?: { label?: string; source?: string | null; copyOnly?: boolean }
): string[]
/** The one command that ends a run of `plugin add --no-checks`. */
export const FINISH_COMMAND: string
/** The union of the installed plugins' plan commands, in a plan's order. */
export function finishCommands(root: string, ids: readonly string[]): PackagePlan['commands']
/** Whether plugin `id` is copied in but absent from `pnpm-lock.yaml`. */
export function awaitsFinish(root: string, id: string): boolean
export function applyPackagePlan(input: {
  root: string
  plan: PackagePlan
  run: (cmd: string, args: string[]) => { status: number | null }
  log?: (line: string) => void
  warn?: (line: string) => void
  allowDirty?: boolean
  work?: string | null
  afterWrite?: (index: number, rel: string) => void
}): { exitCode: number; deferred: string[] }
export function writeDiffs(work: string, plan: PackagePlan): void
export function packageUses(
  dir: string,
  moduleImports?: ((text: string, file: string) => ModuleImport[]) | null
): Record<string, string[]>
export function exportPackage(
  dir: string,
  options: {
    uses: Record<string, string[]>
    hashes?: Record<string, string> | null
    hashesFrom?: string | null
    write?: boolean
    lister?: 'git' | 'walk'
    /** false: the kit's own manifest seals the package; no release.json is built or written. */
    release?: boolean
  }
): { pluginJson: Record<string, unknown>; release: any; changed: string[] }
/** Each record of the surface anchored at `anchor` whose `source.version` is not `version`, fixed. */
export function surfaceVersionEdits(input: {
  anchor: string
  version: unknown
  files: readonly string[]
}): { file: string; raw: any }[]
export interface PackageFinding {
  severity: 'fail' | 'warn'
  key: string
  file: string
  problem: string
  fix: string
}
/** The subpaths (`./engine`) of its own package that plugin `id`'s own files import. */
export function ownSubpathImports(root: string, id: string, packageName: unknown): Set<string>
/** The roles a plugin offers that the app has yet to register, with the lines that do, or null. */
export function rolesToRegister(
  root: string,
  pluginJson: { id: string; roles?: readonly unknown[] },
  packageJson: { name?: string }
): { offered: string[]; file: string; lines: string[] } | null
export function packageFindings(
  root: string,
  id: string,
  options?: { appOwned?: boolean }
): PackageFinding[]

export function treeFolders(id: string): string[]
export interface PackageHome {
  kind: 'scaffold' | 'engine' | 'none'
  path: string | null
  guessed: boolean
}
export function packageHomeOf(id: string, rel: string, targetFiles: string[]): PackageHome
export interface TreeToPackageReport {
  files: {
    path: string
    change: 'changed' | 'added' | 'deleted'
    home: PackageHome
    diff: string
  }[]
  tables: { same: string[]; added: string[]; dropped: string[] }
}
export function treeToPackageReport(input: {
  id: string
  appFiles: string[]
  appBytes: (rel: string) => Buffer
  pinned: { files: string[]; bytes: (rel: string) => Buffer }
  same: (rel: string, disk: Buffer, pinned: Buffer) => boolean
  targetFiles: string[]
  tables: { before?: string[]; after?: string[] }
}): TreeToPackageReport
export function renderTreeToPackage(
  report: TreeToPackageReport,
  options: { id: string; diffsAt: string }
): string[]

/** `pnpm plugin export <dir>`, `dir` named from the checkout's root when it is inside it. */
export function exportCommand(root: string, dir: string): string
/** The warning for imports a plugin's `uses` leaves out, naming `pnpm plugin export packages/plugin-<id>`. */
export function undeclaredUsesLine(id: string, undeclared: readonly string[]): string
/** The `uses` entries outside the kit's plugin entries; an app-owned package's `@rocketflare/shared` excused. */
export function outsideKitEntries(
  uses: Record<string, readonly string[]> | null | undefined,
  options?: { appOwned?: boolean }
): string[]
