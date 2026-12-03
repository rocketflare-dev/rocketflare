#!/usr/bin/env node
/**
 * Reports over the exact folder layout of the nine packages that move first
 * (docs/plans/hybrid-kit-1-0-phase-b1.md §1.4). The layout itself is data in the package map's
 * sibling, `../lib/kit-layout.mjs`, which the map reads through its one seam (`movedPathOf`);
 * this file only measures it and prints the reviewed tree.
 *
 *   node scripts/codemod/layout.mjs --tree      the reviewed tree (docs/plans/hybrid-kit-1-0-phase-b1-tree.md)
 *   node scripts/codemod/layout.mjs --sizes     modules per folder, with the folders over the limit
 *   node scripts/codemod/layout.mjs --graph     imports between the top-level folders of each package
 *                                               (before the move only: it reads the planner)
 *
 * Once the nine have moved, the files are read back from the reviewed tree and checked against
 * the folders (`movedFiles`), so every report and the tree itself still come from the same data.
 *
 * Kit repository only (`kitOnly`).
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  FOLDER_LIMIT,
  LAYOUT,
  LAYOUT_PACKAGES,
  layoutDestination,
  layoutRule,
  layoutSubpath,
} from '../lib/kit-layout.mjs'
import { entryTier, isMoved } from '../lib/kit-packages.mjs'

export { FOLDER_LIMIT, LAYOUT, LAYOUT_PACKAGES, STANDARD_ROOT_FILES } from '../lib/kit-layout.mjs'
export { layoutDestination, layoutRule, layoutSubpath }

const W = 'apps/web/src'

/**
 * The folder-prefix roots the map placed the nine packages by before the layout: a file's subpath
 * was its path under the longest `from` with `to` put in front (`apps/web/src/api/services/jobs.ts`
 * in kit-core was `./services/jobs`). Kept for one purpose: the "before" column of the reviewed
 * tree and the ledger re-key check (`./rekey-check.mjs`), which map today's keys back to the ones
 * the ledger carried before the layout. Nothing places a file by them.
 */
export const PREFIX_ROOTS = Object.freeze({
  'kit-contracts': [['packages/shared/src/', '']],
  'kit-core': [
    [`${W}/api/`, ''],
    [`${W}/`, ''],
    ['apps/web/tests/mocks/', 'testing/'],
  ],
  'kit-ai': [
    [`${W}/api/`, ''],
    [`${W}/`, ''],
  ],
  'kit-agents': [
    [`${W}/api/`, ''],
    [`${W}/`, ''],
  ],
  'kit-mcp': [
    [`${W}/api/`, ''],
    [`${W}/`, ''],
  ],
  'kit-platform-cloudflare': [
    [`${W}/platform/cloudflare/`, ''],
    [`${W}/api/`, ''],
    ['apps/web/tests/mocks/', 'testing/'],
  ],
  'kit-ui': [[`${W}/ui/`, '']],
  'kit-sdk': [
    [`${W}/plugins/api/`, ''],
    [`${W}/plugins/`, 'plugins/'],
    [`${W}/`, ''],
  ],
  'kit-cli': [['apps/cli/src/', '']],
})

/** The subpath a file of the nine had before the layout (`PREFIX_ROOTS`), or null. */
export function subpathBeforeLayout(id, file) {
  const roots = [...(PREFIX_ROOTS[id] ?? [])].sort((a, b) => b[0].length - a[0].length)
  const root = roots.find(([from]) => file.startsWith(from))
  if (!root) return null
  const rest = `${root[1]}${file.slice(root[0].length)}`
  return layoutSubpath(rest)
}

/** The folder a destination sits in (`''` for the package root). */
export const folderOf = dest => {
  const d = path.posix.dirname(dest)
  return d === '.' ? '' : d
}

/** The top-level folder of a destination (`''` for a root file, its `internal/` and `tables/` included). */
export const areaOf = dest => {
  const top = dest.includes('/') ? dest.split('/')[0] : ''
  return top === 'internal' || top === 'tables' ? '' : top
}

