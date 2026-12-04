#!/usr/bin/env node
/**
 * Makes private kit modules kit-internal entries, by the recipe (a module becomes kit-internal by
 * moving into its area's `internal/` folder and being listed in `INTERNAL_ENTRIES`): for each kit
 * key given (`kit-mcp/internal/caller`), `git mv`s the module (and its `.d.mts` twin) to
 * `<area>/internal/<name>` and rewrites every reference to it:
 *
 * - each module specifier that resolves to it, anywhere in the workspace's code (a relative path
 *   recomputed; a package name given the new subpath);
 * - each module specifier and self-built path (`path.resolve(import.meta.dirname, …)`) in the
 *   moved module itself, which now sits one folder deeper;
 * - each mention of its path (`packages/<pkg>/src/<subpath>.<ext>`) or its kit key
 *   (`<pkg>/<subpath>`) in text: comments, guides, guards' lists.
 *
 * History (docs/plans, docs/upgrades), the regenerated ledger and the 0.x upgrader's copies under
 * `scripts/lib/` are left alone. Listing the entry (`INTERNAL_ENTRIES`), `layout.mjs --write` and
 * `pnpm kit:ledger` follow, by hand.
 *
 *   node scripts/codemod/b2-internal.mjs <pkg/subpath>…            the plan
 *   node scripts/codemod/b2-internal.mjs <pkg/subpath>… --apply    does it
 *
 * Kit repository only (`kitOnly`).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { importTarget } from '../../packages/kit-tools/src/repository/kit-files.mjs'
import { selfPathLiterals, specifierLiterals } from './b1.mjs'
import { applyReplacements, relativeSpecifier } from './b1-lib.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const posix = path.posix
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })

const CODE = /\.(?:[cm]?[jt]sx?|d\.mts)$/
const TEXT = /\.(?:[cm]?[jt]sx?|d\.mts|md|json|jsonc|toml|ya?ml|sh|css|html)$/
/** Not rewritten: history, the generated ledger and tree, the 0.x upgrader's copies. */
const UNTOUCHED = [
  /^docs\/plans\//,
  /^docs\/upgrades\//,
  /^docs\/ledger\//,
  /^scripts\/lib\/(?!kit-)[^/]+$/,
  /^scripts\/upgrade\.mjs$/,
  /(^|\/)node_modules\//,
]
const EXT = ['.ts', '.tsx', '.mts', '.mjs']

/** Where `<pkg>/<subpath>` is, and where it goes. */
function moveOf(key) {
  const [pkg, ...rest] = key.split('/')
  const subpath = rest.join('/')
  const base = `packages/${pkg}/src/${subpath}`
  const ext = EXT.find(e => fs.existsSync(path.join(ROOT, base + e)))
  if (!ext) throw new Error(`b2-internal: ${key} names no module`)
  const dir = posix.dirname(subpath)
  const name = posix.basename(subpath)
  const newSub = dir === '.' ? `internal/${name}` : `${dir}/internal/${name}`
  const files = [[base + ext, `packages/${pkg}/src/${newSub}${ext}`]]
  if (ext === '.mjs' && fs.existsSync(path.join(ROOT, `${base}.d.mts`)))
    files.push([`${base}.d.mts`, `packages/${pkg}/src/${newSub}.d.mts`])
  return { key, pkg, subpath, newSub, ext, files }
}

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const moves = args.filter(a => !a.startsWith('--')).map(moveOf)
const fileMoves = new Map(moves.flatMap(m => m.files))
const newPath = f => fileMoves.get(f) ?? f

const tracked = git('ls-files')
  .split('\n')
  .filter(f => f && fs.existsSync(path.join(ROOT, f)) && !UNTOUCHED.some(re => re.test(f)))

const edits = new Map()
const read = f => edits.get(f) ?? fs.readFileSync(path.join(ROOT, f), 'utf8')
const counts = { specifiers: 0, selfPaths: 0, mentions: 0 }

