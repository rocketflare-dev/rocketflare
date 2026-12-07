/** Hand-written types for `git-read.mjs` (the workspace has no `allowJs`). */

export interface TreeEntry {
  mode: string
  oid: string
}
export interface LineCounts {
  added: number
  removed: number
  binary: boolean
}
export interface RenameMap {
  renamed: Map<string, { to: string; score: number }>
  deleted: Set<string>
  added: Set<string>
  changes: Map<string, LineCounts>
}
export interface WorkingStatus {
  head: string | null
  branch: string | null
  changed: string[]
  untracked: string[]
  unmerged: string[]
}

export function git(dir: string, args: string[], options?: { input?: Buffer | string; raw?: false }): string
export function git(dir: string, args: string[], options: { input?: Buffer | string; raw: true }): Buffer
export function tryGit(dir: string, args: string[]): { ok: boolean; out: string }
export function commitOf(dir: string, ref: string): string | null
export function lsTree(dir: string, ref: string): Map<string, TreeEntry>
export function readBlobs(dir: string, oids: readonly string[]): Map<string, Buffer>
export function renameMap(
  dir: string,
  from: string,
  to: string,
  options?: { threshold?: number }
): RenameMap
export function blobDiffCounts(dir: string, a: string, b: string): LineCounts
export function workingStatus(dir: string): WorkingStatus
export function releaseTags(dir: string): string[]
export function compareVersions(a: string, b: string): -1 | 0 | 1
export function readSpecs(dir: string, specs: readonly string[]): Map<string, Buffer>

/** Every path a commit naming a replant item deleted on the worktree's branch (a move: its old path). */
export function pathsDecisionsRemoved(worktree: string): Set<string>
