/**
 * The git and filesystem half of `pnpm gate --changed` (the decisions are `gate-changed.mjs`).
 * The changed set is the same one vitest's own `--changed <ref>` uses: committed since the merge
 * base, staged, unstaged and untracked (not ignored).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { readsFiles } from './gate-changed.mjs'

function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  return r.status === 0 ? r.stdout : null
}

/**
 * The commit `--changed` compares against: `ref` when given, else the merge base of HEAD with
 * `origin/main` (or `main` when there is no remote branch), else HEAD itself, so a fresh copy whose
 * branch has another name checks what is not yet committed.
 * @returns {{ base: string, label: string } | { error: string }}
 */
export function resolveBase(root, ref) {
  const candidates = ref ? [ref] : ['origin/main', 'main']
  for (const c of candidates) {
    if (git(root, ['rev-parse', '--verify', '--quiet', `${c}^{commit}`]) === null) continue
    const base = git(root, ['merge-base', 'HEAD', c])?.trim()
    if (base) return { base, label: c === 'HEAD' ? 'the last commit' : `merge base with ${c}` }
  }
  if (ref) return { error: `'${ref}' is not a commit this checkout has` }
  const head = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])?.trim()
  if (head) return { base: head, label: 'the last commit (no main here)' }
  return {
    error: 'this checkout has no commit yet — commit once, or name the base: --changed=<ref>',
  }
}

/**
 * Every path that differs from `base`, repo-relative and sorted, a renamed file's old one too;
 * `existing` drops the deleted.
 */
export function changedFiles(root, base) {
  const lists = [
    ['diff', '--name-only', '--no-renames', '-z', `${base}...HEAD`],
    ['diff', '--name-only', '--no-renames', '-z', '--cached'],
    ['ls-files', '-z', '--others', '--modified', '--exclude-standard'],
  ].map(args => git(root, args) ?? '')
  const changed = [...new Set(lists.flatMap(l => l.split('\0')).filter(Boolean))].sort()
  return { changed, existing: changed.filter(f => existsSync(path.join(root, f))) }
}

/** The workspace's packages (`apps/*`, `packages/*`), with their workspace deps and scripts. */
export function workspacePackages(root) {
  const out = []
  for (const group of ['apps', 'packages']) {
    const dir = path.join(root, group)
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name, 'package.json')
      if (!entry.isDirectory() || !existsSync(file)) continue
      const pkg = JSON.parse(readFileSync(file, 'utf8'))
      const all = { ...pkg.dependencies, ...pkg.devDependencies }
      out.push({
        dir: `${group}/${entry.name}`,
        name: pkg.name,
        deps: Object.keys(all).filter(k => String(all[k]).startsWith('workspace:')),
        scripts: Object.keys(pkg.scripts ?? {}),
      })
    }
  }
  return out
}

/** Every file under `rel` (repo-relative, posix) whose name matches `re`, `node_modules` skipped. */
function filesUnder(root, rel, re) {
  const out = []
  const walk = dir => {
    const abs = path.join(root, dir)
    if (!existsSync(abs)) return
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const child = `${dir}/${e.name}`
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') walk(child)
      } else if (re.test(e.name)) out.push(child)
    }
  }
  walk(rel)
  return out.sort()
}

const MODULE = /\.(?:tsx?|mjs|js)$/
const NOT_A_TEST = f => !/\.test\.tsx?$/.test(f) && !/\.d\.mts$/.test(f)
const withoutExt = f => f.replace(/\.(?:tsx?|mjs|js)$/, '')

/**
 * The modules a test reads the repository through, each named by the part of its path an import
 * of it contains, for `readsFiles` (`gate-changed.mjs`). `--changed` runs a test that imports one on
 * every change, because what it reads is invisible to vitest's import graph. The rule, by tree:
 *
 * - the test kit (`packages/kit-testkit/src`, named from there: `fixtures/source-files`) and every
 *   helper beside the tests (a non-test file under the app's or a package's `tests/`, named by its
 *   last two segments: `helpers/route-pins`): a module that itself imports `fs` or
 *   `child_process`;
 * - the tooling: kit-tools' `src/` (named from there: `repository/kit-files`) and `bin/`
 *   (`bin/release-check`), and the root `scripts/` (`lib/kit-host-pairs`): a module that reads
 *   files itself OR imports, by relative path, one that does. Reading the checkout is what
 *   tooling is for (the manifest, kit files, source roots, the plugin and example libraries), so
 *   a guard that calls one reads the tree whatever its own imports say.
 *
 * The test kit stays one level deep on purpose: its harness migrates the database from the
 * migration files, and following that would select every database test. `fixtures/db` is left out
 * for the same reason: it reads only `.env.test` and the migrations, and a change to either runs
 * the full gate (`FULL_GATE_TRIGGERS`).
 * @param {string} root
 * @returns {string[]} sorted
 */
export function fsHelpers(root) {
  const out = new Set()
  const read = f => readFileSync(path.join(root, f), 'utf8')
  const tail = f => withoutExt(f).split('/').slice(-2).join('/')
  const testkit = 'packages/kit-testkit/src/'
  for (const f of filesUnder(root, testkit.slice(0, -1), MODULE).filter(NOT_A_TEST)) {
    const name = withoutExt(f.slice(testkit.length))
    if (name !== 'fixtures/db' && readsFiles(read(f))) out.add(name)
  }
  const helperDirs = [
    'apps/web/tests',
    ...(existsSync(path.join(root, 'packages'))
      ? readdirSync(path.join(root, 'packages'))
      : []
    ).map(p => `packages/${p}/tests`),
  ]
  for (const dir of helperDirs) {
    for (const f of filesUnder(root, dir, /\.tsx?$/).filter(NOT_A_TEST)) {
      if (readsFiles(read(f))) out.add(tail(f))
    }
  }
  // The tooling, read transitively over relative imports.
  const tooling = ['packages/kit-tools/src', 'packages/kit-tools/bin', 'scripts'].flatMap(dir =>
    filesUnder(root, dir, MODULE).filter(NOT_A_TEST)
  )
  const sources = new Map(tooling.map(f => [f, read(f)]))
  const imports = new Map(
    tooling.map(f => [
      f,
      [...sources.get(f).matchAll(/(?:from|import\(|import)\s*['"](\.\.?\/[^'"]+)['"]/g)].map(m => {
        const to = path.posix.join(path.posix.dirname(f), m[1])
        return ['', '.mjs', '.ts', '.js', '/index.ts', '/index.mjs']
          .map(ext => to + ext)
          .find(c => sources.has(c))
      }),
    ])
  )
  const readers = new Set(tooling.filter(f => readsFiles(sources.get(f))))
  for (let grew = true; grew; ) {
    grew = false
    for (const f of tooling) {
      if (!readers.has(f) && imports.get(f).some(t => readers.has(t))) {
        readers.add(f)
        grew = true
      }
    }
  }
  for (const f of readers) {
    const name = f.startsWith('packages/kit-tools/src/')
      ? f.slice('packages/kit-tools/src/'.length)
      : f.startsWith('packages/kit-tools/bin/')
        ? `bin/${f.slice('packages/kit-tools/bin/'.length)}`
        : tail(f)
    out.add(withoutExt(name))
  }
  return [...out].sort()
}
