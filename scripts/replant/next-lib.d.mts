/** Hand-written types for `next-lib.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Item, ReplantState } from './state.mjs'

export const GROUPS: readonly [
  'phase',
  'carry',
  'import',
  'scaffold',
  'sealed',
  'test',
  'guidance',
  'main',
  'other',
  'database',
]
export type Group = (typeof GROUPS)[number]
export const RUNGS: readonly ['obsolete', 'seam', 'move', 'edit']
export const PHASE_STEPS: readonly ['carry', 'guidance', 'tests', 'rewrite']
export const CARRY_SEAMS: readonly string[]
export const DATABASE_ITEM: 'carry:migrations:generate'
/** The one item for the copy's own files at a former kit path. */
export const FORMER_KIT_ITEM: 'former-kit'
export const LOOP_TRAILER: Readonly<{
  deferred: string
  owner: string
  rung: string
  testsFailing: string
  auto: string
}>
export function rewriteFileOf(state: ReplantState): string
export function proposalsDirOf(state: ReplantState): string
export function groupOf(item: Pick<Item, 'id' | 'kind'>): Group
/** The open items in the loop's order; `doing` first. */
/** Whether an item is an edit to a kit table's schema. */
export function editsKitTable(item: Pick<Item, 'kind' | 'paths' | 'source'>): boolean
/** Whether the database item is worked right after the carry leftovers: no open kit-table edit. */
export function databaseEarly(items: readonly Item[]): { early: boolean; blockers: string[] }
/** Whether an open item leaves a package whose modules do not load (served before test-running items). */
export function breaksModuleLoad(item: Item): boolean
/** Whether an item's `done` runs kit tests, from the paths it names. */
export function runsTests(item: Item): boolean
export function orderedOpen(items: readonly Item[]): Item[]
export function loopHistory(
  wt: string
): Record<string, { state: 'done' | 'deferred' | 'owner'; commit: string; reason?: string; rung?: string }>
export interface Inventory {
  report: { copy?: { head?: string }; files: Record<string, unknown>[]; summary?: Record<string, unknown> }
  file: string
  dir: string
}
export function loadLoop(
  wt: string,
  options?: { intake?: boolean }
):
  | { state: ReplantState; wt: string; notes: string[]; inventory: Inventory | null; problem?: undefined }
  | { problem: string }
export function readInventory(state: ReplantState): Inventory | { problem: string; report?: undefined }
export function intake(state: ReplantState): { added: string[]; inventory?: Inventory; problem?: string }
export function changedPaths(wt: string): string[]
export function currentHome(state: ReplantState, wt: string, p: string): string | null
export function pendingPhases(
  state: ReplantState,
  wt: string,
  options: { planHasWrites: (step: string) => Promise<boolean> }
): Promise<Item[]>
export function scaffoldProposal(
  state: ReplantState,
  item: Item,
  inventory: Inventory
): Promise<{ file: string; text: string; conflicts: number; how: string; target: string } | null>
export function readDiff(file: string | null, max?: number): { lines: string[]; total: number }
export function obsoleteEvidence(
  diffFile: string | null,
  tenFile: string | null
): { added: number; addedIn: number; removed: number; removedGone: number; likely: boolean } | null
export const SEAM_HINTS: readonly { test: (p: string) => boolean; seam: string; where: string; doc: string }[]
export function seamHints(item: Item): { seam: string; where: string; doc: string }[]
export function ownPiece(home: { package?: string; path?: string } | null | undefined): string | null
export function nearestTests(wt: string, home: { package?: string; path?: string } | null, max?: number): string[]
export function linkedItems(
  state: ReplantState,
  item: Item,
  options?: { done?: boolean }
): Item[]
