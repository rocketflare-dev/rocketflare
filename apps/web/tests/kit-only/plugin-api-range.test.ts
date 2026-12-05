/**
 * `node scripts/plugin-api-range.mjs`: the oldest and newest kit release a plugin fits, from its
 * recorded hashes and the API tables of several releases — what the plugin repositories' matrix
 * will run. Fixture tables, given by `--table`; the comparison itself is tested in kit-tools
 * (`api-table.test.ts`). Kit-only: the script is the kit's.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const dir = mkdtempSync(path.join(tmpdir(), 'rf-api-range-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const file = (name: string, data: unknown) => {
  const at = path.join(dir, name)
  writeFileSync(at, JSON.stringify(data))
  return at
}
const table = (members: Record<string, unknown>, removed: Record<string, unknown> = {}) => ({
  format: 1,
  members: { '@/plugins/api': members },
  removed,
})
const BASE = {
  requestCtx: { hash: 'aaaaaaaaaaaa', refs: ['RequestCtx'] },
  RequestCtx: 'bbbbbbbbbbbb',
}
const tables = [
  ['1.0.0', table({ ...BASE, requestCtx: { hash: '111111111111', refs: ['RequestCtx'] } })],
  ['1.1.0', table(BASE)],
  ['1.2.0', table({ ...BASE, RequestCtx: 'cccccccccccc' })],
  [
    '1.3.0',
    table(
      { RequestCtx: 'bbbbbbbbbbbb' },
      { '@/plugins/api#requestCtx': { in: null, use: 'requestContext' } }
    ),
  ],
].flatMap(([v, t]) => ['--table', `${v}=${file(`${v}.json`, t)}`])
const manifest = file('plugin.json', {
  id: 'orders',
  uses: { '@/plugins/api': ['requestCtx'] },
  hashes: {
    '@/plugins/api#requestCtx': 'aaaaaaaaaaaa',
    '@/plugins/api#RequestCtx': 'bbbbbbbbbbbb',
  },
})

const run = (args: string[]) =>
  spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts/plugin-api-range.mjs'), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })

describe('plugin-api-range', () => {
  it('prints each release and the oldest and newest the plugin fits', () => {
    const r = run([manifest, ...tables])
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout.split('\n')).toEqual([
      '  ✖ 1.0.0      incompatible — changed: @/plugins/api#requestCtx',
      '  ✔ 1.1.0      compatible',
      // A type it reaches changed: a warning for a person, not a misfit.
      '  ✔ 1.2.0      compatible',
      '  ✖ 1.3.0      incompatible — removed: @/plugins/api#requestCtx',
      'orders fits kit 1.1.0 to 1.2.0',
      '',
    ])
  })

  it('takes a changed release in when told the change is compatible, and answers as JSON', () => {
    const r = run([manifest, ...tables, '--accept-changed', '--json'])
    expect(r.status, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout)).toMatchObject({
      id: 'orders',
      fits: ['1.0.0', '1.1.0', '1.2.0'],
      oldest: '1.0.0',
      newest: '1.2.0',
    })
  })

  it('exits 3 when no release fits, and 2 on a bad --table', () => {
    const none = run([manifest, '--table', `1.3.0=${path.join(dir, '1.3.0.json')}`])
    expect(none.status).toBe(3)
    expect(none.stdout).toContain('orders fits none of these kit releases')
    expect(run([manifest, '--table', 'latest=x.json']).status).toBe(2)
  })
})
