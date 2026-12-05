/**
 * `.rocketflare.json` `replanted`: the record a replant from 0.x leaves, its one schema and reader
 * (`release-manifest.mjs`), and the role phase's reading of it (`legacyRoleFromManifest`). The key
 * is additive and optional, so the format stays 1 and every other reader passes over it.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { legacyRoleFromManifest } from '../../src/database/db-roles'
import { readOwnership } from '../../src/upgrade/ownership.mjs'
import {
  KIT_MANIFEST_FORMAT,
  kitManifestProblem,
  legacyRoleProblem,
  readKitManifest,
  readReplanted,
  replantedProblems,
} from '../../src/upgrade/release-manifest.mjs'

const GOOD = { from: '0.51.4', at: '2026-12-04', legacyRole: 'acme_desk_app' }

let dirs: string[] = []
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs = []
})

function appWith(manifest: unknown): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-replanted-'))
  dirs.push(dir)
  if (manifest !== undefined) {
    writeFileSync(
      path.join(dir, '.rocketflare.json'),
      typeof manifest === 'string' ? manifest : JSON.stringify(manifest)
    )
  }
  return dir
}

describe('the replanted record', () => {
  it('is well formed as the replant writes it, with room for a later field', () => {
    expect(replantedProblems(GOOD)).toEqual([])
    expect(replantedProblems({ ...GOOD, note: 'a later release adds this' })).toEqual([])
    expect(readReplanted({ format: 1, replanted: GOOD })).toEqual({ replanted: GOOD, problems: [] })
  })

  it('is absent in an app made from 1.0', () => {
    expect(readReplanted({ format: 1, app: { slug: 'x' } })).toEqual({
      replanted: null,
      problems: [],
    })
    expect(readReplanted(null)).toEqual({ replanted: null, problems: [] })
  })

  it.each([
    ['null', null],
    ['an array', [GOOD]],
    ['a string', 'acme_desk_app'],
  ])('refuses %s', (_why, value) => {
    expect(readReplanted({ replanted: value })).toEqual({
      replanted: null,
      problems: ['`replanted` must be an object: { from, at, legacyRole }'],
    })
  })

  it('names every field that is wrong', () => {
    expect(
      replantedProblems({ from: '1.0.0', at: 'yesterday', legacyRole: 'rocketflare_app' })
    ).toEqual([
      'replanted.from: the 0.x release replanted from, got "1.0.0"',
      'replanted.at: the date as YYYY-MM-DD, got "yesterday"',
      'replanted.legacyRole is `rocketflare_app` itself: there is nothing to rename',
    ])
  })

  it.each([
    ['acme_app', null],
    ['a1_b2_app', null],
    ['x_app', null],
    ['rocketflare_app', /itself/],
    ['pg_monitor_app', /reserves/],
    ['postgres', /not a 0\.x app role/],
    ['Acme_app', /not a 0\.x app role/],
    ['acme-desk_app', /not a 0\.x app role/],
    ['"acme"_app', /not a 0\.x app role/],
    ['acme_app; DROP ROLE x', /not a 0\.x app role/],
    ['_app', /not a 0\.x app role/],
    [`a${'b'.repeat(58)}_app`, null],
    [`a${'b'.repeat(59)}_app`, /not a 0\.x app role/],
    [42, /must be a string/],
  ])('the legacy role %j', (role, problem) => {
    const found = legacyRoleProblem(role)
    if (problem === null) expect(found).toBeNull()
    else expect(found).toMatch(problem)
  })

  it('leaves the format at 1, and the other readers pass over it', () => {
    expect(KIT_MANIFEST_FORMAT).toBe(1)
    const manifest = { format: 1, ownership: {}, overrides: {}, replanted: GOOD }
    expect(kitManifestProblem(manifest)).toBeNull()
    expect(readOwnership(manifest).problems).toEqual([])
  })
})

describe('the role phase reads it from the repository root', () => {
  it('names the legacy role of a replanted app', () => {
    expect(legacyRoleFromManifest(appWith({ format: 1, replanted: GOOD }))).toBe('acme_desk_app')
  })

  it('names none for an app made from 1.0, for no file, and for an unreadable one', () => {
    expect(legacyRoleFromManifest(appWith({ format: 1, app: { slug: 'acme' } }))).toBeUndefined()
    expect(legacyRoleFromManifest(appWith(undefined))).toBeUndefined()
    expect(legacyRoleFromManifest(appWith('{ not json'))).toBeUndefined()
  })

  // This checkout's own record: none in the kit repository or an app made from 1.0, the recorded
  // role in a replanted app (whose gate runs this file once it patches kit-tools).
  it("names this checkout's own: the role its record names, or none", () => {
    const root = path.resolve(import.meta.dirname, '../../../..')
    const { replanted } = readReplanted(readKitManifest(root))
    expect(legacyRoleFromManifest(root)).toBe(replanted?.legacyRole)
  })

  it('refuses a record that is not well formed, rather than guess', () => {
    const root = appWith({ format: 1, replanted: { ...GOOD, legacyRole: 'x"; DROP ROLE y; --' } })
    expect(() => legacyRoleFromManifest(root)).toThrow(/`replanted` is not well formed/)
  })

  it('refuses a newer format than it reads', () => {
    expect(() => legacyRoleFromManifest(appWith({ format: 2, replanted: GOOD }))).toThrow(
      /newer than this kit-tools reads/
    )
  })
})
