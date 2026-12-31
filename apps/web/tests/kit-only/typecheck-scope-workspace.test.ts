/**
 * The gate's typecheck scope (`packages/kit-tools/src/gate/typecheck-scope.mjs`) over the real
 * workspace, as an app that changed nothing, or one package, would decide it. The rule's own cases:
 * `packages/kit-tools/tests/config/typecheck-scope.test.ts`.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  typecheckPackages,
  typecheckScope,
  WORKSPACE_TYPECHECK,
} from '../../../../packages/kit-tools/src/gate/typecheck-scope.mjs'

const packages = typecheckPackages(path.resolve(__dirname, '../../../..'))
const kit = packages.map(p => p.dir).filter(d => d.startsWith('packages/kit-'))
const checked = (...changed: string[]) => {
  const unchanged = kit.filter(d => !changed.includes(d))
  const { skip } = typecheckScope({
    kitRepository: false,
    script: WORKSPACE_TYPECHECK,
    unchanged,
    packages,
  })
  return kit.filter(d => !skip.includes(d))
}

describe('the typecheck scope over the kit’s own packages', () => {
  it('leaves every kit package out of an app that changed none', () => {
    expect(kit.length).toBeGreaterThan(10)
    expect(checked()).toEqual([])
  })

  it('checks everything over kit-contracts, and not the packages below a changed kit-ui', () => {
    expect(checked('packages/kit-contracts')).toEqual(kit)
    const ui = checked('packages/kit-ui')
    expect(ui).toContain('packages/kit-sdk')
    expect(ui).not.toContain('packages/kit-core')
  })

  it('counts a dev dependency a package’s source imports', () => {
    expect(checked('packages/kit-testkit')).toContain('packages/kit-examples')
  })
})
