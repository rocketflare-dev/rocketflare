#!/usr/bin/env node
/**
 * Reports over the exact folder layout of the twelve kit packages
 * (docs/plans/hybrid-kit-1-0-phase-b1.md §1.4; kit-tools, kit-testkit and kit-evals in
 * docs/plans/hybrid-kit-1-0-phase-b2.md §1.2–1.4). The layout itself is data in the package map's
 * sibling, `../lib/kit-layout.mjs`, which the map reads through its one seam (`movedPathOf`);
 * this file only measures it and prints the reviewed tree.
 *
 *   node scripts/codemod/layout.mjs --tree      the reviewed tree (docs/plans/hybrid-kit-1-0-phase-b1-tree.md)
 *   node scripts/codemod/layout.mjs --write     write what the layout and the lists decide: the
 *                                               reviewed tree and the packages' `exports`
 *   node scripts/codemod/layout.mjs --sizes     modules per folder, with the folders over the limit
 *   node scripts/codemod/layout.mjs --graph     imports between the top-level folders of each package
 *                                               (before the move only: it reads the planner)
 *
 * Once a package has moved, its files are read from its folder and each is traced back
 * to its 0.x path through the rules (`layoutOrigin`), or to `LAYOUT[id].added` (`movedFiles`), so
 * a module moved later is one rule edit and `--write`, never a hand edit of the tree.
 *
 * Kit repository only (`kitOnly`).
 */

import fs from 'node:fs'
import path from 'node:path'
import { isEntry } from '../../packages/kit-tools/src/repository/repo-paths.mjs'
import {
  FOLDER_LIMIT,
  LAYOUT,
  LAYOUT_PACKAGES,
  layoutDestination,
  layoutOrigin,
  layoutRule,
  layoutSubpath,
} from '../lib/kit-layout.mjs'
import { entryTier, expectedExports, isMoved, packageFolder } from '../lib/kit-packages.mjs'

export { FOLDER_LIMIT, LAYOUT, LAYOUT_PACKAGES, STANDARD_ROOT_FILES } from '../lib/kit-layout.mjs'
export { layoutDestination, layoutOrigin, layoutRule, layoutSubpath }

const W = 'apps/web/src'

