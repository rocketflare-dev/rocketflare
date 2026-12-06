#!/usr/bin/env node
/**
 * Does a change reach kit.yml's `plugins` job? Kit-only (the rename deletes it with `scripts/**`).
 *
 *   node scripts/plugins-job.mjs --base <ref> [--head <ref>] [--github-output]
 *
 * Diffs `<base>..<head>` (head default HEAD) against the one path list
 * (`scripts/lib/plugins-job.mjs`) and prints the verdict and why. `--github-output` also appends
 * `plugins=true|false` to `$GITHUB_OUTPUT`, which the `plugins` job's `if:` reads. A base that
 * will not resolve gives `true`: the job runs rather than being skipped by accident.
 *
 * Exit 0 either way · 2 usage.
 */
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'
import { changedFiles, pluginsJobVerdict } from './lib/plugins-job.mjs'

export const USAGE =
  'usage: node scripts/plugins-job.mjs --base <ref> [--head <ref>] [--github-output]'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function main(argv) {
  let base = null
  let head = 'HEAD'
  let githubOutput = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--base') base = argv[++i] ?? ''
    else if (a === '--head') head = argv[++i] ?? ''
    else if (a === '--github-output') githubOutput = true
    else if (a === '-h' || a === '--help') {
      process.stdout.write(`${USAGE}\n`)
      return 0
    } else {
      process.stderr.write(`error: unknown argument '${a}'\n\n${USAGE}\n`)
      return 2
    }
  }
  if (base === null || !head) {
    process.stderr.write(`error: --base is required\n\n${USAGE}\n`)
    return 2
  }
  const verdict = pluginsJobVerdict(changedFiles(base, head, { cwd: REPO_ROOT }))
  process.stdout.write(
    `plugins job: ${verdict.run ? 'runs' : 'skipped'} — ${verdict.reason} (base ${base || '(none)'})\n`
  )
  if (githubOutput) {
    const file = process.env.GITHUB_OUTPUT
    if (!file) {
      process.stderr.write('error: --github-output needs $GITHUB_OUTPUT\n')
      return 2
    }
    appendFileSync(file, `plugins=${verdict.run}\n`)
  }
  return 0
}

if (isEntry(import.meta.url)) process.exitCode = main(process.argv.slice(2))
