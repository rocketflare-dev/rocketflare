#!/usr/bin/env node
/**
 * `pnpm kit:upgrade`: take this app from the kit release it is on to a later one. A plan by
 * default; `--apply` writes it, then installs, regenerates, verifies and runs the gate.
 *
 *     pnpm kit:upgrade [--to X.Y.Z] [--apply] [--no-gate] [--no-fetch]
 *     pnpm kit:upgrade --held <path> --reason "<one line>" [--resolved [X.Y.Z]]
 *     node packages/kit-tools/bin/upgrade.mjs --verify-release <dir>
 *     node packages/kit-tools/bin/upgrade.mjs --format-written <file…>
 *
 * `--format-written <file…>` finishes an applied upgrade's `format` step when it failed: Biome
 * over those files, then their hashes in `.rocketflare.lock.json` taken again (the resume line
 * an upgrade that stopped there prints).
 *
 * `--held <path> --reason "…" [--resolved [X.Y.Z]]` writes a held package file's record in
 * `.rocketflare.lock.json` (why the app keeps it; with `--resolved`, the release it was resolved
 * against, which the next upgrade merges from): `../src/upgrade/held-record.mjs`. It runs here, on
 * this app's lock, never handed over to a release.
 *
 * `--verify-release <dir>` checks a release tree (a checkout at a tag) against its own
 * `release.json`, as an upgrade checks what it fetched: `pnpm kit:release` names it.
 *
 * The steps, the hand-over to the target release's upgrader (`KIT_UPGRADE_ROOT`) and why an
 * applied upgrade is always undone by git alone: `../src/upgrade/upgrade-run.mjs`. The decisions:
 * `../src/upgrade/upgrade-plan.mjs`. The report: `../src/upgrade/upgrade-report.mjs`.
 *
 * This file and everything it imports use only `node:` modules and relative paths: it runs from
 * the fetched release, which has no `node_modules`.
 *
 * Exit codes: 0 planned, applied or already there · 1 refused or failed · 2 usage.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseHeldArgs, recordHeld } from '../src/upgrade/held-record.mjs'
import { listTree, verifyReleaseTree } from '../src/upgrade/release-tree.mjs'
import { TreeLockBusy, takeTreeLock } from '../src/upgrade/tree-lock.mjs'
import {
  biomeInPlace,
  EXIT,
  formatAndRelock,
  runUpgrade,
  UPGRADE_ROOT_ENV,
} from '../src/upgrade/upgrade-run.mjs'

const TOOLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function ownVersion() {
  try {
    return (
      JSON.parse(readFileSync(path.join(TOOLS_DIR, 'release.json'), 'utf8')).kit?.version ?? null
    )
  } catch {
    return null
  }
}

/** `--verify-release <dir>`: the tree at `dir`'s HEAD against its own release.json. */
function verifyRelease(dir) {
  const listed = listTree(dir, 'HEAD')
  if ('problems' in listed) {
    for (const p of listed.problems) console.error(`  ${p}`)
    return EXIT.refused
  }
  const check = verifyReleaseTree(
    dir,
    listed.entries.map(e => e.path)
  )
  if (check.problems.length) {
    console.error(`✖ ${dir}: the committed tree does not match its release.json`)
    for (const p of check.problems) console.error(`  ${p}`)
    return EXIT.refused
  }
  console.log(
    `✔ release ${check.manifest.kit?.version}: every kit package matches its release.json`
  )
  return EXIT.ok
}

function main(argv) {
  const at = argv.indexOf('--verify-release')
  if (at !== -1) {
    const dir = argv[at + 1]
    if (!dir) {
      console.error('usage: node packages/kit-tools/bin/upgrade.mjs --verify-release <dir>')
      return EXIT.usage
    }
    return verifyRelease(path.resolve(dir))
  }
  if (argv[0] === '--format-written') {
    const files = argv.slice(1)
    if (files.length === 0) {
      console.error('usage: node packages/kit-tools/bin/upgrade.mjs --format-written <file…>')
      return EXIT.usage
    }
    const root = path.resolve(TOOLS_DIR, '..', '..')
    const r = formatAndRelock(root, files, biomeInPlace(root))
    if (r.status !== 0) {
      console.error(`kit:upgrade: the files were not formatted: ${r.error ?? `exit ${r.status}`}`)
      return EXIT.refused
    }
    console.log(
      `✔ ${files.length} file${files.length === 1 ? '' : 's'} formatted, and their hashes taken again in .rocketflare.lock.json`
    )
    return EXIT.ok
  }
  if (argv.includes('--held')) {
    const parsed = parseHeldArgs(argv)
    if ('error' in parsed) {
      console.error(parsed.error)
      return EXIT.usage
    }
    const root = path.resolve(TOOLS_DIR, '..', '..')
    try {
      takeTreeLock(root, `pnpm kit:upgrade ${argv.join(' ')}`)
    } catch (err) {
      if (!(err instanceof TreeLockBusy)) throw err
      console.error(err.message)
      return EXIT.refused
    }
    const r = recordHeld(root, parsed)
    for (const line of r.lines) (r.exitCode === 0 ? console.log : console.error)(line)
    return r.exitCode === 0 ? EXIT.ok : EXIT.refused
  }
  const handedOver = Boolean(process.env[UPGRADE_ROOT_ENV])
  const root = handedOver
    ? path.resolve(process.env[UPGRADE_ROOT_ENV])
    : path.resolve(TOOLS_DIR, '..', '..')
  // Two commands writing one checkout at once are refused; a plan takes no lock. The release this
  // run hands over to is the same run: it inherits the lock.
  if (argv.includes('--apply')) {
    try {
      takeTreeLock(root, `pnpm kit:upgrade ${argv.join(' ')}`)
    } catch (err) {
      if (!(err instanceof TreeLockBusy)) throw err
      console.error(err.message)
      return EXIT.refused
    }
  }
  return runUpgrade({
    root,
    argv,
    self: { version: ownVersion(), toolsDir: TOOLS_DIR },
    handedOver,
  }).exitCode
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (err) {
  console.error(`kit:upgrade: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
  process.exitCode = EXIT.refused
}
