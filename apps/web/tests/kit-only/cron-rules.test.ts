/**
 * The cron rules `pnpm plugin` applies: hourly or slower by default, sub-hourly allowed with a
 * warning that it costs money (a sub-hourly trigger that touches Postgres keeps the Neon compute awake), and a plugin's stale cron comes out of both
 * tomls on upgrade or removal unless another unit or the kit still runs a task on it. The
 * end-to-end half is in `plugin-host-seams.test.ts`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  droppedCrons,
  isSubHourlyCron,
  KIT_CRONS,
  kitCronsIn,
  manifestCrons,
  pruneCrons,
  subHourlyCronProblem,
} from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import { parseToml } from '../../../../packages/kit-tools/src/repository/internal/toml-lite.mjs'
import { withoutAddedCrons } from './added-plugins'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const TOMLS = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']
// A toml as the kit ships it: the crons a plugin installed on top (kit.yml's CI plugins) added are left out.
const read = (rel: string) => {
  const text = readFileSync(path.join(REPO_ROOT, rel), 'utf8')
  return TOMLS.includes(rel) ? withoutAddedCrons(text) : text
}
const tomlCrons = (rel: string) =>
  (parseToml(read(rel)) as { triggers?: { crons?: string[] } }).triggers?.crons ?? []

describe("the kit's own crons", () => {
  it('are KIT_CRONS in both tomls, and none fires more often than hourly', () => {
    for (const toml of TOMLS) expect(tomlCrons(toml), toml).toEqual([...KIT_CRONS])
    for (const c of KIT_CRONS) expect(subHourlyCronProblem(c), c).toBeNull()
  })

  it('are each dispatched by a kit unit', () => {
    // The hourly expression is kit-core's `KIT_HOURLY_CRON` (a leaf beside the unit list), which
    // the agents and integrations units key their hourly tasks on.
    const units = [
      'kit-core/unit',
      'kit-core/units/kit-hourly-cron',
      'kit-agents/unit',
      'kit-mcp/unit',
    ]
      .map(key => read(kitFile(key)))
      .join('\n')
    for (const c of KIT_CRONS) expect(units, c).toContain(`'${c}'`)
  })

  it('are what the kit units declare: the fallback list and the read of the packages agree', () => {
    expect(kitCronsIn(REPO_ROOT)).toEqual([...KIT_CRONS].sort())
  })
})

describe('isSubHourlyCron', () => {
  it('passes a single minute value and fails everything that fires more than once an hour', () => {
    for (const c of ['0 4 * * *', '16 * * * *', '17 * * * *', '59 */6 * * *', '5 0 * * 1'])
      expect(isSubHourlyCron(c), c).toBe(false)
    for (const c of ['* * * * *', '*/15 * * * *', '*/30 * * * *', '0,30 * * * *', '0-5 * * * *'])
      expect(isSubHourlyCron(c), c).toBe(true)
    expect(isSubHourlyCron('60 * * * *')).toBe(true)
  })

  it('says why and how to fix it', () => {
    expect(subHourlyCronProblem('*/15 * * * *')?.fix).toContain('17 * * * *')
  })

  it('warns that it costs money, and allows it when the work needs it', () => {
    const sub = subHourlyCronProblem('*/5 * * * *')
    expect(sub?.problem).toMatch(/can cost money/)
    expect(sub?.fix).toMatch(/^allowed when the work needs it/)
  })
})

describe('droppedCrons', () => {
  const connectors = (cron: string) => ({ id: 'connectors', crons: [cron] })
  const sites = { id: 'sites', crons: ['17 * * * *'] }

  it('drops what the old release declared and the new one does not', () => {
    expect(droppedCrons(connectors('*/15 * * * *'), connectors('17 * * * *'))).toEqual([
      '*/15 * * * *',
    ])
    expect(droppedCrons(connectors('17 * * * *'), connectors('17 * * * *'))).toEqual([])
  })

  it('keeps an expression another installed unit shares (sites and connectors on "17 * * * *")', () => {
    expect(droppedCrons(connectors('17 * * * *'), null, { others: [sites] })).toEqual([])
    expect(droppedCrons(sites, null, { others: [connectors('17 * * * *')] })).toEqual([])
    expect(droppedCrons(sites, null, { others: [] })).toEqual(['17 * * * *'])
    expect(droppedCrons(sites, { id: 'sites', crons: ['18 * * * *'] }, { others: [] })).toEqual([
      '17 * * * *',
    ])
  })

  it("never drops the kit's own, or an expression the caller protects (an app domain's)", () => {
    expect(droppedCrons({ crons: [...KIT_CRONS] }, null)).toEqual([])
    expect(droppedCrons({ crons: ['0 2 * * *'] }, null, { protectedCrons: ['0 2 * * *'] })).toEqual(
      []
    )
  })

  it('reads a cron given as { cron }', () => {
    expect(manifestCrons({ crons: [{ cron: ' 17 * * * * ' }, '0 3 * * *'] })).toEqual([
      '17 * * * *',
      '0 3 * * *',
    ])
  })
})

describe('pruneCrons', () => {
  const withPlugins = (text: string) =>
    text.replace(
      /^(crons = \[[\s\S]*?)\n\]\n/m,
      '$1\n  "*/15 * * * *",\n  "17 * * * *",\n  "*/30 * * * *",\n]\n'
    )

  it("removes exactly the dropped lines from the kit's tomls and leaves them identical in shape", () => {
    const [prod, staging] = TOMLS.map(t => pruneCrons(withPlugins(read(t)), ['*/15 * * * *']))
    expect(prod.removed).toEqual(['*/15 * * * *'])
    expect(staging.removed).toEqual(['*/15 * * * *'])
    for (const r of [prod, staging]) {
      expect(r.text).not.toContain('"*/15 * * * *"')
      expect(r.text).toContain('  "17 * * * *",\n  "*/30 * * * *",\n]')
      expect(r.text).toContain('"16 * * * *",    # Hourly at :16')
    }
    expect(pruneCrons(withPlugins(read(TOMLS[0])), ['17 * * * *', '*/30 * * * *']).text).toBe(
      withPlugins(read(TOMLS[0])).replace('  "17 * * * *",\n  "*/30 * * * *",\n', '')
    )
  })

  it('handles a one-line array, and is a no-op with nothing dropped or no array', () => {
    const one = '[triggers]\ncrons = ["0 4 * * *", "*/15 * * * *"]\n'
    expect(pruneCrons(one, ['*/15 * * * *'])).toEqual({
      text: '[triggers]\ncrons = ["0 4 * * *"]\n',
      removed: ['*/15 * * * *'],
    })
    expect(pruneCrons(one, [])).toEqual({ text: one, removed: [] })
    expect(pruneCrons('name = "x"\n', ['*/15 * * * *']).text).toBe('name = "x"\n')
  })
})
