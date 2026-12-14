/**
 * The role phase's reading of this checkout's own `.rocketflare.json` `replanted` record.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/replanted.test.ts`, which
 * keeps the record's schema and reader over manifests it writes): this one reads the checkout.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { legacyRoleFromManifest } from '../../../../../packages/kit-tools/src/database/db-roles'
import {
  readKitManifest,
  readReplanted,
} from '../../../../../packages/kit-tools/src/upgrade/release-manifest.mjs'

describe('the role phase reads it from the repository root', () => {
  // This checkout's own record: none in the kit repository or an app made from 1.0, the recorded
  // role in a replanted app (whose gate runs this file once it patches kit-tools).
  it("names this checkout's own: the role its record names, or none", () => {
    const root = path.resolve(import.meta.dirname, '../../../../..')
    const { replanted } = readReplanted(readKitManifest(root))
    expect(legacyRoleFromManifest(root)).toBe(replanted?.legacyRole)
  })
})