/**
 * The folder-prefix roots the map placed the packages by before the layout: a file's subpath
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
  // The last three were placed by these folder roots until their own layout (Phase B2).
  'kit-tools': [
    ['scripts/', ''],
    ['apps/web/scripts/', 'web/'],
  ],
  'kit-testkit': [
    ['apps/web/tests/kit/', ''],
    ['apps/web/tests/', ''],
  ],
  'kit-evals': [['apps/evals/kit/', '']],
})

/** The subpath a file of a package had before the layout (`PREFIX_ROOTS`), or null. */
export function subpathBeforeLayout(id, file) {
  if (file === null) return null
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
 * nothing. A module made after the move has no 0.x path (`file: null`) and is placed where it is
 * (`dest`), by its `added` entry.
 */
export function placeAll(files, layout = LAYOUT) {
  const placed = []
  const problems = []
  const used = new Map()
  for (const f of files) {
    if (f.file === null) {
      const reason = layout[f.pkg]?.added?.[f.dest]
      if (reason === undefined)
        problems.push(`${f.pkg}: ${f.dest} has no 0.x path and is not added`)
      const rule = { index: -1, from: null, to: f.dest, reason }
      placed.push({ ...f, subpath: layoutSubpath(f.dest), rule })
      continue
    }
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
 * layout (`subpathBeforeLayout`), in `beforePackage` (the package it was in then: its own, unless
 * it crossed from another since, `LAYOUT[id].crossed`).
 */
export const packageBeforeLayout = (p, layout = LAYOUT) => layout[p.pkg]?.crossed?.[p.dest] ?? p.pkg

export function renderTree(placed, { before, beforePackage = p => p.pkg, layout = LAYOUT }) {
  const lines = []
  const push = (...l) => lines.push(...l)
  const total = placed.length
  const pub = placed.filter(p => p.tier === 'public')
  const internal = placed.filter(p => p.tier === 'kit-internal')
  push(
    '# Kit 1.0: the exact package tree',
    '',
    '<!-- Generated by `node scripts/codemod/layout.mjs --tree` from `scripts/codemod/layout.mjs`. Do not edit by hand. -->',
    '',
    `Every source file of the twelve kit packages (${total} files: ${pub.length} public modules, ${internal.length} kit-internal, ${total - pub.length - internal.length} private), where it lands under \`packages/<package>/src/\`, and the import a copy writes for each public and kit-internal module; kit-tools' commands, beside \`src/\` in \`bin/\`, are listed under it. The design is \`hybrid-kit-1-0-phase-b1.md\` §1.4 (the first nine) and \`hybrid-kit-1-0-phase-b2.md\` §1.2–1.4 (kit-tools, kit-testkit, kit-evals); the data is \`scripts/lib/kit-layout.mjs\`.`,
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
      const old = p.file === null ? '(added)' : `\`${p.file}\``
      push(`| \`${p.dest}\` | ${old} | ${TIER_WORD[p.tier]} | ${imp} |`)
    }
    push('', '</details>', '')
    const judged = def.rules.filter(r => r[2])
    if (judged.length > 0) {
      push('Placements that are a judgement:', '')
      for (const [from, to, reason] of judged) push(`- \`${from}\` → \`${to || './'}\`: ${reason}.`)
      push('')
    }
    const beside = Object.entries(def.beside ?? {})
    if (beside.length > 0) {
      push(
        'Beside `src/`: the commands, each at its fixed path, run by path (no import, no tier):',
        '',
        '| New path | Old path |',
        '|---|---|'
      )
      for (const [from, to] of beside.sort(([, a], [, b]) => a.localeCompare(b)))
        push(`| \`${to}\` | \`${from}\` |`)
      push('')
    }
    const added = Object.entries(def.added ?? {})
    if (added.length > 0) {
      push('Added after the move (no 0.x path):', '')
      for (const [dest, reason] of added) push(`- \`${dest}\`: ${reason}.`)
      push('')
    }
  }
  push('## Public subpaths, before and after', '')
  const isNew = p => before(p) === null
  const same = p => before(p) === p.subpath && beforePackage(p) === p.pkg
  const changed = pub.filter(p => !isNew(p) && !same(p))
  const made = pub.filter(isNew)
  push(
    `${pub.length} public modules become ${pub.length} public subpaths (the 1.0 promise). ${changed.length} change; ${pub.length - changed.length - made.length} keep today's subpath${made.length > 0 ? `; ${made.length} had none (added after the move)` : ''}. Kit-internal modules (${internal.length}) are listed in each package's table above.`,
    ''
  )
  push('| Package | Public modules | Subpath changed | Unchanged |', '|---|---:|---:|---:|')
  for (const id of LAYOUT_PACKAGES) {
    const mine = pub.filter(p => p.pkg === id)
    const ch = mine.filter(p => !isNew(p) && !same(p)).length
    const nw = mine.filter(isNew).length
    push(
      `| ${id} | ${mine.length} | ${ch} | ${mine.length - ch - nw}${nw > 0 ? ` (+${nw} new)` : ''} |`
    )
  }
  push('')
  for (const id of LAYOUT_PACKAGES) {
    const mine = pub.filter(p => p.pkg === id).sort((a, b) => a.subpath.localeCompare(b.subpath))
    push(`<details><summary>${id}</summary>`, '', '| Before | After |', '|---|---|')
    for (const p of mine) {
      const b = before(p)
      const name = (pkg, s) => `@rocketflare/${pkg}${s === '.' ? '' : `/${s.slice(2)}`}`
      const was = b === null ? '(added)' : `\`${name(beforePackage(p), b)}\``
      push(`| ${was} | ${same(p) ? '(same)' : `\`${name(id, p.subpath)}\``} |`)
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
 * The reviewed tree's file rows: `{ pkg, dest, file, tier }` per `| new | old | tier | import |`
 * row under each package's heading, in the tree's order; `file` is null for a module added after
 * the move.
 */
export function treeRows(text) {
  const rows = []
  let pkg = null
  for (const line of text.split('\n')) {
    const h = /^## (kit-[a-z-]+)$/.exec(line)
    if (h) pkg = LAYOUT_PACKAGES.includes(h[1]) ? h[1] : null
    const r = /^\| `([^`]+)` \| (?:`([^`]+)`|\(added\)) \| (public|kit-internal|private) \|/.exec(
      line
    )
    if (r && pkg) rows.push({ pkg, dest: r[1], file: r[2] ?? null, tier: r[3] })
  }
  return rows
}

const treeOf = root => treeRows(fs.readFileSync(path.join(root, TREE_DOC), 'utf8'))

/** Every module file under package `id`'s `src/`: not an area guide, not what the move wrote. */
function packageModules(root, id) {
  const src = `packages/${id}/src`
  const walk = rel =>
    fs
      .readdirSync(path.join(root, rel), { withFileTypes: true })
      .flatMap(e => (e.isDirectory() ? walk(`${rel}/${e.name}`) : [`${rel}/${e.name}`]))
  return (
    walk(src)
      // An area guide (README.md and its CLAUDE.md) is guidance, not a module: the tree lists code.
      .filter(f => !f.endsWith('.md'))
      .map(f => f.slice(src.length + 1))
      .filter(dest => !WRITTEN_BY_THE_MOVE.has(dest))
      .sort()
  )
}

/**
 * Once a package has moved, the files are the packages' folders: each module with its tier read
 * from the map at its place, and its 0.x path traced back through the rules (`layoutOrigin`), or
 * `file: null` when `LAYOUT[id].added` lists it. A module the rules cannot trace, traces to two
 * 0.x paths, or that the map's tier would put elsewhere is a problem; so is an `added` entry with
 * no file.
 */
function movedPlan(root, packages = LAYOUT_PACKAGES, layout = LAYOUT) {
  const files = []
  const problems = []
  // The 0.x paths that existed: the reviewed tree's old column, history a later move never edits.
  const known = new Set(treeOf(root).flatMap(r => (r.file === null ? [] : [r.file])))
  for (const id of packages) {
    const added = layout[id].added ?? {}
    const here = packageModules(root, id)
    for (const dest of here) {
      const at = `packages/${id}/src/${dest}`
      const tier = entryTier(id, at) ?? 'private'
      const lines = fs.readFileSync(path.join(root, at), 'utf8').split('\n').length
      let origin
      try {
        origin = layoutOrigin(id, dest, known, layout)
      } catch (e) {
        problems.push({ file: at, error: e.message })
        continue
      }
      if (dest in added) {
        if (origin !== null)
          problems.push({ file: at, error: `listed as added, but a rule places ${origin} here` })
        files.push({ pkg: id, file: null, dest, tier, lines })
      } else if (origin !== null) {
        const want = layoutDestination(id, origin, tier === 'private' ? null : tier, layout)
        if (want !== dest) {
          problems.push({ file: at, error: `the map says ${tier}, which places it at ${want}` })
        }
        files.push({ pkg: id, file: origin, dest, tier, lines })
      } else {
        problems.push({
          file: at,
          error: `no rule places a 0.x path here: point its rule's \`to\` here, or list it in LAYOUT['${id}'].added`,
        })
      }
    }
    for (const dest of Object.keys(added)) {
      if (!here.includes(dest))
        problems.push({
          file: `packages/${id}/src/${dest}`,
          error: 'listed as added, but no such file',
        })
    }
  }
  return { files, problems }
}

