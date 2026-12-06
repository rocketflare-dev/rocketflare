#!/usr/bin/env node
/**
 * The test list one of kit.yml's copy jobs runs, for `TEST_FILES_FROM`. Kit-only (the rename
 * deletes it, which is why a job writes its list BEFORE it renames the checkout).
 *
 *   node scripts/copy-tests.mjs <job> [--count]
 *
 * Prints the list (`scripts/lib/copy-tests.mjs` declares it): each glob with why, then the files a
 * rule or an extra adds. `--count` prints how many of the kit's test files it selects instead.
 *
 * Exit 0 · 2 usage.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'
import { COPY_TESTS, copyTestSelection, webTestFiles } from './lib/copy-tests.mjs'

export const USAGE = `usage: node scripts/copy-tests.mjs <${Object.keys(COPY_TESTS).join('|')}> [--count]`

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function main(argv) {
  const count = argv.includes('--count')
  const [job, ...rest] = argv.filter(a => a !== '--count')
  if (argv.includes('-h') || argv.includes('--help')) {
    process.stdout.write(`${USAGE}\n`)
    return 0
  }
  if (!job || rest.length || !(job in COPY_TESTS)) {
    process.stderr.write(`error: name one job\n\n${USAGE}\n`)
    return 2
  }
  const all = webTestFiles(REPO_ROOT)
  const { lines, files } = copyTestSelection(job, REPO_ROOT, all)
  if (count) {
    process.stdout.write(`${job}: ${files.length} of the kit's ${all.length} web test files\n`)
    return 0
  }
  const spec = COPY_TESTS[job]
  const why = new Map([
    ...spec.globs.map(g => [g.glob, g.why]),
    ...spec.extra.map(e => [e.file, e.why]),
  ])
  const out = [`# kit.yml job ${job}: the tests it runs (scripts/lib/copy-tests.mjs)`]
  for (const line of lines) out.push(why.has(line) ? `${line}  # ${why.get(line)}` : line)
  process.stdout.write(`${out.join('\n')}\n`)
  return 0
}

if (isEntry(import.meta.url)) process.exitCode = main(process.argv.slice(2))
