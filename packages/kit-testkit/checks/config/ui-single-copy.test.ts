/**
 * One copy of each library the app and its UI packages share (`UI_SHARED_LIBRARIES`, kit-tools'
 * `repository/source-roots`): for every workspace package that declares one, it resolves from the
 * package's folder to the same installed folder as from the app's, and a UI package declares it as
 * a peer. The rule itself, over fixture trees, is kit-tools' test
 * (`packages/kit-tools/tests/config/single-copy.test.ts`).
 *
 * A kit check (the always tier), and an opinion: a second copy splits a context only when a library
 * `resolve.dedupe` does not name holds state, so in an app it is a `⚠ [kit-check] ui-single-copy`
 * line; the kit fails on it.
 */
import path from 'node:path'
import { singleCopyProblems } from '@rocketflare/kit-tools/repository/source-roots'
import { describe, expect, it } from 'vitest'
import { kitChoice } from '../../src/fixtures/kit-checks'
import { WEB_ROOT } from '../../src/fixtures/source-files'

describe('one copy of each shared library', () => {
  it('holds in this checkout', () => {
    expect(
      kitChoice('ui-single-copy', singleCopyProblems(path.resolve(WEB_ROOT, '../..')))
    ).toEqual([])
  })
})
