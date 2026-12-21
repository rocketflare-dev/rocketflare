/** Hand-written types for `state.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const STATE_FORMAT: number
export const PHASES: readonly ['plant', 'install', 'examples']
export const ITEM_STATES: readonly ['todo', 'doing', 'done', 'deferred', 'owner']

export type ItemState = (typeof ITEM_STATES)[number]
export interface Item {
  id: string
  kind: string
  paths: string[]
  rung?: string
  /** Closed with `--tests-failing`: why the kit tests it brought into the gate still fail. */
  testsFailing?: string
  state: ItemState
  reason?: string
  commit?: string
  /** The item loop's one-line note, set by `done`. */
  note?: string
  /** Closed by the tool, by this rule (`auto-close.mjs`). */
  auto?: string
  /** Closed with `done --made-in`: the commit that holds its change. */
  madeIn?: string
  /** Earlier commits that closed it, taken back with `next --reopen`. */
  reopened?: string[]
  /** An import item: whether its file held its specifier when the loop first saw it. */
  importSeen?: { file: string; held: boolean }
  source?: Record<string, unknown>
}
export interface Phase {
  id: (typeof PHASES)[number]
  state: 'todo' | 'doing' | 'done'
  step?: string
  commit?: string
  remove?: string[]
  add?: string[]
  error?: string
}
export interface ReplantState {
  format: number
  release: { version: string; commit: string; tree: string | null; source: string | null }
  workbench: string
  copy: {
    root: string | null
    main: string
    base: string
    pin: string
    app: { slug: string; display: string; domain: string }
  }
  branch: string
  worktree: string
  at: string | null
  phases: Phase[]
  inventory: { hash: string } | null
  refresh: { main: string; at: string } | null
  items: Item[]
  head: string | null
  rebuilt?: string | false
  /** The item loop's own record (`next-lib.mjs`): steps found done, and the finish commit. */
  loop?: { phases?: Record<string, 'done'>; finished?: string }
}
export interface History {
  release: { version: string | null; commit: string | null }
  from: string | null
  base: string | null
  main: string | null
  plant: string
  phases: Record<string, string>
  done: Record<string, string>
}

export function stateDirOf(worktree: string, version: string): string
export function newState(input: {
  release: ReplantState['release']
  workbench: string
  copy: ReplantState['copy']
  branch: string
  worktree: string
  at: string | null
}): ReplantState
export function statePathOf(worktree: string, version: string): string
export function readState(
  worktree: string,
  version: string
): { state: ReplantState } | { missing: true } | { problem: string }
export function writeState(state: ReplantState): string
export function phaseOf(state: ReplantState, id: Phase['id']): Phase
export function stateFromHistory(cwd: string, ref: string): History | null
/** The trailers of every commit from the plant on, oldest first. */
export function replantHistory(
  cwd: string,
  ref: string
): { plant: string | null; commits: { sha: string; trailers: Record<string, string[]> }[] }
export function reconcile(
  state: ReplantState,
  history: History | null,
  head?: string | null
): { state: ReplantState; changed: string[] }
export function mergeItems(state: ReplantState, items: readonly Omit<Item, 'state'>[]): string[]
export function countItems(items: readonly Item[]): Record<ItemState, number>
