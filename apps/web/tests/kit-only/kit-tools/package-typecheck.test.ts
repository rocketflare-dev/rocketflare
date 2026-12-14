/**
 * Every workspace package in this checkout is typechecked on its own by the gate
 * (`allPackageTypecheckProblems`).
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/package-typecheck.test.ts`,
 * which keeps the rule over fixture trees): this one reads the checkout's packages.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { allPackageTypecheckProblems } from '../../../../../packages/kit-tools/src/repository/source-roots.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')

describe('every package in this checkout', () => {
  it('is typechecked on its own by the gate', () => {
    expect(allPackageTypecheckProblems(REPO_ROOT)).toEqual([])
  })
})
