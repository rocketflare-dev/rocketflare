/** Hand-written types for `upgrade-plan.mjs` (the workspace has no `allowJs`). */
import type { FileEntry, PackageConflict } from './package-merge.mjs'
import type { comparePluginWithKit } from './plugin-compat.mjs'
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
  /** Parses the app's sources: deferred while a conflict marker it would read is left. */
  readsSources?: boolean
  /** What a person runs for it once deferred or after a failure (`pnpm db:generate --name …`). */
  finish?: string[]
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
  /** `not-applicable`: its condition is false here; `info`: listed under "New in this release". */
  state: 'todo' | 'done' | 'none' | 'not-applicable' | 'info'
  paths: string[]
  /** Its `<!-- applies: … -->` condition as written (`step-conditions.mjs`). */
  applies?: string
  /** Why its condition could not be read: the step is then an item. */
  warning?: string
  /** The file the upgrade took whole for it (`resolve: take-kit`). */
  takeKit?: string
  /**
   * `edit`: an anchored edit (`anchored-edits.mjs`) the upgrade made did it; `present`: its done
   * test (`doneTest`) matched the tree the upgrade leaves (a clean merge carried the change in);
   * `generated`: it only asked for the migration the upgrade generated (`settleGeneratedSteps`);
   * `data-step`: the upgrade appended its SQL to that migration (`database/data-steps.mjs`).
   */
  by?: 'edit' | 'present' | 'generated' | 'data-step'
  /**
   * With `by: 'present'`, what the upgrade did to the file that matched: `merged` (a clean merge
   * carried the change in), `replaced` / `added` (it wrote the release's file), `edited` (it made
   * a step's anchored edit), `kept` (it did not write the file: the app's held the change).
   */
  how?: PresentHow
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
  /** The target release's `/rf-upgrade` skill, from the app's root: read it first. */
  skill: string | null
  refusals: Refusal[]
  /** Scaffold files the upgrade touches that run code the app does not import (`runs-code.mjs`). */
  runsCode: (RunsCodeEntry & {
    change: 'replaced' | 'added' | 'removed' | 'leftAlone' | 'taken'
    scaffold: string
    diff: string | null
  })[]
  writes: PlannedWrite[]
  diffs: { path: string; text?: string; bytes?: Buffer }[]
  packages: {
    swapped: { id: string; changed: number; removed: number; merged?: number; conflicts?: number }[]
    added: { id: string; files: number }[]
    removed: { id: string; kept?: number }[]
    /** Package files the app changed, merged with the release's change. */
    merged: { id: string; path: string; base: string }[]
    /** Package files whose merge conflicted: written with markers, or kept as the app's. */
    conflicts: (PackageConflict & { id: string })[]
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
  /** The records of a 1.0–1.5 release this upgrade retires: the lock, its held files, its plugin rows. */
  retired: {
    lock: boolean
    held: { path: string; base: string; package: string | null; kit: boolean; taken: boolean }[]
    plugins: {
      id: string
      package: string
      version: string | null
      state: 'matches' | 'manifest-differs' | 'not-installed'
    }[]
  }
  /** What is left for a person or an agent, in order: the report JSON's contract (`planItems`). */
  items: UpgradeItem[]
  /** Each installed plugin package against the target: never written. */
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
    /** Files the app changed, the kit's change merged into them and written. */
    merged: { path: string; base: string; diff: string; lineCountOnly?: string }[]
    /** Files the app changed whose merge did not go in: the app's file kept, the kit's change beside the report. */
    suggestions: { path: string; base: string; diff: string; why: string; conflict?: string }[]
    /** Retired (every changed file is merged or a suggestion): always empty. */
    changedByApp: PathEntry[]
    ownSinceBirth: PathEntry[]
    deletedByApp: PathEntry[]
    skippedSurface: { path: string; surface: string }[]
    appFileThere: { path: string; kit: string }[]
    /** `example`: the surface id of an example the app kept as its own domain (`copyFrom`). */
    keptRemovedByKit: (PathEntry & { example?: string })[]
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
  manifestKeys: {
    updated: string[]
    kept: string[]
    moved?: string[]
    edited?: { key: string; app: unknown; base: unknown }[]
    /** When `surfaces` is updated: what changed in it, by id. */
    surfaces?: SurfaceChange[]
  }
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
    generated: { path: string; foreignKeysMoved?: string[]; dataSteps?: string[] }[]
    /** The older drizzle snapshots deleted with the generated migration, when there were any. */
    snapshotsRemoved?: number
    /** Their statements that are not plainly additive (`destructive-sql.mjs`). */
    destructive: { path: string; line: number; text: string; kind: string; why: string }[]
    /** Their additive statements a person should still read (`reviewStatements`). */
    review?: { path: string; line: number; text: string; kind: string; why: string }[]
    /** A question `drizzle-kit generate` stopped on, or a run stopped as stuck. */
    prompts: string[]
  }
  /** The diff `--apply` left, in parts (`review-size.mjs`); `null` when git could not say. */
  reviewSize?: import('./review-size.mjs').ReviewSize | null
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
  /** What the notes' steps came to (`portingSummary`). */
  porting?: PortingSummary
  /** The files a porting note's step said to take whole (`resolve: take-kit`). */
  takeKit?: TakenFile[]
  commands: PlannedCommand[]
}