// Module specifiers: every code file, against the tree before the move.
for (const file of tracked.filter(f => CODE.test(f))) {
  const text = read(file)
  let literals
  try {
    literals = specifierLiterals(file, text)
  } catch {
    continue
  }
  const reps = []
  for (const l of literals) {
    const target = importTarget(file, l.value, { repoRoot: ROOT })
    const importerMoves = fileMoves.has(file)
    if (!target || (!fileMoves.has(target) && !importerMoves)) continue
    const to = newPath(target)
    let spec
    const m = /^@rocketflare\/(kit-[a-z-]+)\/(.+)$/.exec(l.value)
    const moved = moves.find(x => x.files.some(([a]) => a === target))
    const importerPkg = /^packages\/(kit-[a-z-]+)\//.exec(file)?.[1] ?? null
    // Another package, or the app's code and tests, name it by package; its own package, and the
    // kit repository's white-box tooling (kit-only tests, scripts), by a relative path.
    const byName =
      moved &&
      ((importerPkg && importerPkg !== moved.pkg) ||
        (!importerPkg &&
          /^apps\/[^/]+\/(?:src|tests)\//.test(file) &&
          !file.includes('/kit-only/')))
    if (byName || (m && moved && !l.value.startsWith('.')))
      spec = `@rocketflare/${moved.pkg}/${moved.newSub}`
    else if (l.value.startsWith('.')) spec = relativeSpecifier(newPath(file), to, l.value)
    else continue
    if (spec !== l.value)
      reps.push({ start: l.start, end: l.end, text: `${text[l.start]}${spec}${text[l.end - 1]}` })
  }
  if (fileMoves.has(file) && !file.endsWith('.d.mts')) {
    let selfs = []
    try {
      selfs = selfPathLiterals(file, text)
    } catch {}
    for (const l of selfs) {
      let rel = posix.relative(posix.dirname(newPath(file)), newPath(l.value)) || '.'
      if (l.url && !rel.startsWith('.')) rel = `./${rel}`
      const was = text.slice(l.start, l.end)
      const now = `${l.quote}${rel}${l.quote}`
      if (was !== now && !reps.some(r => r.start < l.end && l.start < r.end)) {
        reps.push({ start: l.start, end: l.end, text: now })
        counts.selfPaths++
      }
    }
  }
  if (reps.length) {
    counts.specifiers += reps.length
    edits.set(file, applyReplacements(text, reps))
  }
}

// Mentions in text: the path, with or without its extension, and the kit key.
for (const file of tracked.filter(f => TEXT.test(f))) {
  let text = read(file)
  const before = text
  for (const m of moves) {
    const [[from, to]] = m.files
    const fromNoExt = from.slice(0, -m.ext.length)
    const toNoExt = to.slice(0, -m.ext.length)
    text = text.replace(
      new RegExp(
        `${fromNoExt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.d\\.mts|${m.ext.replace('.', '\\.')})?(?![\\w/-])`,
        'g'
      ),
      (_s, ext) => `${toNoExt}${ext ?? ''}`
    )
    // The kit key, and the package-relative path a package's own guide writes.
    const keyRe = new RegExp(
      `(?<![\\w/@.-])${m.pkg}/${m.subpath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-])`,
      'g'
    )
    text = text.replace(keyRe, `${m.pkg}/${m.newSub}`)
    if (file.startsWith(`packages/${m.pkg}/`)) {
      const local = new RegExp(
        `(?<![\\w/.-])src/${m.subpath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.d\\.mts|${m.ext.replace('.', '\\.')})?(?![\\w/-])`,
        'g'
      )
      text = text.replace(local, (_s, ext) => `src/${m.newSub}${ext ?? ''}`)
    }
  }
  if (text !== before) {
    counts.mentions++
    edits.set(file, text)
  }
}

if (!apply) {
  for (const m of moves) for (const [a, b] of m.files) console.log(`${a} -> ${b}`)
  console.log(`${edits.size} files to rewrite`, counts)
  for (const f of [...edits.keys()].sort()) console.log(`  ${f}`)
  process.exit(0)
}

for (const [from, to] of fileMoves) {
  fs.mkdirSync(path.join(ROOT, posix.dirname(to)), { recursive: true })
  git('mv', from, to)
}
for (const [file, text] of edits) fs.writeFileSync(path.join(ROOT, newPath(file)), text)
console.log(`b2-internal: ${fileMoves.size} files moved, ${edits.size} rewritten`, counts)
