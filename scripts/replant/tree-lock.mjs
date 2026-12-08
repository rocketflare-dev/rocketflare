/**
 * The replant's writing commands take the checkout's tree lock (`.upgrade/tree.lock`, kit-tools'
 * `tree-lock.mjs`) in the replant worktree, as `plugin add`, `kit:upgrade --apply` and the rename
 * do: a `plugin add --apply` started beside a `done` or a `carry --apply` in the same worktree is
 * refused rather than interleaved. The lock module sets `RF_TREE_LOCK_PID` in this process's
 * environment, and every child the replant runs (the release's rename, `pnpm install`) is spawned
 * with it, so a child goes on under its parent's lock instead
 * of refusing against the replant itself.
 *
 * `plant` takes none here: its worktree does not exist yet, and the rename it runs there takes the
 * lock itself. A workbench without the lock module (a release before it) takes none.
 *
 * Kit repository only (`kitOnly`).
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const LOCK_MODULE = path.resolve(
  import.meta.dirname,
  '../../packages/kit-tools/src/upgrade/tree-lock.mjs'
)

/** The commands that write the worktree's tree, and when (`argv` holds `--apply`, or always). */
const WRITES = Object.freeze({
  carry: 'apply',
  guidance: 'apply',
  tests: 'apply',
  rewrite: 'apply',
  plugins: 'apply',
  'carry-migrations': 'apply',
  finish: 'apply',
  done: 'always',
  // It commits the items the rules close (`auto-close.mjs`).
  next: 'always',
})

/** The worktree a writing command names (its first positional argument), or null. */
export function lockedWorktree(command, argv) {
  const when = WRITES[command]
  if (!when) return null
  if (when === 'apply' && !argv.includes('--apply')) return null
  if (argv.includes('--help') || argv.includes('-h')) return null
  const VALUED = new Set([
    '--note',
    '--rung',
    '--deferred',
    '--owner',
    '--also',
    '--files',
    '--tests-failing',
    '--batch',
    '--kind',
    '--id',
    '--from',
    '--pin',
    '--to',
    '--inventory',
    '--plugin-source',
    '--own',
    '--kit',
  ])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (VALUED.has(a)) {
      i += 1
      continue
    }
    if (!a.startsWith('-')) return path.resolve(a)
  }
  return null
}

/**
 * Take the tree lock for `command` in `root` (a git checkout), or return a refusal. Resolves to
 * `{ release }` or `{ busy: message }`; with no lock module, `{ release: () => {} }`.
 */
export async function holdTreeLock(root, words, { env = process.env } = {}) {
  if (!root || !existsSync(path.join(root, '.git')) || !existsSync(LOCK_MODULE)) {
    return { release: () => {} }
  }
  const lock = await import(pathToFileURL(LOCK_MODULE).href)
  try {
    return { release: lock.takeTreeLock(root, words, { env }) }
  } catch (err) {
    if (err?.name === 'TreeLockBusy') return { busy: err.message }
    throw err
  }
}

export const TREE_LOCK_MODULE = LOCK_MODULE