/** A file taken whole for a porting note's step; the app's version `saved` under the report. */
export interface TakenFile {
  path: string
  version: string
  note: string
  section: 'packages' | 'scaffold'
  change: 'written' | 'deleted'
  saved: string | null
}

export interface PortingSummary {
  items: number
  done: number
  none: number
  notApplicable: number
  info: number
  newInRelease: { version: string; path: string; text: string }[]
  warnings: { version: string; path: string; step: number; warning: string }[]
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
  /** Reads a package file at an earlier release: the base of a file the retired lock held. */
  heldBase?: (version: string, rel: string) => { entry: FileEntry | null } | { error: string }
}): UpgradePlan
/** The `/rf-upgrade` skill's path in a release tree. */
export const TARGET_SKILL: string
/** Said of a file kept as the app's against a conflict. */
export const CONFLICT_KEPT_NOTE: string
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
/** What the upgrade made of a path: the kit's file written whole, the kit's, merged, or not taken. */
export type TakenState = 'written' | 'kit' | 'merged' | false
export function takenPaths(plan: {
  scaffold?: Partial<Record<'replaced' | 'added' | 'merged', { path: string }[]>>
  packages?: Partial<
    Record<'merged' | 'conflicts' | 'keptRemovedByKit' | 'deletedByApp' | 'appFileThere', { path: string }[]> &
      Record<'swapped' | 'added', { id: string }[]>
  >
  takeKit?: { path: string }[]
  writes?: { path: string; section?: string }[]
}): (rel: string) => TakenState
export function noteSteps(
  howToApply: string,
  taken: (rel: string) => boolean | TakenState,
  evaluate?: (condition: import('./step-conditions.mjs').StepCondition) => boolean,
  /**
   * Truthy when a file under `glob` matches `regex` in the tree the upgrade leaves: `{ how }`
   * says what the upgrade did to that file.
   */
  present?: (glob: string, regex: string) => boolean | { how: PresentHow }
): NoteStep[]
export type PresentHow = 'merged' | 'replaced' | 'added' | 'edited' | 'kept'
export function portingSummary(notes: UpgradePlan['notes']): PortingSummary
export function ownCodeFiles(root: string): string[]
export function ownPluginCodePath(rel: string, ownPackages: readonly string[]): string | null
export const NOT_OWN_CODE: readonly string[]
export const RELEASED_EDITS_DIR: string
/** Where a scaffold suggestion's diff and merge are written, under the report's folder. */
export const SUGGESTIONS_DIR: string
/** A note's steps with those an anchored edit settled marked done, those it could not make left. */
export function withAnchoredEdits(
  steps: NoteStep[],
  version: string,
  edits?: AnchoredEditResult[]
): NoteStep[]
/**
 * After `--apply` generated a migration: each step whose only action is `pnpm db:generate` marked
 * done (`by: 'generated'`), the last kept to do when nothing else asks for `pnpm db:migrate`.
 */
export function settleGeneratedSteps(plan: UpgradePlan): UpgradePlan
/** A step about a deployed system, or one that holds only for some apps: a person's, whatever it names. */
export function personStep(text: string): boolean
/** A porting note's text with each package name in the app's names, as the rename writes them. */
export function inAppNames(text: string, names: { slug: string } | null | undefined): string

/** One surface's change in `.rocketflare.json` `surfaces` (`manifestKeys.surfaces`). */
export type SurfaceChange =
  | { id: string; change: 'added' | 'removed' }
  | {
      id: string
      change: 'changed'
      fields: { field: string; from: unknown; to: unknown }[]
    }
