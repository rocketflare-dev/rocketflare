#!/usr/bin/env node
/**
 * Write the release manifest, `packages/kit-tools/release.json`: every file of every sealed
 * package as this tree holds it, with the third-party versions each was tested with.
 *
 *     pnpm kit:manifest            write it (commit it with the change that made it stale)
 *     pnpm kit:manifest --check    exit 1 when it is out of date, write nothing (Kit checks CI)
 *
 * Kit repository only (`kitOnly`): a copy never writes the manifest, it receives it with each
 * release. `pnpm kit:release` writes it after stamping the version. The format, the hash rule and
 * which files count: `packages/kit-tools/src/upgrade/release-manifest.mjs`. `pnpm kit:verify` in
 * this repository holds the tree to the committed manifest, so a stale one fails the gate too.
 *
 * Exit codes: 0 ok · 1 out of date (`--check`) · 2 error.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isKitRepository } from '../packages/kit-tools/src/repository/kit-repository.mjs'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'
import {
  buildReleaseManifest,
  formatReleaseManifest,
  RELEASE_MANIFEST,
} from '../packages/kit-tools/src/upgrade/release-manifest.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The manifest this tree should have, as bytes, and whether the committed one equals it. */
export function releaseManifestState(root = REPO_ROOT) {
  const next = formatReleaseManifest(buildReleaseManifest(root))
  const file = path.join(root, RELEASE_MANIFEST)
  const current = existsSync(file) ? readFileSync(file, 'utf8') : null
  return { next, current, fresh: next === current }
}

/** Write the manifest when it changed; `{ written }`. */
export function writeReleaseManifest(root = REPO_ROOT) {
  const { next, fresh } = releaseManifestState(root)
  if (!fresh) writeFileSync(path.join(root, RELEASE_MANIFEST), next)
  return { written: !fresh }
}

function main(argv) {
  if (!isKitRepository(REPO_ROOT)) {
    console.error('kit:manifest: this is not the kit repository; a copy receives the manifest.')
    return 2
  }
  if (argv.includes('--check')) {
    const { fresh, current } = releaseManifestState()
    if (fresh) {
      console.log(`${RELEASE_MANIFEST} is up to date`)
      return 0
    }
    console.error(
      `${RELEASE_MANIFEST} is ${current === null ? 'missing' : 'out of date'}: run \`pnpm kit:manifest\` and commit it. \`pnpm kit:verify\` names the files that changed.`
    )
    return 1
  }
  const { written } = writeReleaseManifest()
  console.log(written ? `wrote ${RELEASE_MANIFEST}` : `${RELEASE_MANIFEST} is up to date`)
  return 0
}

if (isEntry(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (err) {
    console.error(`kit:manifest: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 2
  }
}
