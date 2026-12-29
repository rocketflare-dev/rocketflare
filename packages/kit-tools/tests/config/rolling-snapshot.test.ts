/** `pruneSnapshots`: only the newest migration's drizzle snapshot stays, and never none. */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { pruneSnapshots, snapshotsLost } from '../../src/database/rolling-snapshot.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function migrations(tags: string[], snapshots: string[]) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-snapshots-'))
  dirs.push(dir)
  mkdirSync(path.join(dir, 'meta'))
  const entries = tags.map((tag, idx) => ({ idx, tag }))
  writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ entries }))
  for (const n of snapshots) writeFileSync(path.join(dir, `meta/${n}_snapshot.json`), '{}')
  return { dir, left: () => readdirSync(path.join(dir, 'meta')).sort() }
}

describe('pruneSnapshots', () => {
  it('keeps the newest snapshot and the journal', () => {
    const { dir, left } = migrations(['0000_a', '0001_b', '0002_c'], ['0000', '0001', '0002'])
    expect(pruneSnapshots(dir)).toEqual({
      removed: ['0000_snapshot.json', '0001_snapshot.json'],
      missing: null,
    })
    expect(left()).toEqual(['0002_snapshot.json', '_journal.json'])
    expect(pruneSnapshots(dir)).toEqual({ removed: [], missing: null })
  })

  it('removes nothing when the newest migration has no snapshot', () => {
    const { dir, left } = migrations(['0000_a', '0001_b'], ['0000'])
    expect(pruneSnapshots(dir)).toEqual({ removed: [], missing: '0001_snapshot.json' })
    expect(left()).toEqual(['0000_snapshot.json', '_journal.json'])
  })

  it('says when migrations have no snapshot left to generate from', () => {
    expect(snapshotsLost(migrations(['0000_a'], []).dir)).toBe(true)
    expect(snapshotsLost(migrations(['0000_a'], ['0000']).dir)).toBe(false)
    // The newest was written by hand, without one: drizzle-kit still has the last it wrote.
    expect(snapshotsLost(migrations(['0000_a', '0001_b'], ['0000']).dir)).toBe(false)
    expect(snapshotsLost(migrations([], []).dir)).toBe(false)
  })

  it('leaves an empty journal alone', () => {
    expect(pruneSnapshots(migrations([], []).dir)).toEqual({ removed: [], missing: null })
  })
})
