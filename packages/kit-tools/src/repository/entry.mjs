/**
 * Whether a module is the script node was started with: the one guard every command and script
 * that is also imported (by its test, by another command) puts around its `main`.
 *
 * Compared by real path. Node resolves the main module's symlinks before it sets
 * `import.meta.url`, while `process.argv[1]` keeps the path as spelled; started through a
 * symlinked path (macOS's `/tmp` is `/private/tmp`, a checkout reached through a link) the two
 * differ, and a guard comparing them as text runs nothing and exits 0: a check that silently
 * passes. A path with a space or a `%` differs again between a path and a URL.
 *
 *     if (isEntry(import.meta.url)) process.exitCode = main(process.argv.slice(2))
 */
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** True when `metaUrl` (a module's `import.meta.url`) is the file `argv1` names, as real paths. */
export function isEntry(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false
  try {
    return realpathSync(path.resolve(argv1)) === realpathSync(fileURLToPath(metaUrl))
  } catch {
    return false
  }
}
