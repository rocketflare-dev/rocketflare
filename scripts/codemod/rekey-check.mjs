#!/usr/bin/env node
/**
 * The ledger re-key check: the ledgers this checkout carries are the ledgers at `<ref>` with every
 * row's key mapped from the subpath its module had before the layout to the subpath it has now,
 * and nothing else changed. Each old row must map to exactly one new row with the same value
 * (kind, tier, hash, refs, deprecation), no row may be added, dropped or merged, and the plugin
 * entries' ledger (keyed by what a plugin writes, not by subpath) must be identical.
 *
 *   node scripts/codemod/rekey-check.mjs [--ref <git ref>] [--packages a,b] [--json]
 *
 * The key map comes from the map itself: for every entry of the nine packages the layout places,
 * its file's subpath before the layout (`subpathBeforeLayout`, the folder-prefix roots) → its
 * subpath now (`packageEntries`); the other packages' subpaths are unchanged. A module whose old
 * subpath two entries claim is a merge and fails.
 *
 * Exit 0 when the ledgers are the re-keyed ones, 1 when not. Kit repository only (`kitOnly`).
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { isEntry } from '../../packages/kit-tools/src/repository/repo-paths.mjs'
import { LAYOUT_PACKAGES } from '../lib/kit-layout.mjs'
import { KIT_PACKAGES, packageEntries } from '../lib/kit-packages.mjs'
import { movedFiles, subpathBeforeLayout } from './layout.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')
/** Where an old ref holds its ledgers: `docs/ledger` before kit 1.6. */
const LEDGER_DIR = 'docs/ledger'
/** Where this checkout holds its ledgers (kit 1.6: beside the kit tooling). */
const CURRENT_LEDGER_DIR = 'packages/kit-tools/ledger'

/**
 * `old key → new key` per package (`<pkg>/<subpath>`), and the problems building it. Only
 * `packages` are re-keyed (default: every package the layout places); the rest keep their keys.
 * A file of a moved package is traced to its 0.x path first (`movedFiles`).
 */
export function keyMap(repoRoot = REPO_ROOT, packages = LAYOUT_PACKAGES) {
  const map = new Map()
  const problems = []
  const origins = new Map(
    movedFiles(repoRoot)
      .filter(f => f.file !== null && f.dest !== undefined)
      .map(f => [`packages/${f.pkg}/src/${f.dest}`, f.file])
  )
  for (const { id } of KIT_PACKAGES) {
    for (const e of packageEntries(id, { repoRoot })) {
      const before = packages.includes(id)
        ? subpathBeforeLayout(id, origins.get(e.file) ?? e.file)
        : e.subpath
      if (before === null) {
        problems.push(`${id}: ${e.file} had no subpath before the layout`)
        continue
      }
      const from = `${id}/${before}`
      const to = `${id}/${e.subpath}`
      if (map.has(from)) problems.push(`${from}: two modules claim it (${map.get(from)}, ${to})`)
      else map.set(from, to)
    }
  }
  return { map, problems }
}

