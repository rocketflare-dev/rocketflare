#!/usr/bin/env node
/**
 * `pnpm kit:thin-pages` — the thin-pages measure over the kit's example pages (kit repository
 * only; docs/plans/hybrid-kit-1-0.md §8.2).
 *
 *   pnpm kit:thin-pages            check against the baseline: fail on a new reason a page is fat,
 *                                  and on a recorded line that no longer occurs
 *   pnpm kit:thin-pages --update   rewrite the baseline from the tree (after thinning a page)
 *   pnpm kit:thin-pages --report   every page file, FAT or thin, with each reason's evidence
 *   pnpm kit:thin-pages --json     the same as JSON
 *
 * Rules: `scripts/lib/kit-thin-pages.mjs`. Baseline: `scripts/kit-thin-pages-baseline.txt`. The
 * gate runs the same check through `apps/web/tests/kit-only/kit-thin-pages.test.ts`.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  analysePages,
  BASELINE_FILE,
  compareBaseline,
  formatBaseline,
  formatReport,
  parseBaseline,
} from './lib/kit-thin-pages.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const USAGE = 'usage: pnpm kit:thin-pages [--update | --report | --json]'

function main(argv) {
  const args = new Set(argv)
  if (args.has('-h') || args.has('--help')) {
    console.log(USAGE)
    return 0
  }
  const unknown = argv.filter(a => !['--update', '--report', '--json'].includes(a))
  if (unknown.length > 0) {
    console.error(`kit:thin-pages: unknown option ${unknown[0]}\n${USAGE}`)
    return 2
  }
  const pages = analysePages(ROOT)
  if (args.has('--json')) {
    console.log(JSON.stringify(pages, null, 2))
    return 0
  }
  if (args.has('--report')) {
    process.stdout.write(formatReport(pages))
    return 0
  }
  const file = path.join(ROOT, BASELINE_FILE)
  if (args.has('--update')) {
    fs.writeFileSync(file, formatBaseline(pages))
    const lines = parseBaseline(fs.readFileSync(file, 'utf8')).length
    console.log(`kit:thin-pages: wrote ${BASELINE_FILE} (${lines} lines)`)
    return 0
  }
  const recorded = fs.existsSync(file) ? parseBaseline(fs.readFileSync(file, 'utf8')) : []
  const { added, fixed } = compareBaseline(pages, recorded)
  const fat = pages.filter(p => p.reasons.length > 0).length
  if (added.length === 0 && fixed.length === 0) {
    console.log(`kit:thin-pages: ok — ${fat} of ${pages.length} page files still fat (baseline)`)
    return 0
  }
  for (const l of added) console.error(`new: ${l}`)
  for (const l of fixed) console.error(`gone: ${l}`)
  if (added.length > 0) {
    console.error(
      '\nA page gained work a block should do: move it into ui/hooks, ui/lib or ui/components ' +
        '(`--report` shows the evidence).'
    )
  }
  if (fixed.length > 0) console.error('\nA page got thinner: run `pnpm kit:thin-pages --update`.')
  return 1
}

process.exitCode = main(process.argv.slice(2))
