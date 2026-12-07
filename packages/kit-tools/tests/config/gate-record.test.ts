/**
 * The gate's pass record (`src/gate/gate-record.mjs`): written only by a full gate, keyed to the
 * working tree as it is (committed or not), and matched only by the same tree under the same
 * conditions.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GATE_STEPS } from '../../src/gate/gate-lib.mjs'
import {
  buildGateRecord,
  clearGateRecord,
  gateConditions,
  installMatchesLockfile,
  isFullGate,
  matchGateRecord,
  readGateRecord,
  workingTree,
  writeGateRecord,
} from '../../src/gate/gate-record.mjs'

const ALL = GATE_STEPS.map(s => s.id)
const conditions = gateConditions({}, { node: 'v26.0.0' })

describe('which gate records', () => {
  it('is only the full gate: every step, no --changed, --failed or TEST_FILES_FROM', () => {
    expect(isFullGate({ steps: ALL, changed: null, failed: false }, {})).toBe(true)
    expect(
      isFullGate({ steps: ALL.filter(s => s !== 'test'), changed: null, failed: false }, {})
    ).toBe(false)
    expect(isFullGate({ steps: ALL, changed: '', failed: false }, {})).toBe(false)
    expect(isFullGate({ steps: ALL, changed: null, failed: true }, {})).toBe(false)
    expect(isFullGate({ steps: ALL, changed: null, failed: false }, { TEST_FILES_FROM: 'f' })).toBe(
      false
    )
  })
})

describe('the conditions', () => {
  it('names the Node version, the package tests, the target and the suite driver', () => {
    expect(gateConditions({}, { node: 'v26.1.0' })).toEqual({
      node: 'v26.1.0',
      testKitPackages: null,
      target: 'local',
      suiteDriver: 'postgres',
    })
    expect(
      gateConditions({ TEST_KIT_PACKAGES: 'all', GATE_SUITE_DRIVER: 'neon' }, { node: 'v26.1.0' })
    ).toMatchObject({ testKitPackages: 'all', suiteDriver: 'neon' })
    expect(gateConditions({ TEST_DATABASE_BRANCH: 'gate-x' }, { node: 'v26' }).target).toBe(
      'remote'
    )
  })
})

describe('matching a record', () => {
  const record = buildGateRecord({ tree: 'a'.repeat(40), conditions, at: '2026-12-07T00:00:00Z' })

  it('matches the same tree under the same conditions', () => {
    expect(matchGateRecord(record, { tree: 'a'.repeat(40), conditions })).toEqual({
      match: true,
      passedAt: '2026-12-07T00:00:00Z',
    })
  })

  it('refuses another tree, another condition, no record and a foreign file', () => {
    expect(matchGateRecord(record, { tree: 'b'.repeat(40), conditions })).toMatchObject({
      match: false,
      reason: expect.stringContaining('this is bbbbbbbbb'),
    })
    expect(
      matchGateRecord(record, { tree: 'a'.repeat(40), conditions: { ...conditions, node: 'v27' } })
    ).toMatchObject({ match: false, reason: expect.stringContaining('node') })
    expect(
      matchGateRecord(record, {
        tree: 'a'.repeat(40),
        conditions: { ...conditions, testKitPackages: 'all' },
      })
    ).toMatchObject({ match: false, reason: expect.stringContaining('testKitPackages') })
    expect(matchGateRecord(null, { tree: 'a', conditions }).match).toBe(false)
    expect(matchGateRecord({ version: 9 }, { tree: 'a', conditions }).match).toBe(false)
  })
})

describe('the tree and the files', () => {
  let root: string
  const git = (...args: string[]) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    if (r.status !== 0) throw new Error(r.stderr)
    return r.stdout.trim()
  }
  const tree = () => {
    const t = workingTree(root)
    if ('error' in t) throw new Error(t.error)
    return t.tree
  }

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'gate-record-test-'))
    git('init', '-q')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 't')
    writeFileSync(path.join(root, '.gitignore'), 'ignored/\n.test-results/\n')
    writeFileSync(path.join(root, 'a.txt'), 'one\n')
    git('add', '-A')
    git('commit', '-qm', 'first')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it("is HEAD's tree when the working tree is clean", () => {
    expect(tree()).toBe(git('rev-parse', 'HEAD^{tree}'))
  })

  it('covers edits and untracked files, not ignored ones, and survives the commit', () => {
    const clean = tree()
    mkdirSync(path.join(root, 'ignored'))
    writeFileSync(path.join(root, 'ignored/x'), 'x')
    expect(tree()).toBe(clean)
    writeFileSync(path.join(root, 'b.txt'), 'new\n')
    const untracked = tree()
    expect(untracked).not.toBe(clean)
    writeFileSync(path.join(root, 'a.txt'), 'two\n')
    const edited = tree()
    expect(edited).not.toBe(untracked)
    // The real index is left alone.
    expect(git('status', '--porcelain')).toContain('?? b.txt')
    git('add', '-A')
    git('commit', '-qm', 'second')
    expect(tree()).toBe(edited)
    expect(git('rev-parse', 'HEAD^{tree}')).toBe(edited)
  })

  it('sees a same-size edit made in the same tick as the last index write (racy git)', () => {
    // Stat sees only mtime and size, and the index entry, the edited file and the index all share
    // one mtime: as when an edit lands in the tick git last wrote the index. Only git's racy check
    // re-hashes the file, and only if the copied index keeps the real one's mtime.
    git('config', 'core.trustctime', 'false')
    git('config', 'core.checkStat', 'minimal')
    const tick = new Date('2026-01-01T00:00:00Z')
    const file = path.join(root, 'a.txt')
    utimesSync(file, tick, tick)
    git('add', 'a.txt')
    const clean = tree()
    writeFileSync(file, 'two\n')
    utimesSync(file, tick, tick)
    utimesSync(path.join(root, git('rev-parse', '--git-path', 'index')), tick, tick)
    expect(tree()).not.toBe(clean)
  })

  it('writes, reads and clears the record under .test-results/', () => {
    expect(readGateRecord(root)).toBeNull()
    const record = buildGateRecord({ tree: tree(), conditions })
    writeGateRecord(root, record)
    expect(readGateRecord(root)).toEqual(record)
    // Ignored: writing it does not change the tree it records.
    expect(tree()).toBe(record.tree)
    clearGateRecord(root)
    expect(readGateRecord(root)).toBeNull()
  })

  it("compares pnpm's copy of the installed lockfile with the lockfile", () => {
    expect(installMatchesLockfile(root)).toBeNull()
    mkdirSync(path.join(root, 'node_modules/.pnpm'), { recursive: true })
    writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lock: 1\n')
    writeFileSync(path.join(root, 'node_modules/.pnpm/lock.yaml'), 'lock: 1\n')
    expect(installMatchesLockfile(root)).toBe(true)
    writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lock: 2\n')
    expect(installMatchesLockfile(root)).toBe(false)
  })

  it('names no tree outside a git checkout', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'gate-record-none-'))
    try {
      expect(workingTree(outside)).toHaveProperty('error')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})
