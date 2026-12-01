#!/usr/bin/env node
/**
 * `pnpm kit:boundaries` — the boundary lint over the future kit packages (kit repository only).
 *
 *   pnpm kit:boundaries            check against the baseline: fail on a new violation, on a
 *                                  baseline line that no longer occurs, and on any file not
 *                                  classified exactly once
 *   pnpm kit:boundaries --update   rewrite the baseline from the tree (after fixing edges, or
 *                                  with a reviewed reason for a new one)
 *   pnpm kit:boundaries --report   the work inventory: sizes, edges by pair, top offenders, the
 *                                  split list (--top <n> lengthens the lists)
 *   pnpm kit:boundaries --matrix   the group-by-group import counts alone, legal and illegal (row
 *                                  imports column): what shows whether the order is right
 *   pnpm kit:boundaries --json     the same report as JSON, plus every violation
 *
 * The map is `scripts/lib/kit-packages.mjs`, the rules `scripts/lib/kit-boundaries.mjs`, the
 * baseline `scripts/kit-boundaries-baseline.txt`. The gate runs the same check through
 * `apps/web/tests/kit-only/kit-boundaries.test.ts`.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  analyse,
  BASELINE_FILE,
  buildReport,
  compareBaseline,
  formatBaseline,
  formatMatrix,
  formatReport,
  parseBaseline,
  violationLine,
} from './lib/kit-boundaries.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const USAGE = 'usage: pnpm kit:boundaries [--update | --report [--top <n>] | --matrix | --json]'

function main(argv) {
  const args = new Set(argv)
  if (args.has('-h') || args.has('--help')) {
    console.log(USAGE)
    return 0
  }
  const topAt = argv.indexOf('--top')
  const top = topAt >= 0 ? Number(argv[topAt + 1]) : 25
  const known = new Set(['--update', '--report', '--matrix', '--json', '--top'])
  const unknown = argv.filter(
    (a, i) => a.startsWith('-') && !known.has(a) && argv[i - 1] !== '--top'
  )
  if (unknown.length > 0 || !Number.isInteger(top) || top < 1) {
    console.error(`kit:boundaries: unknown or bad option ${unknown[0] ?? '--top'}\n${USAGE}`)
    return 2
  }

  const result = analyse(ROOT)
  if (args.has('--json')) {
    const report = buildReport(result)
    console.log(
      JSON.stringify({ ...report, violations: result.violations.map(violationLine) }, null, 2)
    )
    return 0
  }
  if (args.has('--matrix')) {
    process.stdout.write(formatMatrix(buildReport(result).matrix))
    return 0
  }
  if (args.has('--report')) {
    process.stdout.write(formatReport(buildReport(result), { top }))
    return 0
  }

  const baselinePath = path.join(ROOT, BASELINE_FILE)
  if (args.has('--update')) {
    fs.writeFileSync(baselinePath, formatBaseline(result.violations))
    console.log(`kit:boundaries: wrote ${BASELINE_FILE} (${result.violations.length} edges)`)
    return problemsExit(result)
  }

  const recorded = fs.existsSync(baselinePath)
    ? parseBaseline(fs.readFileSync(baselinePath, 'utf8'))
    : []
  const { added, fixed } = compareBaseline(result.violations, recorded)
  let failed = problemsExit(result) !== 0
  if (added.length > 0) {
    failed = true
    console.error(`kit:boundaries: ${added.length} new import(s) cross a future package boundary:`)
    for (const line of added) console.error(`  + ${line}`)
    console.error(
      '  Import from an earlier package instead, or move the code (docs/plans/hybrid-kit-1-0.md §6).'
    )
  }
  if (fixed.length > 0) {
    failed = true
    console.error(
      `kit:boundaries: ${fixed.length} baseline line(s) no longer occur — record the fix:`
    )
    for (const line of fixed) console.error(`  - ${line}`)
    console.error('  Run `pnpm kit:boundaries --update` and commit the smaller baseline.')
  }
  if (!failed) {
    console.log(
      `kit:boundaries: ok — ${result.files.length} files classified, ${result.violations.length} known violations (baseline)`
    )
  }
  return failed ? 1 : 0
}

function problemsExit(result) {
  if (result.problems.length === 0) return 0
  console.error(`kit:boundaries: ${result.problems.length} file(s) not classified exactly once:`)
  for (const p of result.problems) {
    console.error(`  ${p.file}: ${p.error}${p.claims.length ? ` (${p.claims.join(', ')})` : ''}`)
  }
  console.error('  Place each in scripts/lib/kit-packages.mjs.')
  return 1
}

process.exitCode = main(process.argv.slice(2))