/**
 * Every placement: `files` is `[{ pkg, file, tier, lines }]` (the planner's list, tier `public`,
 * `kit-internal` or `private`). Returns `{ placed: [{ …, dest, subpath, rule }], problems }`,
 * where a problem is a file no rule places, a destination two files share, or a rule that places
 * nothing.
 */
export function placeAll(files, layout = LAYOUT) {
  const placed = []
  const problems = []
  const used = new Map()
  for (const f of files) {
    const tier = f.tier === 'private' ? null : f.tier
    const rule = layoutRule(f.pkg, f.file, layout)
    if (!rule) {
      problems.push(`${f.pkg}: no rule places ${f.file}`)
      continue
    }
    used.set(`${f.pkg}#${rule.index}`, true)
    const dest = layoutDestination(f.pkg, f.file, tier, layout)
    placed.push({ ...f, dest, subpath: layoutSubpath(dest), rule })
  }
  const byDest = new Map()
  for (const p of placed) {
    const k = `${p.pkg}/${p.dest}`
    byDest.set(k, [...(byDest.get(k) ?? []), p.file])
  }
  for (const [k, list] of byDest)
    if (list.length > 1) problems.push(`${list.join(' and ')} both land on ${k}`)
  for (const id of Object.keys(layout)) {
    layout[id].rules.forEach(([from], i) => {
      if (!used.has(`${id}#${i}`)) problems.push(`${id}: rule ${i} (${from}) places no file`)
    })
  }
  return { placed, problems }
}

/** Modules per folder per package: `Map<pkg, Map<folder, count>>`. */
export function folderSizes(placed) {
  const out = new Map()
  for (const p of placed) {
    if (!out.has(p.pkg)) out.set(p.pkg, new Map())
    const m = out.get(p.pkg)
    const f = folderOf(p.dest)
    m.set(f, (m.get(f) ?? 0) + 1)
  }
  return out
}

/**
 * What the limits measure, per package and folder (`internal/` and `tables/` are never measured on
 * their own: they are the tier and the kind speaking, not a choice):
 * - `level`: the modules a reader scans in the folder, its own `internal/` included (the tier is
 *   not a level of the tree);
 * - `subtree`: every file below it, for "a folder of one".
 */
export function folderMeasures(placed) {
  const out = new Map()
  const bump = (pkg, folder, key) => {
    if (!out.has(pkg)) out.set(pkg, new Map())
    const m = out.get(pkg)
    const v = m.get(folder) ?? { level: 0, subtree: 0 }
    v[key]++
    m.set(folder, v)
  }
  for (const p of placed) {
    const parts = folderOf(p.dest).split('/').filter(Boolean)
    const level = parts.at(-1) === 'internal' ? parts.slice(0, -1) : parts
    if (!level.includes('tables')) bump(p.pkg, level.join('/'), 'level')
    // Every ancestor that is a measured folder counts this file in its subtree.
    let acc = []
    for (const s of parts) {
      acc = [...acc, s]
      if (s !== 'internal' && s !== 'tables') bump(p.pkg, acc.join('/'), 'subtree')
    }
    if (parts.length === 0) bump(p.pkg, '', 'subtree')
  }
  return out
}

/**
 * The folders outside the size limits with no listed reason: more than `FOLDER_LIMIT` modules at
 * one level (not in `large`), or one file in the whole folder (not in `single`).
 */
export function unexplainedSizes(placed, layout = LAYOUT) {
  const out = []
  for (const [pkg, m] of folderMeasures(placed)) {
    for (const [folder, { level, subtree }] of m) {
      if (level > FOLDER_LIMIT && !(folder in (layout[pkg].large ?? {}))) {
        out.push(`${pkg}/${folder || '.'}: ${level} modules at one level`)
      }
      if (folder !== '' && subtree === 1 && !(folder in (layout[pkg].single ?? {}))) {
        out.push(`${pkg}/${folder}: 1 file`)
      }
    }
  }
  return out
}

