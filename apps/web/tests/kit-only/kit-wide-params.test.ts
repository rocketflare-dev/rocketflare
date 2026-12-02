/**
 * The wide-parameter measure (`scripts/lib/kit-wide-params.mjs`, reported by
 * `pnpm kit:boundaries`): what it counts, on fixtures, and that this checkout has no function
 * taking the app's whole `Database` or `AppConfig` but the named carriers, each still there.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CARRIERS,
  compareCarriers,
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

describe('the named carriers', () => {
  const fn = (file: string, name: string) => ({ file, name, line: 1, group: 'kit-tools' })

  it('fail a function not in the list, and an entry no function matches', () => {
    const functions = {
      Database: [fn('a.ts', 'hands'), fn('a.ts', 'unretyped')],
      AppConfig: [fn('b.ts', 'hands')],
    }
    const carriers = [
      { type: 'Database' as const, file: 'a.ts', name: 'hands' },
      { type: 'Database' as const, file: 'b.ts', name: 'hands' },
      { type: 'AppConfig' as const, file: 'c.ts', name: 'gone' },
    ]
    expect(
      compareCarriers(functions, carriers).map(p => `${p.problem} ${p.type} ${p.file}#${p.name}`)
    ).toEqual([
      'unjustified Database a.ts#unretyped',
      'unjustified AppConfig b.ts#hands',
      'stale Database b.ts#hands',
      'stale AppConfig c.ts#gone',
    ])
  })

  it('hold this checkout to them: no other wide parameter, and every entry still matches', () => {
    const { functions } = measureWideParams(REPO_ROOT)
    expect(compareCarriers(functions), 'see CARRIERS in scripts/lib/kit-wide-params.mjs').toEqual(
      []
    )
    for (const c of CARRIERS) expect(c.reason.length, `${c.file}#${c.name}`).toBeGreaterThan(40)
    expect(new Set(CARRIERS.map(c => `${c.type} ${c.file}#${c.name}`)).size).toBe(CARRIERS.length)
  })
})
