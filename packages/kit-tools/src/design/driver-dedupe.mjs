/**
 * The database drivers in the Worker's bundle: kit-core takes `postgres` and
 * `@neondatabase/serverless` as peers, so the version an app declares in `apps/web/package.json`
 * is the one it ships. Two halves, both run from `uiBuildReport` (the one Vite call every app's
 * config has made since 1.0), so an app whose `vite.config.ts` predates them still has both:
 *
 * - `driverDedupe()`: `resolve.dedupe` gains the drivers, beside whatever the app's config sets
 *   (Vite concatenates the lists): an import of a driver from a kit package resolves from the
 *   app's project, never to the kit's own test copy beside kit-core.
 * - `driverPinProblems()`: at build, each driver the Worker's bundle holds must be the copy the app
 *   resolves. A second copy, or another one, fails the build, naming both.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

/** The drivers kit-core takes as peers (`packages/kit-core/package.json` `peerDependencies`). */
export const DRIVER_PACKAGES = Object.freeze(['postgres', '@neondatabase/serverless'])

/** The config a plugin's `config` hook returns: the drivers deduped. */
export function driverDedupe() {
  return { resolve: { dedupe: [...DRIVER_PACKAGES] } }
}

/** The package folder `id` (a module's absolute path) sits in for `name`, or null. */
function packageRootOf(id, name) {
  const marker = `${path.sep}node_modules${path.sep}${name.split('/').join(path.sep)}${path.sep}`
  const at = id.lastIndexOf(marker)
  return at < 0 ? null : id.slice(0, at + marker.length - 1)
}

/** The real folder of `name` as Node resolves it from `fromDir` upwards, or null. */
export function resolvedPackageRoot(name, fromDir) {
  let dir = path.resolve(fromDir)
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name, 'package.json')
    if (existsSync(candidate)) return realpathSync(path.dirname(candidate))
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

function versionAt(root) {
  try {
    return JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version ?? '?'
  } catch {
    return '?'
  }
}

/**
 * What is wrong with the drivers among a bundle's module ids (absolute paths), against the copies
 * the app at `webDir` resolves: one line per driver bundled from another folder, or from more
 * than one. A driver the bundle does not hold, or the app does not resolve, is not checked.
 * @param {Iterable<string>} moduleIds
 * @param {string} webDir
 * @returns {string[]}
 */
export function driverPinProblems(moduleIds, webDir) {
  const ids = [...moduleIds].filter(id => !id.startsWith('\0'))
  const problems = []
  for (const name of DRIVER_PACKAGES) {
    const roots = new Set()
    for (const id of ids) {
      const root = packageRootOf(id, name)
      if (root) roots.add(existsSync(root) ? realpathSync(root) : root)
    }
    if (roots.size === 0) continue
    const own = resolvedPackageRoot(name, webDir)
    if (!own) continue
    const others = [...roots].filter(r => r !== own)
    if (others.length === 0) continue
    problems.push(
      `the Worker bundles ${name} ${others.map(versionAt).join(', ')} (${others.join(', ')}), ` +
        `not the ${versionAt(own)} ${path.join(webDir, 'package.json')} resolves (${own}): ` +
        `${name} must be in resolve.dedupe (uiBuildReport adds it; a config replacing its plugins' config loses it)`
    )
  }
  return problems
}