/** After the move: the planner's file list, read from the packages' folders. */
export const movedFiles = root =>
  movedPlan(
    root,
    LAYOUT_PACKAGES.filter(id => isMoved(id, root))
  ).files

/** After the move: what the rules, the lists and the folders disagree on. */
export const movedProblems = root =>
  movedPlan(
    root,
    LAYOUT_PACKAGES.filter(id => isMoved(id, root))
  ).problems

// ---------------------------------------------------------------- the CLI

const LAID = new Set(LAYOUT_PACKAGES)

/**
 * The planner's file list for the twelve packages, with tiers (`./b1.mjs`'s placement step: the
 * boundary lint's classifier over the map's scope), and, with `edges`, its file-level imports.
 */
export async function plannedFiles(root, { edges = false } = {}) {
  const moved = LAYOUT_PACKAGES.filter(id => isMoved(id, root))
  const done = movedPlan(root, moved)
  if (moved.length === LAYOUT_PACKAGES.length) {
    if (edges)
      throw new Error('layout: --graph reads the planner, which needs the tree before the move')
    return { files: done.files, fileEdges: [], problems: done.problems }
  }
  // Some packages still to move: theirs from the planner, the moved ones' from their folders.
  const { planMove } = await import('./b1.mjs')
  const plan = planMove(root, { placementOnly: !edges })
  const files = plan.moves
    // A companion (type tests, their tsconfigs) or a command moves beside `src/`, outside it.
    .filter(m => LAID.has(m.pkg) && m.dest.startsWith(`packages/${m.pkg}/src/`))
    .map(m => ({
      pkg: m.pkg,
      file: m.file,
      tier: entryTier(m.pkg, m.file) ?? 'private',
      lines: m.lines,
    }))
  const fileEdges = edges ? plan.fileEdges.filter(e => e.how !== 'vi.mock') : []
  return {
    files: [...done.files, ...files],
    fileEdges,
    problems: [...done.problems, ...plan.problems],
  }
}

