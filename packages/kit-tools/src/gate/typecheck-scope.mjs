/**
 * Which kit packages an app's gate leaves out of its typecheck step. The release typechecked each
 * over its own files, so in an app one can fail only through a change: to a file of it, to a
 * version it resolves, or to a workspace package it depends on. A package with none of those is
 * skipped; the app's own projects always run, and still compile the kit sources they import.
 *
 * Only direct dependencies are compared (what `release.json` records), a pnpm override included.
 * An installed plugin always runs: its release was checked against another kit release. In the kit
 * repository, or when the tree cannot be verified, nothing is skipped.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { lockfileEntries } from '../upgrade/release-manifest.mjs'
import { EXIT, verifyTree } from '../upgrade/verify-lib.mjs'
import { workspacePackages } from './gate-changed-git.mjs'

/** The root `typecheck` script the gate can narrow; an app's own script runs as written. */
export const WORKSPACE_TYPECHECK = 'pnpm -r typecheck'

/**
 * The kit packages that are their release's (`packages/<id>`), or null when nothing can tell.
 * @param {string} root
 * @returns {string[] | null}
 */
export function unchangedKitPackages(root) {
  try {
    const report = verifyTree(root)
    const resolved = lockfileEntries(root)
    if (report.exitCode === EXIT.cannotVerify || resolved === null) return null
    return report.packages
      .filter(p => p.kind === 'kit' && p.state === 'sealed')
      .filter(p => p.differences.every(d => d.path.toLowerCase().endsWith('.md')))
      .filter(p => {
        const shipped = report.releaseManifest.packages[p.id]
        const versions = { ...shipped?.devDependencies, ...shipped?.dependencies }
        const here = resolved[`packages/${p.id}`] ?? {}
        return Object.keys(versions).every(name => here[name]?.version === versions[name])
      })
      .map(p => `packages/${p.id}`)
  } catch {
    return null
  }
}

/**
 * The step's decision: `skip` (package folders) and `why` in one line, null when there is nothing
 * to say. A package is skipped only when every workspace package it depends on is unchanged too.
 * @param {{ kitRepository: boolean, script: string | undefined, unchanged: string[] | null,
 *   packages: { dir: string, name: string, deps: string[] }[] }} input
 */
export function typecheckScope({ kitRepository, script, unchanged, packages }) {
  if (kitRepository) return { skip: [], why: null }
  if (script?.trim() !== WORKSPACE_TYPECHECK) {
    return { skip: [], why: `every project: the root typecheck script is the app's own` }
  }
  if (unchanged === null) {
    return { skip: [], why: 'every project: kit:verify cannot tell which kit packages changed' }
  }
  const byName = new Map(packages.map(p => [p.name, p]))
  const kept = new Set(unchanged)
  for (let shrank = true; shrank; ) {
    shrank = false
    for (const p of packages) {
      if (!kept.has(p.dir)) continue
      if (p.deps.every(name => kept.has(byName.get(name)?.dir ?? ''))) continue
      kept.delete(p.dir)
      shrank = true
    }
  }
  const skip = packages.map(p => p.dir).filter(dir => kept.has(dir))
  if (skip.length === 0) {
    return { skip, why: 'every project: each kit package changed, or depends on one that did' }
  }
  const checked = packages
    .map(p => p.dir)
    .filter(d => d.startsWith('packages/kit-') && !kept.has(d))
  return {
    skip,
    why:
      `${skip.length} kit package(s) skipped, unchanged since the release that typechecked them` +
      `${checked.length ? `; checked, for a change in it or in a package it depends on: ${checked.join(', ')}` : ''}` +
      ` (all of them: pnpm typecheck)`,
  }
}

/** The step's argv: the root script, or the same run without the skipped packages. */
export function typecheckCommand(skip) {
  if (skip.length === 0) return ['pnpm', 'typecheck']
  // `!.`: the root's own `typecheck` script is the whole run again.
  return [
    'pnpm',
    '-r',
    ...['.', ...skip.map(d => `./${d}`)].flatMap(d => ['--filter', `!${d}`]),
    'typecheck',
  ]
}

/** An import of `name` or a subpath of it: a comment or a string that only mentions it is not one. */
const importLine = name =>
  new RegExp(String.raw`(?:^(?:import|export|\})[^'\n]*|\bimport\()'${name}['/]`, 'm')

/**
 * Every workspace package with the workspace packages its own typecheck loads: its
 * `dependencies`, and a dev dependency only when a file of its `src/` imports it. Every kit package
 * has the test kit and the app's shared package as dev dependencies, for its tests, which are not
 * in its program.
 * @param {string} root
 * @returns {{ dir: string, name: string, deps: string[] }[]}
 */
export function typecheckPackages(root) {
  return workspacePackages(root).map(({ dir, name, deps }) => {
    const manifest = JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8'))
    const runtime = new Set(Object.keys(manifest.dependencies ?? {}))
    const dev = deps.filter(d => !runtime.has(d))
    const src = path.join(root, dir, 'src')
    const named = new Set()
    if (dir.startsWith('packages/kit-') && dev.length > 0 && existsSync(src)) {
      for (const entry of readdirSync(src, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.[cm]?tsx?$/.test(entry.name)) continue
        const text = readFileSync(path.join(entry.parentPath, entry.name), 'utf8')
        for (const d of dev) {
          if (importLine(d).test(text)) named.add(d)
        }
      }
    }
    return { dir, name, deps: deps.filter(d => runtime.has(d) || named.has(d)) }
  })
}

/** The decision for the checkout at `root`. */
export function readTypecheckScope(root, { kitRepository }) {
  if (kitRepository) return { skip: [], why: null }
  let script
  try {
    script = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts?.typecheck
  } catch {}
  return typecheckScope({
    kitRepository,
    script,
    unchanged: unchangedKitPackages(root),
    packages: typecheckPackages(root),
  })
}
