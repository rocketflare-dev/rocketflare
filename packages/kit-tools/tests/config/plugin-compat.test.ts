/**
 * `comparePluginWithKit`: what `kit:upgrade` asks of each installed plugin against the release it
 * is about to take. It reads that release's API table (`packages/kit-tools/api.json` in the
 * release's tree) and compares the plugin's recorded uses and hashes with it. Run here against this
 * checkout's own table, so the two halves (the upgrade's question, the table's answer) are held
 * together by one test.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readApiTable } from '../../src/plugins/internal/api-table.mjs'
import { comparePluginWithKit } from '../../src/upgrade/plugin-compat.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const table = readApiTable(REPO)
if (!table) throw new Error('this checkout has no API table')

/** A member with a hash, to use: the first the table lists. */
const [key, row] = [...table.members].find(([, r]) => typeof r.hash === 'string') ?? []
if (!key || !row) throw new Error('the API table lists no hashed member')
const at = key.lastIndexOf('#')
const entry = key.slice(0, at)
const symbol = key.slice(at + 1)

const plugin = (uses: Record<string, string[]>, hashes: Record<string, string> | null) => ({
  id: 'orders',
  package: 'plugin-orders',
  version: '1.2.0',
  uses,
  hashes,
  hashesFrom: '1.0.0',
})
const kit = { version: '1.0.1', dir: REPO }

const empty = mkdtempSync(path.join(tmpdir(), 'rf-plugin-compat-'))
afterAll(() => rmSync(empty, { recursive: true, force: true }))

describe('comparePluginWithKit', () => {
  it('fits when every used member has the recorded hash', () => {
    const fit = comparePluginWithKit(
      plugin({ [entry]: [symbol] }, { [key]: row.hash as string }),
      kit
    )
    expect(fit).toEqual({ status: 'compatible', members: [], reason: null })
  })

  it('names a member the release does not have as removed', () => {
    const fit = comparePluginWithKit(plugin({ [entry]: [symbol, 'noSuchMember'] }, null), kit)
    expect(fit.status).toBe('incompatible')
    expect(fit.members).toEqual([{ member: `${entry}#noSuchMember`, change: 'removed' }])
  })

  it('names a member whose own signature differs as breaking', () => {
    const fit = comparePluginWithKit(plugin({ [entry]: [symbol] }, { [key]: 'not-its-hash' }), kit)
    expect(fit.status).toBe('incompatible')
    expect(fit.members).toEqual([{ member: key, change: 'breaking' }])
  })

  it('cannot compare a plugin that records no hashes and uses nothing removed, and says how to record them', () => {
    const fit = comparePluginWithKit(plugin({ [entry]: [symbol] }, null), kit)
    expect(fit.status).toBe('cannot-compare')
    expect(fit.members).toEqual([])
    expect(fit.reason).toContain('pnpm plugin export orders')
  })

  it('cannot compare against a release that ships no table, and says so', () => {
    const fit = comparePluginWithKit(plugin({ [entry]: [symbol] }, { [key]: row.hash as string }), {
      version: '1.0.1',
      dir: empty,
    })
    expect(fit.status).toBe('cannot-compare')
    expect(fit.reason).toContain('ships no API table')
  })
})
