#!/usr/bin/env node
/**
 * The kit's public surface against what its consumers import (decision 9 of the 1.0 plan: the
 * public API is the measured used set plus `DELIBERATE_PUBLIC`). Kit repository only.
 *
 *   node scripts/kit-used-set.mjs [--plugins <dir>]… [--json] [--check]
 *
 * `--plugins` names a plugin's directory or a directory of plugins (a checkout of the plugins
 * repository's `plugins/`): give every published plugin, or a module only a plugin imports reads
 * as unused. Prints, per package, the public entries, how many are used, the deliberate ones, and
 * two lists that need a decision: public entries nothing uses and the deliberate list does not
 * name (demote them, or add a reason), and modules a consumer imports that are not public.
 *
 * `--check` exits 1 when either list is not empty, or a deliberate key names no public entry.
 * Exit 0 otherwise · 2 usage.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareUsedSet, consumerGroups, usedSet } from './lib/kit-used-set.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const USAGE = 'usage: node scripts/kit-used-set.mjs [--plugins <dir>]… [--json] [--check]'

function main(argv) {
  const plugins = []
  let json = false
  let check = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--plugins' && argv[i + 1]) plugins.push(argv[++i])
    else if (a === '--json') json = true
    else if (a === '--check') check = true
    else {
      process.stderr.write(`${USAGE}\n`)
      return 2
    }
  }
  const groups = consumerGroups(REPO_ROOT, plugins)
  const uses = usedSet(groups)
  const report = compareUsedSet(uses)
  if (json) {
    const plain = JSON.parse(
      JSON.stringify(uses, (_k, v) =>
        v instanceof Set ? [...v].map(f => path.relative(REPO_ROOT, f)).sort() : v
      )
    )
    process.stdout.write(
      `${JSON.stringify({ groups: Object.keys(groups), report, uses: plain }, null, 2)}\n`
    )
  } else {
    process.stdout.write(`consumers: ${Object.keys(groups).join(', ')}\n\n`)
    const pad = (s, n) => String(s).padEnd(n)
    process.stdout.write(
      `${pad('package', 26)}${pad('public', 8)}${pad('used', 8)}${pad('deliberate', 12)}unused\n`
    )
    for (const [pkg, r] of Object.entries(report))
      process.stdout.write(
        `${pad(pkg, 26)}${pad(r.public.length, 8)}${pad(r.used.length, 8)}${pad(r.deliberate.length, 12)}${r.unused.length}\n`
      )
    for (const [pkg, r] of Object.entries(report)) {
      for (const s of r.unused)
        process.stdout.write(
          `\nunused: ${pkg} ${s} — demote it, or give a reason in DELIBERATE_PUBLIC`
        )
      for (const n of r.notPublic)
        process.stdout.write(
          `\nnot public: ${pkg} ${n.subpath} (${n.tier}) imported by ${n.groups.join(', ')}`
        )
      for (const k of r.staleDeliberate)
        process.stdout.write(`\nstale: DELIBERATE_PUBLIC['${pkg}']['${k}'] names no public entry`)
    }
    process.stdout.write('\n')
  }
  const problems = Object.values(report).some(
    r => r.unused.length > 0 || r.notPublic.length > 0 || r.staleDeliberate.length > 0
  )
  return check && problems ? 1 : 0
}

process.exitCode = main(process.argv.slice(2))
