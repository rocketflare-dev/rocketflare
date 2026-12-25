#!/usr/bin/env node
/**
 * `pnpm kit:upgrade`: take this app from the kit release it is on to a later one. A plan by
 * default; `--apply` writes it, then installs, regenerates, verifies and runs the gate.
 *
 *     pnpm kit:upgrade [--to X.Y.Z] [--base <commit>] [--own <path>] [--apply] [--no-gate] [--no-fetch]
 *     node packages/kit-tools/bin/upgrade.mjs --verify-release <dir>
 *     node packages/kit-tools/bin/upgrade.mjs --format-written <file…>
 *
 * `--format-written <file…>` finishes an applied upgrade's `format` step when it failed: Biome
 * over those files (the resume line an upgrade that stopped there prints).
 *
 * `--held`, `--reason` and `--resolved` wrote a held file's record in the lock of a 1.0–1.5 app.
 * This release keeps no record: a conflict is resolved in the file, during the upgrade. They are
 * refused with that said, never handed over.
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
import { listTree, verifyReleaseTree } from '../src/upgrade/release-tree.mjs'
import { TreeLockBusy, takeTreeLock } from '../src/upgrade/tree-lock.mjs'
import {
  biomeInPlace,
  EXIT,
  formatWrittenFiles,
  runUpgrade,
  UPGRADE_ROOT_ENV,
} from '../src/upgrade/upgrade-run.mjs'

const TOOLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The flags of the 1.0–1.5 held records, refused (`HELD_REFUSAL`). */
const HELD_FLAGS = ['--held', '--reason', '--resolved']
const HELD_REFUSAL =
  'this release has no held records: resolve the conflict in the file; the upgrade is done when `pnpm gate` passes'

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
    const r = formatWrittenFiles(root, files, biomeInPlace(root))
    if (r.status !== 0) {
      console.error(`kit:upgrade: the files were not formatted: ${r.error ?? `exit ${r.status}`}`)
      return EXIT.refused
    }
    console.log(`✔ ${files.length} file${files.length === 1 ? '' : 's'} formatted`)
    return EXIT.ok
  }
  if (argv.some(a => HELD_FLAGS.some(f => a === f || a.startsWith(`${f}=`)))) {
    console.error(`kit:upgrade: refused: ${HELD_REFUSAL}`)
    return EXIT.usage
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
