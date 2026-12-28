/**
 * What `runSeed` asks of an app's seed entry (`scripts/seed.ts`). An app's own entry hands only
 * what it has: with the kit's example agents removed, or never there, it names no
 * `exampleAgents`. The `expectTypeOf` lines are checked by `pnpm typecheck`.
 */
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { runSeed, type SeedApp } from '../../src/seed/seed'

describe('runSeed --help', () => {
  const argv = process.argv
  afterEach(() => {
    process.argv = argv
    vi.restoreAllMocks()
  })

  it.each(['--help', '-h'])('%s prints the usage and opens no database', flag => {
    process.argv = ['node', 'seed.ts', flag]
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`exit ${code}`)
    })
    const openDatabase = vi.fn()
    expect(() => runSeed({ openDatabase } as unknown as SeedApp)).toThrow('exit 0')
    expect(log.mock.calls.join()).toMatch(/pnpm seed --demo/)
    expect(openDatabase).not.toHaveBeenCalled()
  })
})

describe('SeedApp', () => {
  it('needs no exampleAgents', () => {
    expectTypeOf<Omit<SeedApp, 'exampleAgents'>>().toExtend<SeedApp>()
  })
})
