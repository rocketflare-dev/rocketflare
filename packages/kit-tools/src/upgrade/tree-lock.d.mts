export const TREE_LOCK_FILE: string
export const TREE_LOCK_ENV: string

export interface TreeLockHolder {
  pid: number
  command?: string
  startedAt?: string
}

export class TreeLockBusy extends Error {
  constructor(message: string, holder: TreeLockHolder)
  holder: TreeLockHolder
}

export function pidAlive(pid: number): boolean
export function readTreeLock(root: string): TreeLockHolder | null
export function describeHolder(held: TreeLockHolder): string
export function takeTreeLock(
  root: string,
  command: string,
  options?: { say?: (line: string) => void; env?: Record<string, string | undefined> }
): () => void
