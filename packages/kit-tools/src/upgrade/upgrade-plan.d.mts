/** Hand-written types for `upgrade-plan.mjs` (the workspace has no `allowJs`). */
import type { HeldConflict, HeldBaseReader } from './package-merge.mjs'
import type { comparePluginWithKit } from './plugin-compat.mjs'
import type { HeldRecord } from './release-manifest.mjs'
import type { RunsCodeEntry } from './runs-code.mjs'

/** Bytes to write (`file`, `exec`, `symlink`: the link's text) or a path to delete. */
export interface PlannedWrite {
  path: string
  kind: 'file' | 'exec' | 'symlink' | 'delete'
  bytes: Buffer | null
  section: string
}

export interface PlannedCommand {
  id: string
  cmd: string
  args: string[]
  why: string
  regenerates?: string[]
  /** Run in-process, not spawned (`format`). */
  internal?: boolean
  /** The files an in-process step works on. */
  files?: string[]
  /** Run with no terminal, its output read (`db-generate`). */
  capture?: boolean
}

export interface Refusal {
  code: string
  reason: string
  details: string[]
  ways: string[]
}

/** One step of a porting note's "How to apply", and what this upgrade makes of it. */
export interface NoteStep {
  text: string
  state: 'todo' | 'done' | 'none'
  paths: string[]
  /** `edit`: an anchored edit (`anchored-edits.mjs`) the upgrade made did it. */
  by?: 'edit'
  /** A step an anchored edit could not make: each file whose lines differ, and why. */
  left?: string[]
}

/** An anchored edit this upgrade crossed: per file, made, already there, taken whole, or not. */
export interface AnchoredEditResult {
  id: string
  version: string
  what: string
  settled: boolean
  files: { path: string; state: 'applied' | 'present' | 'taken' | 'differs'; why?: string }[]
}

export interface PathEntry {
  path: string
  diff?: string
  why?: string
}

/** The plan, and (less `writes`' bytes and `diffs`' text) the JSON report's shape, format 1. */
export interface UpgradePlan {
  format: number
  status: 'plan' | 'refused' | 'writing' | 'applied' | 'failed'
  from: string
  to: string
  commit: string
  /** The commit the app was on (the base release's). */
  fromCommit: string | null
  /** Where the releases were read: `kit.repo`, or a `--repo` for this run only (`override`). */
  source: { repo: string; override: boolean } | null
  refusals: Refusal[]
  /** Scaffold files the upgrade touches that run code the app does not import (`runs-code.mjs`). */
  runsCode: (RunsCodeEntry & {
    change: 'replaced' | 'added' | 'removed' | 'leftAlone'
    scaffold: string
    diff: string | null
  })[]
  writes: PlannedWrite[]
  diffs: { path: string; text?: string; bytes?: Buffer }[]
  packages: {
    swapped: { id: string; changed: number; removed: number; merged?: number; held?: number }[]
    added: { id: string; files: number }[]
    removed: { id: string; kept?: number }[]
    /** Package files the app changed, merged with the release's change. */
    merged: { id: string; path: string; base: string }[]
    /** Package files kept as the app's against a conflict: recorded in the lock's `held`. */
    held: (HeldConflict & { id: string })[]
    deletedByApp: { id: string; path: string; diff: string }[]
    keptRemovedByKit: { id: string; path: string; diff: string }[]
    appFileThere: { id: string; path: string; kit: string }[]
    /**
     * Package files merged cleanly but checked for a name placed twice by the top-level line count
     * alone (the parser could not load, or a side does not parse), and why.
     */
    lineCountOnly: { id: string; path: string; why: string }[]
    warnings: { id: string; warning: string; details: string[] }[]
  }
  /** The lock's `held` as the upgrade leaves it. */
  held: Record<string, HeldRecord>
  /** What is left for a person or an agent, in order: the report JSON's contract (`planItems`). */
  items: UpgradeItem[]
  /** Each installed plugin package against the target: never written, its lock row carried as is. */
  plugins: {
    id: string
    package: string
    version: string | null
    status: 'compatible' | 'incompatible' | 'cannot-compare'
    members: { member: string; change: 'removed' | 'breaking' | 'changed' }[]
    reason: string | null
    /** For one that does not fit: what to do. */
    ways?: string[]
  }[]
  scaffold: {
    replaced: PathEntry[]
    added: PathEntry[]
    removed: PathEntry[]
    changedByApp: PathEntry[]
    ownSinceBirth: PathEntry[]
    deletedByApp: PathEntry[]
    skippedSurface: { path: string; surface: string }[]
    appFileThere: { path: string; kit: string }[]
    keptRemovedByKit: PathEntry[]
    /** Porting-note steps made in a file the upgrade leaves to the app (`anchored-edits.mjs`). */
    patched: { path: string; version: string; edit: string; what: string }[]
  }
  /**
   * A moved test's exemptions (`moved-tests.mjs`): carried into `apps/web/src/kit-checks.ts` under
   * the kit check's key, or left for a person. Listed first among the items.
   */
  anchoredEdits: AnchoredEditResult[]
  kitChecks: {
    moved: { from: string; to: string; key: string; entries: string[] }[]
    byHand: { from: string; key: string; why: string }[]
  }
  manifestKeys: { updated: string[]; kept: string[] }
  regenerated: { path: string; by: string }[]
  dependencies: {
    packages: { package: string; name: string; from: string | null; to: string | null }[]
    packageJson: { file: string; add?: string; spec?: string; remove?: string }[]
  }
  database: {
    supplements: { path: string }[]
    warnings: string[]
    migrations: { version: string; migration: string }[]
    /** The migrations `drizzle-kit generate` wrote (filled by `--apply`). */
    generated: { path: string }[]
    /** Their statements that are not plainly additive (`destructive-sql.mjs`). */
    destructive: { path: string; line: number; text: string; kind: string; why: string }[]
    /** Their additive statements a person should still read (`reviewStatements`). */
    review?: { path: string; line: number; text: string; kind: string; why: string }[]
    /** A question `drizzle-kit generate` stopped on, or a run stopped as stuck. */
    prompts: string[]
  }
  exportChanges: { package: string; added: string[]; removed: string[]; changed: string[] }[]
  notes: {
    version: string
    path: string
    breaking: boolean
    manual: boolean
    migrations: string[]
    howToApply: string
    steps: NoteStep[]
    conflicts: string
  }[]
  commands: PlannedCommand[]
}

