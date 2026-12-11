/** Hand-written types for `common.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const WORKBENCH: string
export const FIRST_PIN: string
export const DEFAULT_RELEASE: string
export const WORKBENCH_VERSION: string | null
export function defaultRelease(kit?: string): string
export const EXIT: Readonly<{ ok: 0; refused: 1; usage: 2 }>
export const TRAILER: Readonly<{
  release: string
  releaseCommit: string
  from: string
  base: string
  main: string
  phase: string
  item: string
}>
export function branchFor(version: string): string
export function defaultWorktree(copyRoot: string): string
export function undoCommand(args: { copyRoot: string; worktree: string; branch: string }): string
export function quote(s: string): string
export function realish(p: string): string
export function isWithin(child: string, parent: string): boolean
export function today(env?: Record<string, string | undefined>): string
export interface Io {
  log(...lines: string[]): void
  warn(...lines: string[]): void
}
export function consoleIo(): Io
/**
 * A 0.x upgrade not finished in the checkout at `root`: lines, empty when none. The one predicate
 * `check` and `inventory` share.
 */
export function upgradeInFlight(root: string, version?: string | null): string[]
/** The flags the gate's lint step gives Biome in the worktree (its `lint` script's). */
export function gateBiomeFlags(wt: string): string[]
/** Biome's arguments for checking `paths` in the worktree as the gate does. */
export function gateBiomeArgs(wt: string, paths: readonly string[]): string[]
