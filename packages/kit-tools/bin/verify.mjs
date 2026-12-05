#!/usr/bin/env node
/**
 * `pnpm kit:verify`: is every sealed package byte for byte what its release shipped? The kit's
 * (`packages/kit-*`) against `packages/kit-tools/release.json`, each installed plugin's
 * (`packages/plugin-*`) against its own `release.json`, whose hash the lock records. A plugin
 * package the app wrote itself is reported and not checked. Offline; no git needed (a folder walk
 * stands in).
 *
 *     node packages/kit-tools/bin/verify.mjs            the report: each differing file, its
 *                                                        package, and the ways out
 *     node packages/kit-tools/bin/verify.mjs --json     the same as JSON, for an agent or a runner
 *     node packages/kit-tools/bin/verify.mjs --save     when clean, rewrite the lock's package half
 *                                                        (`kit:own` and the upgrader run it)
 *
 * `--root <dir>` checks another tree (tests and tools); `--walk` lists files without git.
 * The checks and the formats: `src/upgrade/verify-lib.mjs`, `src/upgrade/release-manifest.mjs`.
 *
 * Exit codes: 0 clean · 1 differences · 2 cannot verify (no readable manifest, a newer format,
 * line endings git rewrote) or a usage error.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXIT, renderReport, saveLock, verifyTree } from '../src/upgrade/verify-lib.mjs'

const USAGE = `usage: pnpm kit:verify [--json] [--save] [--walk] [--root <dir>]

  pnpm kit:verify          is every sealed package what the release shipped?
  pnpm kit:verify --json   the report as JSON
  pnpm kit:verify --save   when clean, record the packages in .rocketflare.lock.json

exit: 0 clean · 1 differences · 2 cannot verify`

function parseArgs(argv) {
  const args = { json: false, save: false, walk: false, root: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--json') args.json = true
    else if (arg === '--save') args.save = true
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
  const report = verifyTree(root, args.walk ? { lister: 'walk' } : {})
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
