/**
 * `readManifest()` and `hostKitVersion` over this checkout's own `.rocketflare.json` and root
 * `package.json`: claims about the kit's tree, split from the package test
 * `packages/kit-tools/tests/config/manifest-lib.test.ts`, which proves both over temporary trees.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hostKitVersion,
  MANIFEST_FILE,
  readManifest,
  SIDECAR_FILE,
} from '../../../../../packages/kit-tools/src/repository/internal/manifest.mjs'
import { KIT } from '../../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'

describe('readManifest', () => {
  it('reads this repository, and agrees with the committed file about which it is', () => {
    const { manifest, isKit, sidecar, manifestPath, sidecarPath } = readManifest()
    // Not `toBe(true)`: in an adopted copy the honest answer is `false`. What must hold in both
    // is that `isKit` is the `app === null` question and nothing else — a renamed app failing the kit's own identity assertion is a red gate on day one.
    expect(isKit).toBe(manifest?.app == null)
    // The provenance names the KIT even in a copy: the rename deliberately leaves this file alone.
    expect(manifest?.kit.name).toBe(KIT.slug)
    expect(manifestPath.endsWith(MANIFEST_FILE)).toBe(true)
    expect(sidecarPath.endsWith(SIDECAR_FILE)).toBe(true)
    // The sidecar is git-ignored, so a developer's checkout may legitimately have one; what must
    // hold either way is that `isKit` reads the COMMITTED file, never the merged view.
    expect(sidecar === null || typeof sidecar === 'object').toBe(true)
  })
})

describe('hostKitVersion', () => {
  it('answers from readManifest for this checkout', () => {
    const read = readManifest()
    const pkg = JSON.parse(
      readFileSync(path.resolve(__dirname, '../../../../../package.json'), 'utf8')
    )
    const expected = read.isKit ? pkg.version : read.manifest?.kit.version
    expect(hostKitVersion(read, pkg.version)).toBe(expected)
  })
})