/**
 * Imports between the top-level folders of one package, from the planner's file edges
 * (`{ from, to }` repo paths): `Map<pkg, Map<"a → b", count>>`, self-edges dropped.
 */
export function areaGraph(placed, fileEdges) {
  const where = new Map(placed.map(p => [p.file, p]))
  const out = new Map()
  for (const e of fileEdges) {
    const a = where.get(e.from)
    const b = where.get(e.to)
    if (!a || !b || a.pkg !== b.pkg) continue
    const x = areaOf(a.dest) || '(root)'
    const y = areaOf(b.dest) || '(root)'
    if (x === y) continue
    if (!out.has(a.pkg)) out.set(a.pkg, new Map())
    const m = out.get(a.pkg)
    const k = `${x} → ${y}`
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  return out
}

// ---------------------------------------------------------------- the reviewed tree

/** What a `tables/` folder says: its area's tables, or its area's kit-internal ones. */
const tablesOf = parent => {
  const inner = path.posix.basename(parent) === 'internal'
  const area = inner ? path.posix.dirname(parent) : parent
  const where = area === '.' ? 'the package' : `\`${area}/\``
  return `the ${inner ? 'kit-internal ' : ''}tables of ${where}, one file each`
}

const TIER_WORD = { public: 'public', 'kit-internal': 'kit-internal', private: 'private' }

/**
 * The tree the owner reviews, as Markdown: per package its purpose, the folder map with module
 * counts, every file as `new ← old` with its tier and, for an entry, the import a copy writes;
 * then every public subpath before and after. `before` is the subpath the module had before the
 * layout (`subpathBeforeLayout`).
 */
export function renderTree(placed, { before, layout = LAYOUT }) {
  const lines = []
  const push = (...l) => lines.push(...l)
  const total = placed.length
  const pub = placed.filter(p => p.tier === 'public')
  const internal = placed.filter(p => p.tier === 'kit-internal')
  push(
    '# Kit 1.0, Phase B1: the exact package tree',
    '',
    '<!-- Generated by `node scripts/codemod/layout.mjs --tree` from `scripts/codemod/layout.mjs`. Do not edit by hand. -->',
    '',
    `Every file of the nine packages B1 moves (${total} files: ${pub.length} public modules, ${internal.length} kit-internal, ${total - pub.length - internal.length} private), where it lands under \`packages/<package>/src/\`, and the import a copy writes for each public and kit-internal module. The design is \`hybrid-kit-1-0-phase-b1.md\` §1.4; the data is \`scripts/codemod/layout.mjs\`.`,
    '',
    'Reading it: a path containing `/internal/` is kit-internal (another kit package may import it, an app may not); any other path is public when it shows an import, private when it does not. `tables/` holds one file per table. A job handler sits in its area, named after its job type; a router the app mounts ends in `-router`.',
    ''
  )
  push('## Contents', '')
  for (const id of LAYOUT_PACKAGES) {
    const n = placed.filter(p => p.pkg === id).length
    push(`- [${id}](#${id}) (${n} files)`)
  }
  push('- [Public subpaths, before and after](#public-subpaths-before-and-after)', '')
  for (const id of LAYOUT_PACKAGES) {
    const mine = placed.filter(p => p.pkg === id).sort((a, b) => a.dest.localeCompare(b.dest))
    const sizes = folderSizes(mine).get(id) ?? new Map()
    const def = layout[id]
    push(`## ${id}`, '', def.purpose, '')
    push('| Folder | Modules | What belongs there |', '|---|---:|---|')
    // Every folder, an ancestor holding only folders included (`crypto/` holds only internal/).
    const folders = [
      ...new Set(
        mine.flatMap(p => {
          const parts = folderOf(p.dest).split('/').filter(Boolean)
          return ['', ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))]
        })
      ),
    ]
      .filter(f => f !== '' || mine.some(p => folderOf(p.dest) === ''))
      .sort()
    for (const f of folders) {
      const kind = path.posix.basename(f)
      const parent = kind === 'internal' || kind === 'tables' ? path.posix.dirname(f) : null
      const own = def.folders[f]
      const what =
        own ??
        (kind === 'internal'
          ? `kit-internal modules of ${parent === '.' ? 'the root' : `\`${parent}/\``}`
          : kind === 'tables'
            ? tablesOf(parent)
            : '')
      const reason = def.large?.[f] ?? (sizes.get(f) === 1 ? def.single?.[f] : undefined)
      push(
        `| \`${f === '' ? '.' : `${f}/`}\` | ${sizes.get(f) ?? 0} | ${what}${reason ? ` *Size: ${reason}.*` : ''} |`
      )
    }
    push(
      '',
      '<details><summary>Every file</summary>',
      '',
      '| New path | Old path | Tier | Import |',
      '|---|---|---|---|'
    )
    for (const p of mine) {
      const imp =
        p.tier === 'private'
          ? ''
          : `\`@rocketflare/${id}${p.subpath === '.' ? '' : `/${p.subpath.slice(2)}`}\``
      push(`| \`${p.dest}\` | \`${p.file}\` | ${TIER_WORD[p.tier]} | ${imp} |`)
    }
    push('', '</details>', '')
    const judged = def.rules.filter(r => r[2])
    if (judged.length > 0) {
      push('Placements that are a judgement:', '')
      for (const [from, to, reason] of judged) push(`- \`${from}\` → \`${to || './'}\`: ${reason}.`)
      push('')
    }
  }
  push('## Public subpaths, before and after', '')
  const changed = pub.filter(p => before(p) !== p.subpath)
  push(
    `${pub.length} public modules become ${pub.length} public subpaths (the 1.0 promise). ${changed.length} change; ${pub.length - changed.length} keep today's subpath. Kit-internal modules (${internal.length}) are listed in each package's table above.`,
    ''
  )
  push('| Package | Public modules | Subpath changed | Unchanged |', '|---|---:|---:|---:|')
  for (const id of LAYOUT_PACKAGES) {
    const mine = pub.filter(p => p.pkg === id)
    const ch = mine.filter(p => before(p) !== p.subpath).length
    push(`| ${id} | ${mine.length} | ${ch} | ${mine.length - ch} |`)
  }
  push('')
  for (const id of LAYOUT_PACKAGES) {
    const mine = pub.filter(p => p.pkg === id).sort((a, b) => a.subpath.localeCompare(b.subpath))
    push(`<details><summary>${id}</summary>`, '', '| Before | After |', '|---|---|')
    for (const p of mine) {
      const b = before(p)
      const name = s => `@rocketflare/${id}${s === '.' ? '' : `/${s.slice(2)}`}`
      push(`| \`${name(b)}\` | ${b === p.subpath ? '(same)' : `\`${name(p.subpath)}\``} |`)
    }
    push('', '</details>', '')
  }
  return `${lines.join('\n')}`
}

// ---------------------------------------------------------------- after the move

/** The reviewed tree, repo-relative: the generator's output, committed. */
export const TREE_DOC = 'docs/plans/hybrid-kit-1-0-phase-b1-tree.md'

/** Written into a package's `src/` by the codemod, beside the layout's files (its alone program). */
const WRITTEN_BY_THE_MOVE = new Set(['registry.test-d.ts'])

/**
 * Files added to a moved package after the move, `<package>/<path under src/>`. The reviewed tree
 * is the record of the move and lists none of them; each is placed by the package shape rules
 * (§1.4) and named here, so the check still catches a file nobody accounted for.
 */
export const ADDED_AFTER_THE_MOVE = Object.freeze(
  new Set([
    // kit-ai's chat and knowledge as units of their own, each with its schema slice and relation
    // part, and the AI base unit's slice and part beside the inference context's database view.
    'kit-ai/chat/unit.ts',
    'kit-ai/chat/schema.ts',
    'kit-ai/chat/relations.ts',
    'kit-ai/knowledge/unit.ts',
    'kit-ai/knowledge/schema.ts',
    'kit-ai/knowledge/relations.ts',
    'kit-ai/models/schema.ts',
    'kit-ai/models/relations.ts',
  ])
)

/**
 * The reviewed tree's file rows: `{ pkg, dest, file, tier }` per `| new | old | tier | import |`
 * row under each package's heading, in the tree's order.
 */
export function treeRows(text) {
  const rows = []
  let pkg = null
  for (const line of text.split('\n')) {
    const h = /^## (kit-[a-z-]+)$/.exec(line)
    if (h) pkg = LAYOUT_PACKAGES.includes(h[1]) ? h[1] : null
    const r = /^\| `([^`]+)` \| `([^`]+)` \| (public|kit-internal|private) \|/.exec(line)
    if (r && pkg) rows.push({ pkg, dest: r[1], file: r[2], tier: r[3] })
  }
  return rows
}

const treeOf = root => treeRows(fs.readFileSync(path.join(root, TREE_DOC), 'utf8'))

/**
 * Once the nine have moved, the planner has nothing to place: the files are the reviewed tree's
 * rows, each by its old path, its tier read from the map at the file's place now.
 */
export function movedFiles(root) {
  return treeOf(root).map(r => {
    const at = `packages/${r.pkg}/src/${r.dest}`
    const text = fs.readFileSync(path.join(root, at), { encoding: 'utf8', flag: 'r' })
    return {
      pkg: r.pkg,
      file: r.file,
      tier: entryTier(r.pkg, at) ?? 'private',
      lines: text.split('\n').length,
    }
  })
}

/**
 * What differs between the reviewed tree and the folders after the move: a row whose file is not
 * at its place, a file in a package's `src/` no row names (beyond what the move writes itself),
 * and a row whose tier is not the map's.
 */
export function movedProblems(root) {
  const rows = treeOf(root)
  const problems = []
  const named = new Set(rows.map(r => `${r.pkg}/${r.dest}`))
  for (const r of rows) {
    const at = `packages/${r.pkg}/src/${r.dest}`
    if (!fs.existsSync(path.join(root, at))) {
      problems.push({ file: r.file, error: `not at ${at}` })
    } else if ((entryTier(r.pkg, at) ?? 'private') !== r.tier) {
      problems.push({
        file: r.file,
        error: `the tree says ${r.tier}, the map ${entryTier(r.pkg, at) ?? 'private'}`,
      })
    }
  }
  const walk = rel =>
    fs
      .readdirSync(path.join(root, rel), { withFileTypes: true })
      .flatMap(e => (e.isDirectory() ? walk(`${rel}/${e.name}`) : [`${rel}/${e.name}`]))
  for (const id of LAYOUT_PACKAGES) {
    const src = `packages/${id}/src`
    for (const f of walk(src)) {
      // An area guide (README.md and its CLAUDE.md) is guidance, not a module: the tree lists code.
      if (f.endsWith('.md')) continue
      const dest = f.slice(src.length + 1)
      if (
        !named.has(`${id}/${dest}`) &&
        !WRITTEN_BY_THE_MOVE.has(dest) &&
        !ADDED_AFTER_THE_MOVE.has(`${id}/${dest}`)
      ) {
        problems.push({ file: f, error: 'in no row of the reviewed tree' })
      }
    }
  }
  return problems
}

// ---------------------------------------------------------------- the CLI

const NINE = new Set(LAYOUT_PACKAGES)

/**
 * The planner's file list for the nine packages, with tiers (`./b1.mjs`'s placement step: the
 * boundary lint's classifier over the map's scope), and, with `edges`, its file-level imports.
 */
export async function plannedFiles(root, { edges = false } = {}) {
  if (LAYOUT_PACKAGES.every(id => isMoved(id, root))) {
    if (edges)
      throw new Error('layout: --graph reads the planner, which needs the tree before the move')
    return { files: movedFiles(root), fileEdges: [], problems: movedProblems(root) }
  }
  const { planMove } = await import('./b1.mjs')
  const plan = planMove(root, { placementOnly: !edges })
  const files = plan.moves
    // A companion (type tests, their tsconfigs) moves beside `src/`, outside the layout.
    .filter(m => NINE.has(m.pkg) && m.dest.startsWith(`packages/${m.pkg}/src/`))
    .map(m => ({
      pkg: m.pkg,
      file: m.file,
      tier: entryTier(m.pkg, m.file) ?? 'private',
      lines: m.lines,
    }))
  const fileEdges = edges ? plan.fileEdges.filter(e => e.how !== 'vi.mock') : []
  return { files, fileEdges, problems: plan.problems }
}

async function main(argv) {
  const root = path.resolve(import.meta.dirname, '../..')
  const {
    files,
    fileEdges,
    problems: planProblems,
  } = await plannedFiles(root, {
    edges: argv.includes('--graph'),
  })
  const { placed, problems } = placeAll(files)
  const all = [...planProblems.map(p => `${p.file}: ${p.error}`), ...problems]
  if (argv.includes('--tree')) {
    process.stdout.write(
      `${renderTree(placed, { before: p => subpathBeforeLayout(p.pkg, p.file) })}\n`
    )
    return all.length > 0 ? 1 : 0
  }
  console.log(`${placed.length} files placed in ${LAYOUT_PACKAGES.length} packages.`)
  if (argv.includes('--sizes')) {
    for (const [pkg, m] of folderMeasures(placed)) {
      console.log(
        `\n${pkg}   (modules at one level, internal/ included; files in the whole folder)`
      )
      for (const [f, v] of [...m].sort()) {
        console.log(
          `  ${String(v.level).padStart(3)} ${String(v.subtree).padStart(4)}  ${f || '.'}`
        )
      }
    }
    const odd = unexplainedSizes(placed)
    console.log(
      odd.length
        ? `\nOutside the limits, no reason listed:\n  ${odd.join('\n  ')}`
        : '\nEvery folder is inside the limits or has a listed reason.'
    )
  }
  if (argv.includes('--graph')) {
    for (const [pkg, m] of areaGraph(placed, fileEdges)) {
      console.log(`\n${pkg}: imports between its top-level folders`)
      const areas = [...new Set([...m.keys()].flatMap(k => k.split(' → ')))].sort()
      for (const a of areas) {
        const out = [...m].filter(([k]) => k.startsWith(`${a} → `))
        const inn = [...m].filter(([k]) => k.endsWith(` → ${a}`))
        console.log(
          `  ${a.padEnd(16)} imports ${String(out.length).padStart(2)} folders (${out.reduce((s, [, n]) => s + n, 0)}), imported by ${String(inn.length).padStart(2)} (${inn.reduce((s, [, n]) => s + n, 0)})`
        )
      }
      const pairs = [...m].filter(([k]) => m.has(k.split(' → ').reverse().join(' → ')))
      if (pairs.length > 0) {
        console.log(
          `  two-way: ${[...new Set(pairs.map(([k]) => k.split(' → ').sort().join(' ↔ ')))].join(', ')}`
        )
      }
      if (argv.includes('--edges'))
        for (const [k, n] of [...m].sort()) console.log(`    ${k} (${n})`)
    }
  }
  if (all.length > 0) {
    console.log(`\n${all.length} problem(s):\n  ${all.join('\n  ')}`)
    return 1
  }
  return 0
}

// Not a top-level await: `./b1.mjs` imports this module, so main() runs once it has evaluated.
if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(code => process.exit(code))
}
