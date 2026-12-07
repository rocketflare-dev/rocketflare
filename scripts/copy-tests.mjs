#!/usr/bin/env node
/**
 * The test list one of kit.yml's copy jobs runs, for `TEST_FILES_FROM`. Kit-only (the rename
 * deletes it, which is why a job writes its list BEFORE it renames the checkout).
 *
 *   node scripts/copy-tests.mjs <job> [--exclude <glob>]… [--count]
 *
 * Prints the list (`scripts/lib/copy-tests.mjs` declares it): each glob with why, then the files a
 * rule or an extra adds. `--count` prints how many of the kit's test files it selects instead.
 * `--exclude <glob>` drops every line and file the glob matches: plugin-ci.yml and
 * plugin-matrix.yml run the `plugins` list on a kit clone whose `apps/web/tests/kit-only/` they
 * delete first (a copy has none), and a line naming a deleted file would fail the run.
 *
 * Exit 0 · 2 usage.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { globToRegExp } from '../packages/kit-tools/src/gate/gate-changed.mjs'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'
import { COPY_TESTS, copyTestSelection, webTestFiles } from './lib/copy-tests.mjs'

export const USAGE = `usage: node scripts/copy-tests.mjs <${Object.keys(COPY_TESTS).join('|')}> [--exclude <glob>]… [--count]`

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function main(argv) {
  if (argv.includes('-h') || argv.includes('--help')) {
    process.stdout.write(`${USAGE}\n`)
    return 0
  }
  let count = false
  const excludes = []
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--count') count = true
    else if (a === '--exclude') {
      const glob = argv[++i]
      if (!glob) {
        process.stderr.write(`error: --exclude needs a glob\n\n${USAGE}\n`)
        return 2
      }
      excludes.push(globToRegExp(glob))
    } else if (a.startsWith('-')) {
      process.stderr.write(`error: unknown option '${a}'\n\n${USAGE}\n`)
      return 2
    } else positional.push(a)
  }
  const [job, ...rest] = positional
  if (!job || rest.length || !(job in COPY_TESTS)) {
    process.stderr.write(`error: name one job\n\n${USAGE}\n`)
    return 2
  }
  const kept = f => !excludes.some(re => re.test(f))
  const all = webTestFiles(REPO_ROOT)
  const selection = copyTestSelection(job, REPO_ROOT, all)
  const lines = selection.lines.filter(kept)
  const files = selection.files.filter(kept)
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
