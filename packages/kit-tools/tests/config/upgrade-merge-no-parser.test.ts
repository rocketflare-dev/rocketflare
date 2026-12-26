// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The upgrader looks for `oxc-parser` in the app (`package-merge.mjs` `loadParser`): the fetched
 * release has no `node_modules`. When it cannot load there, a clean merge is checked by the
 * top-level line count alone, which misses a key repeated in one object; the plan says so once
 * and the report (report.md, report.json) lists the files and why. Here `require('oxc-parser')`
 * fails wherever it is looked up, as in an app that has not run `pnpm install`.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

vi.mock('node:module', async importOriginal => {
  const real = await importOriginal<typeof import('node:module')>()
  const createRequire = (at: string | URL) => {
    const req = real.createRequire(at)
    return Object.assign((id: string) => {
      if (id === 'oxc-parser') throw new Error("Cannot find module 'oxc-parser'")
      return req(id)
    }, req)
  }
  return { ...real, default: { ...real, createRequire }, createRequire }
})

const ALPHA = 'packages/kit-alpha/src/alpha.ts'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

describe('a clean package merge when the parser cannot load', () => {
  it('is written, and the plan and the report say it was checked by line count only, and why', () => {
    const kit = kitRepo()
    const copy = renamedCopy(kit)
    made.push(copy, kit)
    copy.write(ALPHA, copy.read(ALPHA).replace('alpha3 = 3', 'alpha3 = 30'))
    copy.commit('edit alpha3')
    kit.release('1.0.1', {
      [ALPHA]: kit.read(ALPHA).replace('alpha15 = 15', 'alpha15 = 150'),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.packages.merged).toEqual([{ id: 'kit-alpha', path: ALPHA, base: '1.0.0' }])

    const why = expect.stringContaining('oxc-parser could not be loaded from the app (')
    expect(r.plan.packages.lineCountOnly).toEqual([{ id: 'kit-alpha', path: ALPHA, why }])
    // The console says it once.
    const said = r.out.split('\n').filter(l => l.includes('by line count only'))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(
      /warning: 1 merged package file checked .* by line count only: oxc-parser could not be loaded .*Cannot find module 'oxc-parser'.*pnpm install/
    )

    const json = JSON.parse(readFileSync(r.report?.json ?? '', 'utf8'))
    expect(json.packages.lineCountOnly).toEqual([{ id: 'kit-alpha', path: ALPHA, why }])
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    const line = md.split('\n').find(l => l.includes('checked by line count only'))
    expect(line).toContain(`\`${ALPHA}\``)
    expect(line).toContain('oxc-parser could not be loaded')
  })
})
