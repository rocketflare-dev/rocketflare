/**
 * The kit's own installed plugins, read from this checkout, declare only resources this kit can
 * provision: a claim about the kit's tree, split from the package test
 * `packages/kit-tools/tests/config/plugin-resources.test.ts`.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readPluginResources } from '../../../../../packages/kit-tools/src/provision/internal/plugin-resources'
import {
  pluginSurfaces,
  readManifest,
} from '../../../../../packages/kit-tools/src/repository/internal/manifest.mjs'

describe('readPluginResources', () => {
  it('the kit’s own installed plugins declare only things this kit can provision', () => {
    // Against the REAL checkout: `example-feature` declares nothing today, and the day one of them
    // declares a binding this is what proves the declaration is well formed before a deploy does.
    // Through `readManifest()`, never a literal filename: it is the one place the manifest and its
    // git-ignored sidecar are read, so a plugin installed with `--local` is covered here too.
    const repoRoot = path.resolve(__dirname, '../../../../..')
    const { manifest } = readManifest(repoRoot)
    expect(() => readPluginResources(repoRoot, pluginSurfaces(manifest))).not.toThrow()
  })
})
