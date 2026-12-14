/**
 * `installedCopy` over this checkout's app: its React resolves to an installed copy.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/single-copy.test.ts`, which
 * keeps the single-copy rule over fixture trees and the shared library list): this reads the
 * checkout's `apps/web`.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { installedCopy } from '../../../../../packages/kit-tools/src/repository/source-roots.mjs'

const REPO = path.resolve(import.meta.dirname, '../../../../..')

describe('one copy of each shared library', () => {
  it('finds the app’s React installed', () => {
    expect(installedCopy(path.join(REPO, 'apps/web'), 'react')).toMatch(/node_modules/)
  })
})
