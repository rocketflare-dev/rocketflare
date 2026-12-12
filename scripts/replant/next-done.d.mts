/** Hand-written types for `next-done.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'
import type { Item } from './state.mjs'

export const USAGE: string
/** The files an import item's specifier resolves to from its importer (relative and `@/` only). */
export function importTargets(item: Item): string[]
export function lintsWholeTree(item: Item | null | undefined): boolean
export function lintPaths(
  wt: string,
  items: readonly (Item | null | undefined)[],
  changed: readonly string[]
): string[]
/** Why `--also <other>` may not close with `item`, or null. */
export function alsoProblem(
  item: Item,
  other: Item | null,
  facts?: { linked?: readonly string[]; changed?: readonly string[] }
): string | null
/** Whether a path is a copy of a kit test: a kit-test item's path, a test the kit had at the pin, or one an earlier release had (`formerKit`). */
export function kitTestCopies(
  items: readonly Item[],
  report?: { files?: readonly { path: string; class: string; formerKit?: unknown }[] } | null
): (path: string) => boolean
/** The folders of a decision's "files" wider than the item's own folders or a package's. */
export function wideFolders(item: Item, files?: readonly string[]): string[]
/** The files of a grouped import item that still import its specifier, at their homes now. */
export function groupSitesLeft(
  item: Item,
  homeOf: (file: string) => string | null,
  read: (file: string) => string | null
): string[]
/** Why closing `item` is refused, or null. */
export function closeProblem(
  item: Item,
  facts: {
    changed: readonly string[]
    nothing: boolean
    rung?: string
    /** The decision's declared "files": a change landing there counts as the item's own. */
    files?: readonly string[]
    /** The changed paths the change deletes. */
    deleted?: readonly string[]
    /** Whether a path is a copy of a kit test (`kitTestCopies`): all an obsolete close may delete. */
    kitTestCopy?: (path: string) => boolean
  }
): string | null
/** The test files a failing run's `FAIL` lines name, sorted. */
export function failingTestFiles(out: string): string[]
/** The units' public functions file and the command that writes it, worktree-relative. */
export const UNIT_DOORS: Readonly<{ file: string; bin: string }>
/** Write the units' public functions file again from the source, when the worktree has the command. */
export function regenerateUnitDoors(wt: string): { changed: boolean; problem: string | null }
/** Run the kit tests an item's change brings into the gate. */
export function runItemTests(
  wt: string,
  changed: readonly string[]
): {
  ran: { label: string; ok: boolean; out: string }[]
  failed: { label: string; ok: boolean; out: string }[]
  reasons: string[]
}
export function main(argv: readonly string[], io?: Io): Promise<number>
/** One close's commit message: the note as the subject, what it closed, the trailers. */
export function closeMessage(args: {
  version: string
  item: Item
  also?: readonly string[]
  dropped?: readonly string[]
  note: string
  rung?: string
  nothing?: boolean
  doors?: boolean
  failing?: { labels: readonly string[]; reason: string } | null
}): string
export interface Decision {
  id: string
  note: string
  rung?: string
  nothing: boolean
  testsFailing?: string
  also: string[]
  files: string[]
}
/** A batch file's decisions, checked for shape. */
export function readDecisions(text: string): { decisions: Decision[]; problem?: undefined } | { problem: string; decisions?: undefined }
/** Which decision each changed file belongs to; none or two is a problem. */
export function assignFiles(
  decisions: readonly Decision[],
  items: readonly Item[],
  changed: readonly string[]
): { byDecision: Map<string, string[]>; problems: string[] }
/** `done --batch <file>`: many closes, one check of each kind, one commit for those that change files. */
export function doneBatch(
  wt: string,
  file: string,
  io: Io,
  options?: { allowDefault?: boolean; scope?: readonly string[] }
): Promise<number>
/** A batch's one commit message, when two or more decisions changed files. */
export function batchMessage(args: {
  version: string
  records: readonly import('./closed.mjs').ClosedRecord[]
  doors?: boolean
  failingOf?: ReadonlyMap<string, { labels: readonly string[]; reason: string }>
}): string
/** Whether a changed file is one of `closing`'s: their paths, imports' targets, or `files`. */
export function claimedBy(
  items: readonly Item[],
  closing: readonly string[],
  files?: readonly string[]
): (path: string) => boolean
/** The changed files a close takes, and those it leaves (another open item's, or outside `scope`). */
export function scopeChanges(
  items: readonly Item[],
  closing: readonly string[],
  changed: readonly string[],
  options?: { files?: readonly string[]; scope?: readonly string[] }
): { mine: string[]; left: string[] }
/** The commit `--made-in` names, on the branch after the plant: its files, or why not. */
export function madeInChange(
  state: import('./state.mjs').ReplantState,
  wt: string,
  ref: string
): { sha: string; files: string[]; deleted: string[]; problem?: undefined } | { problem: string }
/** Print the test database a run of `changed`'s kit tests reaches; false when it is refused. */
export function testRunMayStart(
  wt: string,
  changed: readonly string[],
  options: { allowDefault?: boolean; io: Io }
): boolean
/**
 * The open import items whose importing file is among `deleted`: closed with the change, unless
 * `stillHeld` says a surviving file (the moved one) still imports the specifier.
 */
export function droppedImportItems(
  items: readonly Item[],
  deleted: readonly string[],
  exclude?: ReadonlySet<string>,
  stillHeld?: (ref: { file: string; specifier: string }) => boolean
): Item[]
/** Which decisions each failing test file is attributed to; one tests-failing covers a file's others. */
export function coverFailures<D extends { id: string; testsFailing?: string }>(
  decisions: readonly D[],
  failed: readonly { label: string; out: string }[],
  blameOf: (run: { label: string; out: string }, file: string | null) => readonly D[]
): { failingOf: Map<string, { labels: string[]; reason: string }>; refused: D[] }
/** The worktree files a test run could not load (a transform or module error), from its output. */
export function unloadableFiles(wt: string, out: string): string[]
/** The folders (domain, plugin package) of the units a `NavSourceError` in a run's output names. */
export function unitFoldersNamed(out: string): string[]
/** The distinct error lines of a run's output, at most `max`. */
export function errorLines(out: string, max?: number): string[]
/** A failed run for the refusal: its failing files (capped), its errors, its output's tail. */
export function failedRunText(run: { label: string; out: string }): string
/** Whether item path `p` covers `file` (a folder, with a trailing slash or not, covers what is under it). */
export function pathCovers(p: string, file: string): boolean
/** The open item, outside `closing`, whose paths hold `file`. */
export function itemHolding(
  items: readonly import('./state.mjs').Item[],
  file: string,
  closing?: ReadonlySet<string>
): import('./state.mjs').Item | null
/** A run's failures, one per vitest `FAIL` line: the file, whether it names a test, its output. */
export function failureBlocks(out: string): { file: string; test: boolean; text: string }[]
/** The reason a failing run is another open item's (every failure is its file not loading), or null. */
export function loadFailureReason(
  wt: string,
  items: readonly import('./state.mjs').Item[],
  run: { label: string; out: string },
  closing: ReadonlySet<string>
): string | null
