/**
 * `comparePluginWithKit`: what `kit:upgrade` asks of each installed plugin against the release it
 * is about to take. It reads that release's ledger (`docs/ledger/` in the release's tree) and
 * compares the plugin's recorded uses with it by name, and the release with the plugin's `kit`
 * range. Run against a release tree holding a one-row ledger, written here: a copy may carry
 * any ledger, and this asks only how the two halves meet.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readKitNames } from '../../src/plugins/internal/kit-names.mjs'
import { comparePluginWithKit } from '../../src/upgrade/plugin-compat.mjs'

/** A release tree whose ledger lists one public name, `kit-alpha/./alpha#alpha1`. */
const release = mkdtempSync(path.join(tmpdir(), 'rf-plugin-compat-kit-'))
mkdirSync(path.join(release, 'docs/ledger'), { recursive: true })
writeFileSync(
  path.join(release, 'docs/ledger/kit-alpha.json'),
  JSON.stringify({
    package: 'kit-alpha',
    rows: { 'kit-alpha/./alpha#alpha1': { kind: 'const', tier: 'public', hash: 'h1', refs: [] } },
  })
)
const names = readKitNames(release)
const [entry, set] = [...(names?.names ?? [])][0] ?? []
if (!entry || !set) throw new Error('the fixture ledger lists no public name')
const symbol = [...set][0] as string

const plugin = (uses: Record<string, string[]>, kit: string | null = '>=1.0.0 <2') => ({
  id: 'orders',
  package: 'plugin-orders',
  version: '1.2.0',
  uses,
  kit,
})
const kit = { version: '1.0.1', dir: release }

const empty = mkdtempSync(path.join(tmpdir(), 'rf-plugin-compat-'))
afterAll(() => {
  rmSync(empty, { recursive: true, force: true })
  rmSync(release, { recursive: true, force: true })
})

describe('comparePluginWithKit', () => {
  it('fits when every used name is public and the release is in its range', () => {
    expect(comparePluginWithKit(plugin({ [entry]: [symbol] }), kit)).toEqual({
      status: 'compatible',
      members: [],
      reason: null,
    })
  })

  it('names a name the release does not have as removed', () => {
    const fit = comparePluginWithKit(plugin({ [entry]: [symbol, 'noSuchMember'] }), kit)
    expect(fit.status).toBe('incompatible')
    expect(fit.members).toEqual([{ member: `${entry}#noSuchMember`, change: 'removed' }])
  })

  it('reports a release outside the plugin’s kit range', () => {
    const fit = comparePluginWithKit(plugin({ [entry]: [symbol] }, '>=1.0.0 <2'), {
      ...kit,
      version: '2.0.0',
    })
    expect(fit.status).toBe('incompatible')
    expect(fit.members).toEqual([{ member: 'kit >=1.0.0 <2', change: 'outside-range' }])
    expect(fit.reason).toContain('outside')
  })

  it('cannot compare a plugin that declares no kit range, and says so', () => {
    const fit = comparePluginWithKit(plugin({ [entry]: [symbol] }, null), kit)
    expect(fit.status).toBe('cannot-compare')
    expect(fit.reason).toContain('declares no "kit" range')
  })

  it('cannot compare against a release that ships no ledger, and says so', () => {
    const fit = comparePluginWithKit(plugin({ [entry]: [symbol] }), {
      version: '1.0.1',
      dir: empty,
    })
    expect(fit.status).toBe('cannot-compare')
    expect(fit.reason).toContain('ships no ledger')
  })
})
