#!/usr/bin/env node
/**
 * `pnpm kit:verify`: which package files differ from the release this app was born or last
 * upgraded from? The kit's (`packages/kit-*`) against `packages/kit-tools/release.json`, each
 * installed plugin's (`packages/plugin-*`) against its own `release.json`, whose hash the lock
 * records. It reports: an edited file is the app's to keep, and `pnpm kit:upgrade` merges it. A
 * held file (the lock's `held`: a merge that conflicted) is listed apart. A plugin package the app
 * wrote itself is reported and not checked. Offline; no git needed (a folder walk stands in).
 *
 *     node packages/kit-tools/bin/verify.mjs            the report: each differing file and its package
 *     node packages/kit-tools/bin/verify.mjs --json     the same as JSON, for an agent or a runner
 *     node packages/kit-tools/bin/verify.mjs --strict   exit 1 on any difference (the kit
 *                                                        repository's gate: a stale release.json)
 *     node packages/kit-tools/bin/verify.mjs --save     when clean, rewrite the lock's package half
 *
 * `--root <dir>` checks another tree (tests and tools); `--walk` lists files without git.
 * The checks and the formats: `src/upgrade/verify-lib.mjs`, `src/upgrade/release-manifest.mjs`.
 *
 * Exit codes: 0 clean or differences reported · 1 differences under `--strict` · 2 cannot verify
 * (no readable manifest or lock, a newer format, line endings git rewrote) or a usage error.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXIT, renderReport, saveLock, verifyTree } from '../src/upgrade/verify-lib.mjs'

const USAGE = `usage: pnpm kit:verify [--json] [--strict] [--save] [--walk] [--root <dir>]

  pnpm kit:verify            which package files differ from the release (edited, held)?
  pnpm kit:verify --json     the report as JSON
  pnpm kit:verify --strict   exit 1 on any difference (the kit repository's gate)
  pnpm kit:verify --save     when clean, record the packages in .rocketflare.lock.json

exit: 0 clean or reported · 1 differences under --strict · 2 cannot verify`

function parseArgs(argv) {
  const args = { json: false, save: false, strict: false, walk: false, root: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--json') args.json = true
    else if (arg === '--save') args.save = true
    else if (arg === '--strict') args.strict = true
    else if (arg === '--walk') args.walk = true
    else if (arg === '--root' && argv[i + 1]) {
      args.root = path.resolve(argv[i + 1])
      i += 1
    } else return { error: `unknown argument '${arg}'` }
  }
  return args
}

function main(argv) {
  const args = parseArgs(argv)
  if ('help' in args) {
    console.log(USAGE)
    return 0
  }
  if ('error' in args) {
    console.error(`kit:verify: ${args.error}\n\n${USAGE}`)
    return EXIT.cannotVerify
  }
  const root = args.root ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
  const report = verifyTree(root, {
    strict: args.strict,
    ...(args.walk ? { lister: 'walk' } : {}),
  })
  if (args.json) console.log(JSON.stringify(report, null, 2))
  else (report.exitCode === EXIT.clean ? console.log : console.error)(renderReport(report))
  if (args.save) {
    const saved = saveLock(root, report)
    if ('error' in saved) {
      console.error(`kit:verify --save: not written, ${saved.error}.`)
      return report.exitCode === EXIT.clean ? EXIT.differences : report.exitCode
    }
    if (!args.json) console.log(`kit:verify --save: wrote ${saved.written}.`)
  }
  return report.exitCode
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (err) {
  console.error(`kit:verify: cannot verify. ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = EXIT.cannotVerify
}
