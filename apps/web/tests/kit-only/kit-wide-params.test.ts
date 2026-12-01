/**
 * The wide-parameter measure (`scripts/lib/kit-wide-params.mjs`, reported by
 * `pnpm kit:boundaries`): what it counts, on fixtures, and that this checkout sits exactly at its
 * ceilings (a ceiling may only fall, and a fall is recorded in the same commit).
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CEILINGS,
  compareCeilings,
  measureWideParams,
  wideFunctions,
} from '../../../../scripts/lib/kit-wide-params.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

const names = (text: string) => wideFunctions('x.ts', text).map(f => `${f.name}:${f.types}`)

describe('wideFunctions', () => {
  it('counts each function with a body whose parameters name a wide type, once', () => {
    const text = `
      import type { Database } from '@/db/client'
      import type { AppConfig as Cfg } from '@/kit-config/registry'
      export function a(db: Database, other: Database) {}
      export const b = async ({ db }: { db: Database }) => {}
      const c = function (cfg: Pick<Cfg, 'APP_ENV'>) {}
      class K { constructor(private db: Database) {} m(x: number, cfg?: Cfg | null) {} }
      export function d(db: Database, cfg: Cfg) {}
    `
    expect(names(text)).toEqual([
      'a:Database',
      'b:Database',
      'c:AppConfig',
      'constructor:Database',
      'm:AppConfig',
      'd:AppConfig,Database',
    ])
  })

  it('counts a wide type named inline by an import type, with no import line', () => {
    const text = `
      export function e(db: import('@/db/client').Database) {}
      export const f = (cfg: Pick<import('@/kit-config/registry').AppConfig, 'APP_ENV'>) => {}
      export function g(db: import('@/db/client').KitDatabase) {}
    `
    expect(names(text)).toEqual(['e:Database', 'f:AppConfig'])
  })

  it('does not count signatures, carriers, narrow views, or a name the file declares itself', () => {
    const text = `
      import type { Database } from '@/db/client'
      import type { KitDatabase } from '@/db/client'
      interface Hooks { onEnded(db: Database): Promise<void> }
      type Hook = (db: Database) => void
      export declare function overload(db: Database): void
      interface Ctx { db: Database }
      export function narrow(db: KitDatabase, ctx: Ctx) {}
      export function returns(): Database { return null as never }
    `
    expect(names(text)).toEqual([])
    const shadowed = `
      import type { AppConfig } from 'elsewhere'
      type AppConfig = { a: 1 }
      export function f(cfg: AppConfig) {}
    `
    expect(names(shadowed)).toEqual([])
  })
})

describe('the ceilings', () => {
  it('fail a package above or below its ceiling', () => {
    const counts = {
      Database: { 'kit-core': 3, 'kit-ai': 1 },
      AppConfig: { 'kit-core': 0 },
    }
    const ceilings = { Database: { 'kit-core': 3, 'kit-ai': 0 }, AppConfig: { 'kit-core': 2 } }
    expect(compareCeilings(counts, ceilings)).toEqual([
      { type: 'Database', group: 'kit-ai', count: 1, ceiling: 0, problem: 'over' },
      { type: 'AppConfig', group: 'kit-core', count: 0, ceiling: 2, problem: 'under' },
    ])
  })

  it('hold this checkout exactly at its ceilings', () => {
    const { counts } = measureWideParams(REPO_ROOT)
    expect(compareCeilings(counts), 'lower CEILINGS in scripts/lib/kit-wide-params.mjs').toEqual([])
    expect(Object.keys(CEILINGS)).toEqual(['Database', 'AppConfig'])
  })
})
