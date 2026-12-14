/**
 * What `runSeed` asks of an app's seed entry (`scripts/seed.ts`). An app's own entry hands only
 * what it has: with the kit's example agents removed, or never there, it names no
 * `exampleAgents`. The `expectTypeOf` lines are checked by `pnpm typecheck`.
 */
import { describe, expectTypeOf, it } from 'vitest'
import type { SeedApp } from '../../src/seed/seed'

describe('SeedApp', () => {
  it('needs no exampleAgents', () => {
    expectTypeOf<Omit<SeedApp, 'exampleAgents'>>().toExtend<SeedApp>()
  })
})
