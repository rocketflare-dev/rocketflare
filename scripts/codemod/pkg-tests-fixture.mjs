#!/usr/bin/env node
/**
 * Kit 1.6's package-test move onto the fixture app (docs/plans/kit-1-6-testing-scope.md §2c): in
 * each named package's tests, every specifier that names the checkout's app becomes the test kit's
 * fixture app (`packages/kit-testkit/kit-app/`, written by `./kit-app-fixture.mjs`):
 *
 * - `@/<module>` → `@kit-app/<module>` (the fixture's `web/src`);
 * - `@rocketflare/shared/<module>` → `@kit-app/shared/<module>` (the fixture's contracts);
 * - `@testkit/<entry>` → `@rocketflare/kit-testkit/<entry>` (the test kit by its name).
 *
 * Import and re-export specifiers, `import()` of a literal and the first argument of
 * `vi.mock` / `vi.doMock` / `vi.importActual` are rewritten; any other string is left alone (a
 * kit-tools fixture's text naming `@/plugins/api` is data, not an import).
 *
 *   node scripts/codemod/pkg-tests-fixture.mjs <package>…           the plan: files per package
 *   node scripts/codemod/pkg-tests-fixture.mjs <package>… --apply   rewrite them
 *
 * Then add the package to `FIXTURE_APP_PACKAGES` (`packages/kit-tools/src/gate/test-tiers.mjs`).
 * Kit repository only (`scripts/codemod/**` is `kitOnly`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { isEntry } from '../../packages/kit-tools/src/repository/repo-paths.mjs'
import { importSpecifiers } from '../../packages/kit-tools/src/repository/source-roots.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')

/**
 * kit-tools tests agent X's slice edits in parallel (the upgrader, verify and manifest suites):
 * left alone here, and checked to import nothing of the app's.
 */
export const LEFT_ALONE =
  /^packages\/kit-tools\/tests\/config\/(manifest-lib|upgrade-|verify|release-manifest|checkout-manifest|ledger-|plugin-compat)/

/** The fixture app's specifier for `specifier`, or null when it names nothing of the app's. */
export function fixtureSpecifier(specifier) {
  if (specifier.startsWith('@/')) return `@kit-app/${specifier.slice(2)}`
  if (specifier.startsWith('@rocketflare/shared/'))
    return `@kit-app/shared/${specifier.slice('@rocketflare/shared/'.length)}`
  if (specifier.startsWith('@testkit/'))
    return `@rocketflare/kit-testkit/${specifier.slice('@testkit/'.length)}`
  return null
}

/** `text` with every app specifier rewritten (see the header), and how many. */
export function rewrite(text, file = 'x.ts') {
  const named = new Set(importSpecifiers(text, file).map(s => s.specifier))
  const mocked = /vi\.(?:mock|doMock|importActual|unmock|doUnmock)\(\s*(['"])([^'"]+)\1/g
  for (const m of text.matchAll(mocked)) named.add(m[2])
  let count = 0
  const out = text.replace(
    /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|vi\.(?:mock|doMock|importActual|unmock|doUnmock)\(\s*)(['"])([^'"\n]+)\2/g,
    (whole, lead, q, spec) => {
      const to = named.has(spec) ? fixtureSpecifier(spec) : null
      if (!to) return whole
      count++
      return `${lead}${q}${to}${q}`
    }
  )
  return { text: out, count }
}

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && /\.(ts|tsx|mts)$/.test(e.name))
    .map(e => path.relative(ROOT, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort()
}

function main() {
  const apply = process.argv.includes('--apply')
  const ids = process.argv.slice(2).filter(a => !a.startsWith('--'))
  if (ids.length === 0) {
    console.error('usage: node scripts/codemod/pkg-tests-fixture.mjs <package>… [--apply]')
    process.exit(2)
  }
  for (const id of ids) {
    const files = walk(path.join(ROOT, 'packages', id, 'tests')).filter(f => !LEFT_ALONE.test(f))
    let changed = 0
    for (const rel of files) {
      const abs = path.join(ROOT, rel)
      const { text, count } = rewrite(fs.readFileSync(abs, 'utf8'), rel)
      if (!count) continue
      changed++
      if (apply) fs.writeFileSync(abs, text)
      else console.log(`  ${rel}: ${count}`)
    }
    console.log(
      `${id}: ${changed} of ${files.length} file(s) ${apply ? 'rewritten' : 'to rewrite'}`
    )
  }
}

if (isEntry(import.meta.url)) main()
