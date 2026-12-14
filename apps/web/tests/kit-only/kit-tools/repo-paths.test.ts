/**
 * The containment rule (`manifestPathProblems`) over the plugin surfaces this checkout's
 * `.rocketflare.json` records: each one passes.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/repo-paths.test.ts`, which
 * keeps the rule over paths it writes): this one reads the checkout's manifest.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { manifestPathProblems } from '../../../../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import {
  pluginSurfaces,
  readManifest,
} from '../../../../../packages/kit-tools/src/repository/internal/manifest.mjs'

describe('manifestPathProblems', () => {
  it('accepts the surfaces this repository records', () => {
    const { manifest } = readManifest(path.resolve(__dirname, '../../../../..'))
    for (const surface of pluginSurfaces(manifest)) {
      expect(manifestPathProblems(surface, surface.id)).toEqual([])
    }
  })
})
