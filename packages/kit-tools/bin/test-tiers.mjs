#!/usr/bin/env node
/**
 * Which kit packages' tests this checkout collects, and the files that must agree with it
 * (`../src/gate/test-tiers.mjs` decides; docs/CONCEPTS.md §13.6, "The gate in an app").
 *
 *   node packages/kit-tools/bin/test-tiers.mjs          print the answer; exit 1 when a tsconfig
 *                                                       `include` or Biome's skip list disagrees
 *   node packages/kit-tools/bin/test-tiers.mjs --write  rewrite those entries from the repository
 *                                                       and its installed packages
 *
 * The written forms follow the kind of repository (the kit typechecks every package's tests; an
 * app none, and Biome skips every package; both typecheck the kit checks, the always tier) and the
 * installed plugin packages.
 * The rename and `plugin add|upgrade|remove` run `--write`.
 */
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  alwaysLines,
  kitChecksInputs,
  testTiers,
  tiersLine,
  writtenFormEdits,
} from '../src/gate/test-tiers.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const USAGE = 'usage: node packages/kit-tools/bin/test-tiers.mjs [--write]'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}
const unknown = args.filter(a => a !== '--write')
if (unknown.length) {
  console.error(`test-tiers: unknown argument ${unknown.join(' ')}\n${USAGE}`)
  process.exit(2)
}

let tiers
try {
  tiers = testTiers(ROOT)
} catch (err) {
  console.error(`✖ ${err.message}`)
  process.exit(1)
}
console.log(tiersLine(tiers))
for (const line of alwaysLines(tiers, { root: ROOT, inputs: await kitChecksInputs(ROOT) })) {
  console.log(line)
}

const edits = writtenFormEdits(ROOT, tiers)
if (edits.length === 0) {
  console.log('✔ the tsconfig includes and Biome’s skip list agree')
  process.exit(0)
}
for (const edit of edits) {
  console.log(`\n${edit.file}`)
  console.log(`  now:  ${edit.now.length ? edit.now.join(', ') : '(none)'}`)
  console.log(`  want: ${edit.want.length ? edit.want.join(', ') : '(none)'}`)
}
if (!args.includes('--write')) {
  console.error('\n✖ these disagree with this checkout: run with --write to rewrite them')
  process.exit(1)
}
for (const edit of edits) writeFileSync(path.join(ROOT, edit.file), edit.text)
console.log(`\n✔ rewrote ${edits.map(e => e.file).join(', ')}`)
