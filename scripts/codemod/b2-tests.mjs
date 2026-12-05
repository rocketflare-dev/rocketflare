#!/usr/bin/env node
/**
 * Phase B2's test move (docs/plans/hybrid-kit-1-0-phase-b2.md §2, "tests in their packages"): every
 * test file goes to the home `../lib/test-homes.mjs` gives it, and every module specifier in a moved
 * file, or naming one, is rewritten for the new place.
 *
 *   node scripts/codemod/b2-tests.mjs           the plan: files per destination
 *   node scripts/codemod/b2-tests.mjs --apply   writes `scripts/lib/test-homes.json`, `git mv`s the
 *                                               files and rewrites the specifiers
 *
 * What a rewrite does, for a specifier in a moved file (or in a file importing a moved one):
 *
 * - a file of the importer's own package: a relative path (its private modules included);
 * - a module another kit package exports: its package name (`@rocketflare/kit-x/<subpath>`);
 * - a file of `apps/web/src`: `@/…`;
 * - anything else (an app test helper, a module no package exports): a relative path to where it
 *   is now, which the hand fixes after this commit resolve.
 *
 * Package-name and alias specifiers that still name the same file are left as written. Text that
 * names a file by path (`path.resolve(__dirname, …)`) is not rewritten: the move keeps every
 * test at its depth below the repository root, and the few that read a sibling are fixed by hand.
 *
 * Refuses a checkout with uncommitted changes, and runs once: a re-run finds nothing to move.
 *
 * Kit repository only (`kitOnly`).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { importSpecifiers } from '../../packages/kit-tools/src/repository/source-roots.mjs'
import { classifyTests } from '../lib/test-homes.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const T = 'apps/web/tests'

/**
 * Files that are not tests but move with the tests that use them, each with its reason. A helper
 * the app's own tests also use stays where it is (the hand fixes give it a home both can import).
 */
export const HELPER_MOVES = Object.freeze({
  [`${T}/ui/helpers/route-pins.tsx`]: 'packages/kit-ui/tests/ui/helpers/route-pins.tsx',
  [`${T}/ui/helpers/hook-pins.tsx`]: 'packages/kit-ui/tests/ui/helpers/hook-pins.tsx',
  [`${T}/ui/helpers/query-key-golden.ts`]: 'packages/kit-ui/tests/ui/helpers/query-key-golden.ts',
  [`${T}/ui/helpers/realtime-nudge.tsx`]: 'packages/kit-ui/tests/ui/helpers/realtime-nudge.tsx',
  [`${T}/api/fixtures/owner-of-record-pins.json`]:
    'packages/kit-core/tests/api/fixtures/owner-of-record-pins.json',
  [`${T}/api/fixtures/roster-readiness-pins.json`]:
    'packages/kit-core/tests/api/fixtures/roster-readiness-pins.json',
  [`${T}/api/fixtures/run-access-pins.json`]:
    'packages/kit-agents/tests/api/fixtures/run-access-pins.json',
  [`${T}/api/__pins__/role-rules-authority.json`]:
    'packages/kit-core/tests/api/__pins__/role-rules-authority.json',
  [`${T}/api/__pins__/role-rules-principals.json`]:
    'packages/kit-core/tests/api/__pins__/role-rules-principals.json',
  [`${T}/api/__pins__/role-rules-reads.json`]:
    'packages/kit-core/tests/api/__pins__/role-rules-reads.json',
  [`${T}/kit-only/fixtures/wrangler.toml`]:
    'packages/kit-tools/tests/config/fixtures/wrangler.toml',
  [`${T}/kit-only/fixtures/wrangler.staging.toml`]:
    'packages/kit-tools/tests/config/fixtures/wrangler.staging.toml',
  'apps/cli/tests/helpers.ts': 'packages/kit-cli/tests/cli/helpers.ts',
  'apps/cli/tests/route-pins-harness.ts': 'packages/kit-cli/tests/cli/route-pins-harness.ts',
})

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })

const PROBES = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '/index.ts', '/index.tsx', '/index.mjs']
const isFile = rel => {
  try {
    return fs.statSync(path.join(ROOT, rel)).isFile()
  } catch {
    return false
  }
}
const probe = base => PROBES.map(p => base + p).find(isFile) ?? null

const exportsOf = Object.fromEntries(
  fs
    .readdirSync(path.join(ROOT, 'packages'))
    .filter(d => d.startsWith('kit-') && isFile(`packages/${d}/package.json`))
    .map(d => {
      const ex =
        JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', d, 'package.json'), 'utf8'))
          .exports ?? {}
      const byFile = {}
      for (const [k, v] of Object.entries(ex))
        if (typeof v === 'string') byFile[path.posix.join('packages', d, v)] = k
      return [d, { ex, byFile }]
    })
)