/** The ledger file `name` at `ref`, parsed, or null when it is not there. */
function ledgerAt(ref, name, repoRoot) {
  try {
    const text = execFileSync('git', ['show', `${ref}:${LEDGER_DIR}/${name}`], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return JSON.parse(text)
  } catch {
    return null
  }
}

const readLedger = (name, repoRoot) =>
  JSON.parse(fs.readFileSync(path.join(repoRoot, CURRENT_LEDGER_DIR, name), 'utf8'))

/** A row key's module part: `kit-core/./org/members#listMembers` → `kit-core/./org/members`. */
const moduleOf = key => key.slice(0, key.lastIndexOf('#'))
const nameOf = key => key.slice(key.lastIndexOf('#'))

/**
 * Old rows against new ones, through `map`: `{ oldRows, newRows, mapped, renamed, changed,
 * dropped, added, merged }`, the last five lists of keys (`changed` as `old → new`).
 */
export function compareLedgers(oldRows, newRows, map) {
  const out = {
    oldRows: 0,
    newRows: Object.keys(newRows).length,
    mapped: 0,
    renamed: 0,
    changed: [],
    dropped: [],
    added: [],
    merged: [],
  }
  const images = new Map()
  for (const [key, value] of Object.entries(oldRows)) {
    out.oldRows++
    const mod = moduleOf(key)
    const target = `${map.get(mod) ?? mod}${nameOf(key)}`
    if (images.has(target)) {
      out.merged.push(`${images.get(target)} and ${key} → ${target}`)
      continue
    }
    images.set(target, key)
    if (!(target in newRows)) {
      out.dropped.push(`${key} → ${target}`)
      continue
    }
    if (JSON.stringify(newRows[target]) !== JSON.stringify(value)) {
      out.changed.push(`${key} → ${target}`)
      continue
    }
    out.mapped++
    if (target !== key) out.renamed++
  }
  for (const key of Object.keys(newRows)) if (!images.has(key)) out.added.push(key)
  return out
}

function main(argv) {
  const val = f => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : null)
  const ref = val('--ref') ?? 'kit/1.0-phase-b'
  const { map, problems } = keyMap(REPO_ROOT, val('--packages')?.split(',') ?? LAYOUT_PACKAGES)
  const names = fs
    .readdirSync(path.join(REPO_ROOT, CURRENT_LEDGER_DIR))
    .filter(f => f.endsWith('.json'))
  const report = []
  let ok = problems.length === 0
  for (const name of names.sort()) {
    const old = ledgerAt(ref, name, REPO_ROOT)
    if (!old) {
      report.push({ file: name, error: `not at ${ref}` })
      ok = false
      continue
    }
    const now = readLedger(name, REPO_ROOT)
    const r = compareLedgers(old.rows, now.rows, map)
    const { rows: _o, ...oldHead } = old
    const { rows: _n, ...newHead } = now
    const head = JSON.stringify(oldHead) === JSON.stringify(newHead)
    const clean =
      head && r.changed.length + r.dropped.length + r.added.length + r.merged.length === 0
    if (!clean) ok = false
    report.push({ file: name, head, ...r })
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ref, modules: map.size, problems, report }, null, 1))
    return ok ? 0 : 1
  }
  const renamedModules = [...map].filter(([a, b]) => a !== b).length
  console.log(
    `rekey-check: ${map.size} modules in the key map, ${renamedModules} with a new subpath; against ${ref}`
  )
  for (const p of problems) console.log(`  key map: ${p}`)
  let tot = { old: 0, now: 0, mapped: 0, renamed: 0 }
  for (const r of report) {
    if (r.error) {
      console.log(`  ${r.file}: ${r.error}`)
      continue
    }
    tot = {
      old: tot.old + r.oldRows,
      now: tot.now + r.newRows,
      mapped: tot.mapped + r.mapped,
      renamed: tot.renamed + r.renamed,
    }
    const bad = r.changed.length + r.dropped.length + r.added.length + r.merged.length
    console.log(
      `  ${r.file.padEnd(30)} ${String(r.oldRows).padStart(5)} old ${String(r.newRows).padStart(5)} new ${String(r.mapped).padStart(5)} equal (${r.renamed} re-keyed)${bad || !r.head ? `  changed ${r.changed.length}, dropped ${r.dropped.length}, added ${r.added.length}, merged ${r.merged.length}${r.head ? '' : ', header differs'}` : ''}`
    )
    for (const [what, list] of [
      ['changed', r.changed],
      ['dropped', r.dropped],
      ['added', r.added],
      ['merged', r.merged],
    ]) {
      for (const k of list.slice(0, 5)) console.log(`      ${what}: ${k}`)
      if (list.length > 5) console.log(`      … ${list.length - 5} more ${what}`)
    }
  }
  console.log(
    `rekey-check: ${tot.old} old rows, ${tot.now} new rows, ${tot.mapped} equal through the key map (${tot.renamed} re-keyed): ${ok ? 'ok' : 'DIFFERENT'}`
  )
  return ok ? 0 : 1
}

if (isEntry(import.meta.url)) process.exit(main(process.argv.slice(2)))
