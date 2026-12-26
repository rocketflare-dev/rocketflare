/**
 * Where the real `git` is on macOS. `/usr/bin/git` there is Apple's launcher: it looks up the
 * active developer tools on every call, about 10 ms on top of git's 3, and the tests of the
 * upgrader, the plugin commands and the release tooling start git thousands of times. The folder
 * returned goes first on the PATH of a test run, so tests and the commands they start get the same
 * git without the look-up. Only when `git` IS the launcher: a git someone installed is left first.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const LAUNCHER = '/usr/bin/git'

/**
 * @param {{ platform?: string, pathVar?: string, exists?: (p: string) => boolean,
 *   find?: () => string | null }} [host]
 * @returns {string | null} the folder, or null when there is nothing to pass by
 */
export function hostGitDir({
  platform = process.platform,
  pathVar = process.env.PATH ?? '',
  exists = existsSync,
  find = xcrunGit,
} = {}) {
  if (platform !== 'darwin') return null
  const first = pathVar
    .split(':')
    .filter(Boolean)
    .map(dir => path.posix.join(dir, 'git'))
    .find(exists)
  if (first !== LAUNCHER) return null
  const real = find()
  return real && real !== LAUNCHER && exists(real) ? path.posix.dirname(real) : null
}

function xcrunGit() {
  const r = spawnSync('/usr/bin/xcrun', ['-f', 'git'], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() || null : null
}
