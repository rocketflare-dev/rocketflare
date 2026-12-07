#!/usr/bin/env node
/**
 * Which of kit.yml's copy jobs a change reaches. Kit-only (the rename deletes it with `scripts/**`).
 *
 *   node scripts/job-paths.mjs --base <ref> [--head <ref>] [--github-output]
 *
 * Diffs `<base>..<head>` (head default HEAD) against each job's path rule
 * (`scripts/lib/job-paths.mjs`) and prints each verdict and why. `--github-output` also appends
 * `<job>=true|false` per job to `$GITHUB_OUTPUT`, which each job's `if:` reads. A base that will
 * not resolve gives `true` for every job: a job runs rather than being skipped by accident.
 *
 * Exit 0 either way · 2 usage.
 */
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'
import { changedFiles, jobVerdicts, kitOnlyGlobs } from './lib/job-paths.mjs'

export const USAGE =
  'usage: node scripts/job-paths.mjs --base <ref> [--head <ref>] [--github-output]'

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
  if (githubOutput && !process.env.GITHUB_OUTPUT) {
    process.stderr.write('error: --github-output needs $GITHUB_OUTPUT\n')
    return 2
  }
  const changed = changedFiles(base, head, { cwd: REPO_ROOT })
  const verdicts = jobVerdicts(changed, { kitOnly: kitOnlyGlobs(REPO_ROOT) })
  const out = []
  for (const [job, v] of Object.entries(verdicts)) {
    process.stdout.write(`${job}: ${v.run ? 'runs' : 'skipped'} — ${v.reason}\n`)
    out.push(`${job}=${v.run}`)
  }
  process.stdout.write(`(base ${base || '(none)'}, ${changed?.length ?? 'no'} changed file(s))\n`)
  if (githubOutput) appendFileSync(process.env.GITHUB_OUTPUT, `${out.join('\n')}\n`)
  return 0
}

if (isEntry(import.meta.url)) process.exitCode = main(process.argv.slice(2))
