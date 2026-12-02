/**
 * The host-pair measure (`scripts/lib/kit-host-pairs.mjs`, reported by `pnpm kit:boundaries`):
 * what it counts, on fixtures, and that this checkout has no kit function taking the units and the
 * contracts as two parameters but the next slice's ceiling, and no route handing them apart.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  comparePairs,
  measureHostPairs,
  measurePairSites,
  PAIR_CEILINGS,
  pairFunctions,
  pairSites,
} from '../../../../scripts/lib/kit-host-pairs.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

const names = (text: string) =>
  pairFunctions('x.ts', text).map(f => `${f.name}${f.exported ? ':exported' : ''}`)

describe('pairFunctions', () => {
  it('counts a function taking the units and the contracts as two parameters, by name or type', () => {
    const text = `
      export function a(db: Db, units: readonly CoreUnit[], contracts: KitContracts) {}
      export const b = async (list: readonly CoreUnit[], c: KitContractsSlice<'features'>) => {}
      function c(units: Units, contracts = defaults) {}
      class K { m(xs: readonly Unit[], fc: FeatureContracts, id: string) {} }
    `
    expect(names(text)).toEqual(['a:exported', 'b:exported', 'c', 'm'])
  })

  it('does not count one host, one list alone, or a destructured pair', () => {
    const text = `
      export function a(db: Db, host: HostSlice<'features'>, id: string) {}
      export function b(units: readonly CoreUnit[], id: string) {}
      export function c(contracts: KitContractsSlice<'agents'>) {}
      export function d({ units, contracts }: { units: U; contracts: C }) {}
      export function e(unit: CoreUnit, contracts: KitContracts) {}
    `
    expect(names(text)).toEqual([])
  })

  it('marks an export by statement as exported, and a nested function as not', () => {
    const text = `
      function a(units: U, contracts: C) { const inner = (units: U, contracts: C) => 0 }
      export { a }
    `
    expect(names(text)).toEqual(['a:exported', 'inner'])
  })
})

describe('pairSites', () => {
  it('finds unitsOf(c) beside contractsOf(c) in a call or an object, not hostOf(c)', () => {
    const text = `
      f(db, unitsOf(c), contractsOf(c))
      g({ db, units: unitsOf(c), contracts: contractsOf(c) })
      h({ db, ...hostOf(c) })
      i(unitsOf(c), other)
    `
    expect(pairSites('x.ts', text)).toEqual([
      { line: 2, kind: 'call' },
      { line: 3, kind: 'object' },
    ])
  })
})

describe('comparePairs', () => {
  const counts = { a: 0, b: 0 }
  const fn = (group: string, name: string) => ({ file: `${group}.ts`, name, group, line: 1 })

  it('fails a pair in a package with no ceiling, unless named', () => {
    const functions = [fn('a', 'x'), fn('a', 'y')]
    const problems = comparePairs(
      { counts, functions },
      { exceptions: [{ file: 'a.ts', name: 'y' }], ceilings: {} }
    )
    expect(problems.map(p => `${p.problem} ${p.name}`)).toEqual(['unjustified x'])
  })

  it('holds a ceiling exactly: above fails, below asks to lower it', () => {
    const over = comparePairs(
      { counts, functions: [fn('b', 'x'), fn('b', 'y')] },
      { exceptions: [], ceilings: { b: 1 } }
    )
    expect(over.map(p => p.problem)).toEqual(['over-ceiling'])
    const under = comparePairs({ counts, functions: [] }, { exceptions: [], ceilings: { b: 1 } })
    expect(under.map(p => p.problem)).toEqual(['stale-ceiling'])
    expect(
      comparePairs({ counts, functions: [fn('b', 'x')] }, { exceptions: [], ceilings: { b: 1 } })
    ).toEqual([])
  })

  it('fails a ceiling left in place at zero', () => {
    const zero = comparePairs({ counts, functions: [] }, { exceptions: [], ceilings: { b: 0 } })
    expect(zero.map(p => p.problem)).toEqual(['stale-ceiling'])
  })

  it('fails an exception that matches no function', () => {
    const problems = comparePairs(
      { counts, functions: [] },
      { exceptions: [{ file: 'a.ts', name: 'gone' }], ceilings: {} }
    )
    expect(problems.map(p => `${p.problem} ${p.name}`)).toEqual(['stale gone'])
  })
})

describe('this checkout', () => {
  it('has no function taking the units and the contracts apart, and no ceiling left', () => {
    const measure = measureHostPairs(REPO_ROOT)
    expect(measure.functions).toEqual([])
    expect(comparePairs(measure), 'see PAIR_CEILINGS in scripts/lib/kit-host-pairs.mjs').toEqual([])
    expect(PAIR_CEILINGS).toEqual({})
  })

  it('has no file handing unitsOf(c) beside contractsOf(c)', () => {
    expect(measurePairSites(REPO_ROOT)).toEqual([])
  })
})