/** The repo file a specifier in `importer` names, before the move, or null (third party). */
function targetOf(importer, spec) {
  if (spec.startsWith('.'))
    return probe(path.posix.normalize(path.posix.join(path.posix.dirname(importer), spec)))
  if (spec.startsWith('@/')) return probe(`apps/web/src/${spec.slice(2)}`)
  if (spec.startsWith('@testkit/')) return probe(`packages/kit-testkit/src/${spec.slice(9)}`)
  const m = /^@rocketflare\/(kit-[a-z-]+)(?:\/(.+))?$/.exec(spec)
  if (m) {
    const e = exportsOf[m[1]]?.ex[m[2] ? `./${m[2]}` : '.']
    return typeof e === 'string' ? path.posix.join('packages', m[1], e) : null
  }
  return null
}

const packageOf = rel => /^packages\/(kit-[a-z-]+)\//.exec(rel)?.[1] ?? null

/** A relative specifier from `from` (a file) to `to` (a file), written as the kit writes them. */
function relativeSpec(from, to) {
  let rel = path.posix.relative(path.posix.dirname(from), to)
  if (!rel.startsWith('.')) rel = `./${rel}`
  // TypeScript modules are named without their extension (and a folder's index by the folder);
  // `.mjs`, `.mts`, `.json` and the rest keep theirs, as the kit's tests already write them.
  if (/\.tsx?$/.test(rel) && !/\.d\.mts$/.test(rel)) rel = rel.replace(/(\/index)?\.tsx?$/, '')
  return rel
}

/** The specifier `importer` (at its new path) should use for `target` (at its new path). */
function rewrite(importer, target, original) {
  const own = packageOf(importer)
  const pkg = packageOf(target)
  if (pkg && pkg === own) return relativeSpec(importer, target)
  if (pkg) {
    const key = exportsOf[pkg]?.byFile[target]
    if (key) return `@rocketflare/${pkg}${key === '.' ? '' : key.slice(1)}`
    return relativeSpec(importer, target)
  }
  if (target.startsWith('apps/web/src/')) {
    if (original.startsWith('@/')) return original
    return `@/${target.slice('apps/web/src/'.length).replace(/(\/index)?\.tsx?$/, '')}`
  }
  return relativeSpec(importer, target)
}

/** Replace the quoted specifier `from` with `to` wherever it stands as a module specifier. */
function replaceSpecifier(text, from, to) {
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(
    `((?:\\bfrom|\\bimport|\\bimport\\(|vi\\.(?:mock|doMock|unmock|importActual|importMock)\\()\\s*)(['"])${esc}\\2`,
    'g'
  )
  return text.replace(re, (_m, lead, q) => `${lead}${q}${to}${q}`)
}

function specifiersOf(rel, text) {
  const out = importSpecifiers(text, rel).map(s => s.specifier)
  for (const m of text.matchAll(
    /vi\.(?:mock|doMock|unmock|importActual|importMock)\(\s*['"]([^'"]+)['"]/g
  )) {
    out.push(m[1])
  }
  return [...new Set(out)]
}

function plan() {
  const rows = classifyTests(ROOT)
  const moves = new Map(rows.filter(r => r.to !== r.from).map(r => [r.from, r.to]))
  for (const [from, to] of Object.entries(HELPER_MOVES)) moves.set(from, to)
  return { rows, moves }
}

const args = process.argv.slice(2)
const { rows, moves } = plan()

if (!args.includes('--apply')) {
  const by = {}
  for (const r of rows) {
    const k = `${r.home}:${r.kind}`
    by[k] = (by[k] ?? 0) + 1
  }
  for (const [k, n] of Object.entries(by).sort()) console.log(`${String(n).padStart(4)}  ${k}`)
  console.log(`${String(rows.length).padStart(4)}  test files; ${moves.size} files move`)
  process.exit(0)
}

if (git('status', '--porcelain').trim()) {
  console.error('b2-tests: the checkout has uncommitted changes; commit or stash them first')
  process.exit(1)
}

// The table first, from the tree before the move.
fs.writeFileSync(
  path.join(ROOT, 'scripts/lib/test-homes.json'),
  `${JSON.stringify(
    rows.map(({ from, to, home, kind, rule, reason }) => ({ from, to, home, kind, rule, reason })),
    null,
    2
  )}\n`
)

// Every importer to rewrite: the moved files, and every file under the test trees or the test kit
// that names one of them.
const candidates = git(
  'ls-files',
  'apps/web/tests',
  'apps/cli/tests',
  'apps/evals/tests',
  'packages/kit-testkit/src'
)
  .split('\n')
  .filter(f => /\.(m?[jt]sx?|mts)$/.test(f))
const newPath = rel => moves.get(rel) ?? rel
const edits = new Map()
for (const file of candidates) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8')
  let out = text
  for (const spec of specifiersOf(file, text)) {
    const target = targetOf(file, spec)
    if (!target) continue
    const moved = moves.has(file) || moves.has(target)
    if (!moved) continue
    const next = rewrite(newPath(file), newPath(target), spec)
    if (next !== spec) out = replaceSpecifier(out, spec, next)
  }
  if (out !== text) edits.set(file, out)
}

for (const [from, to] of moves) {
  fs.mkdirSync(path.join(ROOT, path.dirname(to)), { recursive: true })
  git('mv', from, to)
}
for (const [file, text] of edits) fs.writeFileSync(path.join(ROOT, newPath(file)), text)

console.log(`b2-tests: ${moves.size} files moved, ${edits.size} rewritten`)
