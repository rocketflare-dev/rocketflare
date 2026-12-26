/**
 * The test files a change reaches, by reading each source's import lines: what `vitest --changed`
 * answers after compiling every file a test loads (about 15 s here), in well under a second.
 *
 * It answers only when it is sure. `{ fallback: reason }` means ask vitest: an import it cannot
 * follow (an alias of the app's own), a deleted file or a snapshot, or a change that reaches a
 * setup file, which vitest answers by running each project that names it.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import { kitFile } from '../repository/kit-files.mjs'
import { importSpecifiers } from '../repository/source-roots.mjs'

const CODE = /\.[cm]?[jt]sx?$/
const TYPES = /\.d\.[cm]?ts$/
const TEST = /\.test\.tsx?$/
const ENDINGS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '/index.ts', '/index.tsx', '/index.mjs']
const TESTKIT = 'packages/kit-testkit'
const SETUP_DIR = `${TESTKIT}/src/setup/`

/** The aliases of the two vitest configs (`apps/web`, the package tests'), the longer first. */
const ALIASES = [
  ['@/', 'apps/web/src/'],
  ['@testkit/', `${TESTKIT}/src/`],
  ['@kit-app/shared/', `${TESTKIT}/kit-app/shared/`],
  ['@kit-app/', `${TESTKIT}/kit-app/web/src/`],
]

/** The file an `exports` map gives for `./<sub>`, or null: an exact key, then one `*` pattern. */
function exported(exports, sub) {
  const target = v => (typeof v === 'string' ? v : (v?.default ?? v?.import ?? null))
  const key = sub ? `./${sub}` : '.'
  if (typeof exports === 'string') return sub ? null : exports
  if (exports?.[key]) return target(exports[key])
  for (const [pattern, value] of Object.entries(exports ?? {})) {
    const [head, tail] = pattern.split('*')
    if (tail === undefined || !key.startsWith(head) || !key.endsWith(tail)) continue
    return target(value)?.replace('*', key.slice(head.length, key.length - tail.length)) ?? null
  }
  return null
}

/** Every file of the checkout git does not ignore, and that is still on disk. */
function listFiles(root) {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\n')
    .filter(f => f && existsSync(path.join(root, f)))
}

/**
 * @param {string} root the checkout
 * @param {string[]} changed repo-relative paths
 * @param {{ files?: string[] }} [input]
 * @returns {{ tests: Set<string> } | { fallback: string }}
 */
export function testsReaching(root, changed, { files = listFiles(root) } = {}) {
  const known = new Set(files)
  const read = f => readFileSync(path.join(root, f), 'utf8')
  const unsure = changed.find(f => f.endsWith('.snap') || (CODE.test(f) && !known.has(f)))
  if (unsure) return { fallback: `${unsure} is a snapshot or was deleted` }

  const packages = new Map()
  const installed = new Set(builtinModules)
  for (const f of files.filter(f => /^(apps\/[^/]+\/|packages\/[^/]+\/)?package\.json$/.test(f))) {
    const json = JSON.parse(read(f))
    if (json.name) packages.set(json.name, { dir: path.posix.dirname(f), exports: json.exports })
    for (const kind of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const name of Object.keys(json[kind] ?? {})) installed.add(name)
    }
  }

  const at = base => {
    const p = path.posix.normalize(base)
    const found = ENDINGS.map(e => p + e).find(f => known.has(f))
    return found ?? [p.replace(/\.js$/, '.ts'), p.replace(/\.js$/, '.tsx')].find(f => known.has(f))
  }
  /** The file a specifier names; null for one outside the checkout; undefined when unknown. */
  const resolve = (from, raw) => {
    const spec = raw.replace(/\?.*$/, '')
    if (spec.startsWith('.')) {
      const to = path.posix.join(path.posix.dirname(from), spec)
      return at(to) ?? (existsSync(path.join(root, to)) ? null : undefined)
    }
    if (spec === 'cloudflare:workers') {
      return at(kitFile('kit-platform-cloudflare/testing/internal/cloudflare-workers'))
    }
    if (/^[a-z]+:/.test(spec)) return null
    const alias = ALIASES.find(([a]) => spec.startsWith(a))
    if (alias) return at(alias[1] + spec.slice(alias[0].length))
    const name = spec
      .split('/')
      .slice(0, spec.startsWith('@') ? 2 : 1)
      .join('/')
    const pkg = packages.get(name)
    if (!pkg) return installed.has(name) ? null : undefined
    const file = exported(pkg.exports, spec.slice(name.length + 1))
    return file ? at(path.posix.join(pkg.dir, file)) : undefined
  }

  const importers = new Map()
  const unknown = new Map()
  const setupNames = new Set()
  for (const f of files) {
    if (!CODE.test(f) || TYPES.test(f) || !/^(apps|packages|scripts|\.claude)\//.test(f)) continue
    const code = read(f)
    if (/(^|\/)[\w-]*vitest[\w.-]*\.config\.[cm]?ts$/.test(f)) {
      for (const [, name] of code.matchAll(/([\w.-]+\.[cm]?tsx?)['"`]/g)) {
        if (!name.startsWith('index.')) setupNames.add(name)
      }
    }
    const link = to => importers.set(to, (importers.get(to) ?? new Set()).add(f))
    for (const { specifier } of importSpecifiers(code, f)) {
      const to = resolve(f, specifier)
      if (to) link(to)
      else if (to === undefined) unknown.set(f, specifier)
    }
    // Matched as text, so one inside a string or a comment may name nothing.
    for (const [, s] of code.matchAll(/\bimportActual(?:<[^()]*>)?\(\s*['"]([^'"]+)['"]/g)) {
      const to = resolve(f, s)
      if (to) link(to)
    }
  }
  if (unknown.size > 0) {
    const [file, specifier] = unknown.entries().next().value
    return { fallback: `cannot follow '${specifier}' in ${file}` }
  }

  const reached = new Set(changed)
  // A Set hands out what is added while it is walked.
  for (const f of reached) for (const by of importers.get(f) ?? []) reached.add(by)
  const setup = [...reached].find(
    f => !TEST.test(f) && (f.startsWith(SETUP_DIR) || setupNames.has(path.posix.basename(f)))
  )
  if (setup) return { fallback: `the change reaches ${setup}` }
  return { tests: new Set([...reached].filter(f => TEST.test(f))) }
}