/**
 * What `--write` writes, as `{ outputs: [[file, text]], problems }` with each file relative to
 * `root`: the reviewed tree and every moved package's `package.json` with `exports` as the lists
 * decide (`expectedExports`, in the order `exportsDrift` reads it). Nothing is written; with a
 * problem the outputs are empty. `pnpm kit:regen` runs it first.
 */
export async function layoutOutputs(root) {
  const { files, problems: planProblems } = await plannedFiles(root)
  const { placed, problems: placeProblems } = placeAll(files)
  const problems = [...planProblems.map(p => `${p.file}: ${p.error}`), ...placeProblems]
  if (problems.length > 0) return { outputs: [], problems }
  const outputs = [[TREE_DOC, `${renderTree(placed, treeLabels)}\n`]]
  for (const id of LAYOUT_PACKAGES.filter(i => isMoved(i, root))) {
    const file = path.join(packageFolder(id), 'package.json')
    const manifest = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
    manifest.exports = expectedExports(id, { repoRoot: root })
    outputs.push([file.split(path.sep).join('/'), `${JSON.stringify(manifest, null, 2)}\n`])
  }
  return { outputs, problems }
}

const treeLabels = {
  before: p => subpathBeforeLayout(packageBeforeLayout(p), p.file),
  beforePackage: p => packageBeforeLayout(p),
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
    process.stdout.write(`${renderTree(placed, treeLabels)}\n`)
    return all.length > 0 ? 1 : 0
  }
  if (argv.includes('--write')) {
    const { outputs, problems: refused } = await layoutOutputs(root)
    if (refused.length > 0) {
      console.error(
        `layout: nothing written, ${refused.length} problem(s):\n  ${refused.join('\n  ')}`
      )
      return 1
    }
    for (const [file, text] of outputs) fs.writeFileSync(path.join(root, file), text)
    console.log(`Wrote ${TREE_DOC} and the exports of the moved packages.`)
    return 0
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
if (isEntry(import.meta.url)) {
  main(process.argv.slice(2)).then(code => process.exit(code))
}