/** One thing left after an upgrade: its kind, its files, and the diff or conflict to read. */
export interface UpgradeItem {
  kind: string
  files: string[]
  diff?: string
  conflict?: string | null
  [key: string]: unknown
}

export function planItems(plan: UpgradePlan): UpgradeItem[]
/** The kit packages a release was merged into where the app had edited them: each one's tests to run. */
export function packagesToTest(plan: UpgradePlan): string[]

export interface ReleaseSide {
  dir: string
  files: string[]
  modes?: Record<string, string>
  version: string
  commit: string
}

export type Formatter = (files: Map<string, string>, label: string) => Map<string, string>

export const PLAN_FORMAT: number
export function readEntry(
  dir: string,
  rel: string
): { kind: 'file' | 'exec' | 'symlink' | 'directory'; bytes: Buffer } | null
export function biomeFormatter(root: string, stageDir: string, options?: { bin?: string }): Formatter
export const identityFormatter: Formatter
export function appState(root: string): Record<string, unknown>
export function planUpgrade(input: {
  root: string
  base: ReleaseSide
  target: ReleaseSide
  source?: { repo: string; override: boolean }
  workDir: string
  format?: Formatter
  today?: string
  comparePlugin?: typeof comparePluginWithKit
  heldBase?: HeldBaseReader
}): UpgradePlan
export function writeProblem(
  root: string,
  rel: string,
  options?: { deleting?: Set<string> | null }
): string | null
export function onDiskPath(root: string, rel: string): string | null
export function ignoredWrites(root: string, rels: string[]): string[]
export function caseOnlyRenames(before: string[], after: string[]): [string, string][]
/** Keys no 1.x tool reads, removed from the app's manifest by an upgrade. */
export const RETIRED_KEYS: readonly string[]
export function upgradeCommands(plan: {
  to: string
  writes?: PlannedWrite[]
}): PlannedCommand[]
export const MIGRATIONS_DIR: string
export function notWritable(root: string, rel: string): string | null
export function notesInRange(
  base: { version: string },
  target: { version: string; dir: string; files: string[] }
): { version: string; path: string; text: string; parsed: { data: Record<string, unknown>; body: string } }[]
export function stepPaths(text: string): string[]
export function noteSteps(howToApply: string, taken: (rel: string) => boolean): NoteStep[]
/** A note's steps with those an anchored edit settled marked done, those it could not make left. */
export function withAnchoredEdits(
  steps: NoteStep[],
  version: string,
  edits?: AnchoredEditResult[]
): NoteStep[]
/** A step about a deployed system, or one that holds only for some apps: a person's, whatever it names. */
export function personStep(text: string): boolean
/** A porting note's text with each package name in the app's names, as the rename writes them. */
export function inAppNames(text: string, names: { slug: string } | null | undefined): string
