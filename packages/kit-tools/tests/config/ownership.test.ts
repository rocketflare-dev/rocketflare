/**
 * The ownership record (`packages/kit-tools/src/upgrade/ownership.mjs`): the one schema
 * `.rocketflare.json` `ownership` and `overrides` are held to by every reader (`kit:verify`, the
 * test tiers, the guard, `kit:own`), the reason rule, the writer's key placement, and the
 * conversion of a 0.x `localEdits` key. Pure functions over fixtures: no tree, no database.
 */
import { describe, expect, it } from 'vitest'
import {
  convertLocalEdits,
  OWNERSHIP_NOTE,
  overridesProblems,
  ownershipProblems,
  parseOwnershipKey,
  readOwnership,
  reasonProblems,
  withOwnership,
} from '../../src/upgrade/ownership.mjs'

const PACKAGES = ['kit-ai', 'kit-cli', 'kit-core', 'kit-mcp']
const REASON = 'Adds the region header the billing proxy reads'

describe('the shape', () => {
  it('accepts the three modes as kit:own writes them', () => {
    expect(
      ownershipProblems(
        {
          'kit-mcp': { mode: 'patch', kind: 'fix', reason: REASON, since: '1.0.0' },
          'kit-ai': { mode: 'eject', reason: REASON, since: '1.0.0' },
          'kit-core/src/http/pagination.ts': {
            mode: 'copy-out',
            to: 'apps/web/src/own/kit-core/http/pagination.ts',
            since: '1.0.0-rc.1',
          },
        },
        PACKAGES
      )
    ).toEqual([])
  })

  it('names every problem, one line each', () => {
    const problems = ownershipProblems(
      {
        'kit-ai': { mode: 'fork' },
        'kit-zz': { mode: 'patch' },
        'kit-core/src/x.ts': { mode: 'eject', reason: REASON, since: '1.0.0' },
        'kit-mcp': { mode: 'copy-out', since: '1.0.0' },
        'kit-cli': 'patch',
        'Kit-ai': { mode: 'patch' },
        'kit-core/src/../y.ts': { mode: 'copy-out' },
        'kit-core/src/z.ts': {
          mode: 'copy-out',
          to: '../outside.ts',
          kind: 'bug',
          reason: 3,
          since: 'soon',
        },
      },
      PACKAGES
    )
    expect(problems).toEqual([
      expect.stringMatching(/kit-ai"\]\.mode: one of copy-out, patch, eject, got "fork"/),
      expect.stringMatching(/kit-zz"\]: there is no package kit-zz/),
      expect.stringMatching(/kit-core\/src\/x.ts"\]: eject takes a whole package/),
      expect.stringMatching(/kit-mcp"\]: copy-out names one file/),
      expect.stringMatching(/kit-mcp"\]\.to: copy-out records where/),
      expect.stringMatching(/kit-cli"\]: must be an object/),
      expect.stringMatching(/Kit-ai"\]: the key must be a package id/),
      expect.stringMatching(/\.\.\/y.ts"\]: the key must be a package id/),
      expect.stringMatching(/z.ts"\]\.to: must not climb out/),
      expect.stringMatching(/z.ts"\]\.kind: fix or change/),
      expect.stringMatching(/z.ts"\]\.reason: must be a sentence/),
      expect.stringMatching(/z.ts"\]\.since: the kit version/),
    ])
    expect(ownershipProblems(['kit-ai'])).toEqual([
      '`ownership` must be an object keyed by package id or package file',
    ])
    expect(ownershipProblems(null)).toEqual([])
  })

  it('requires a reason and a kind of a patch, a reason of an eject, and refuses a copy into a package', () => {
    expect(ownershipProblems({ 'kit-ai': { mode: 'patch', since: '1.0.0' } })).toEqual([
      'ownership["kit-ai"].kind: fix or change, got undefined',
      'ownership["kit-ai"].reason: patch records why',
    ])
    expect(ownershipProblems({ 'kit-ai': { mode: 'eject', since: '1.0.0' } })).toEqual([
      'ownership["kit-ai"].reason: eject records why',
    ])
    expect(
      ownershipProblems({
        'kit-ai/src/a.ts': { mode: 'copy-out', to: 'packages/kit-ui/src/a.ts', since: '1.0.0' },
      })
    ).toEqual(['ownership["kit-ai/src/a.ts"].to: must be in the app, not inside a sealed package'])
  })

  it('parses a key into its package and file', () => {
    expect(parseOwnershipKey('kit-ai')).toEqual({ id: 'kit-ai', file: null })
    expect(parseOwnershipKey('kit-ui/src/a/B.tsx')).toEqual({ id: 'kit-ui', file: 'src/a/B.tsx' })
    expect(parseOwnershipKey('apps/web/x.ts')).toBeNull()
    expect(parseOwnershipKey('kit-ai/')).toBeNull()
  })

  it('reads the record split by what it owns, or refuses with the problems', () => {
    const read = readOwnership({
      ownership: {
        'kit-ai': { mode: 'eject', reason: REASON, since: '1.0.0' },
        'kit-ui/src/x.ts': { mode: 'copy-out', to: 'apps/web/src/x.ts', since: '1.0.0' },
      },
      overrides: { hono: { version: '4.14.0', reason: 'a fix the app needs' } },
    })
    expect(Object.keys(read.packages)).toEqual(['kit-ai'])
    expect(Object.keys(read.files)).toEqual(['kit-ui/src/x.ts'])
    expect(read.overrides).toEqual({ hono: { version: '4.14.0', reason: 'a fix the app needs' } })
    const bad = readOwnership({ ownership: { 'kit-ai': { mode: 'x' } } })
    expect(bad.problems).toHaveLength(1)
    expect(bad.packages).toEqual({})
  })
})

describe('overrides', () => {
  it('records a name, the version the app chose and why', () => {
    expect(overridesProblems({ hono: { version: '4.14.0', reason: 'r' } })).toEqual([])
    expect(overridesProblems({ '@scope/pkg': { version: '1.0.0', reason: 'r' } })).toEqual([])
    expect(
      overridesProblems({ hono: true, 'Bad Name': {}, vitest: { version: '', since: 'x' } })
    ).toEqual([
      'overrides["hono"]: must be { version, reason }',
      'overrides["Bad Name"]: the key must be a dependency name',
      'overrides["vitest"].version: the version the app resolves instead',
      'overrides["vitest"].reason: why the app needs that version',
      'overrides["vitest"].since: a kit version, got "x"',
    ])
    expect(overridesProblems(['hono'])).toEqual([
      '`overrides` must be an object keyed by dependency name',
    ])
  })
})

describe('a reason', () => {
  it('says what and why, in enough words, not who asked', () => {
    expect(reasonProblems(REASON)).toEqual([])
    expect(reasonProblems('fix')).toEqual([expect.stringMatching(/at least 20 characters/)])
    expect(reasonProblems('user asked for this change to happen')).toEqual([
      'the reason must say why the change is needed, not who asked',
    ])
  })
})

describe('the writer', () => {
  it('puts ownership where localEdits was, and drops it', () => {
    const before = {
      kit: { version: '1.0.0' },
      app: { slug: 'a' },
      guard: { enabled: true },
      $localEdits: 'old note',
      localEdits: [],
      guidance: {},
    }
    const after = withOwnership(before, {
      'kit-mcp': { since: '1.0.0', reason: REASON, kind: 'fix', mode: 'patch' },
    })
    expect(Object.keys(after)).toEqual([
      'kit',
      'app',
      'guard',
      '$ownership',
      'ownership',
      'guidance',
    ])
    expect(after.$ownership).toBe(OWNERSHIP_NOTE)
    // Fields in the written order.
    expect(Object.keys((after.ownership as Record<string, object>)['kit-mcp'])).toEqual([
      'mode',
      'kind',
      'reason',
      'since',
    ])
  })

  it('without localEdits, follows guard; an existing key keeps its place', () => {
    const fresh = withOwnership({ kit: {}, guard: {}, history: [] }, {})
    expect(Object.keys(fresh)).toEqual(['kit', 'guard', '$ownership', 'ownership', 'history'])
    const again = withOwnership(fresh, {
      'kit-ai': { mode: 'eject', reason: REASON, since: '1.0.0' },
    })
    expect(Object.keys(again)).toEqual(Object.keys(fresh))
  })
})

describe('localEdits → ownership', () => {
  it('turns an edit inside a package into an opened patch, and drops a scaffold one with its reason', () => {
    const out = convertLocalEdits(
      [
        {
          path: 'apps/web/src/api/routes/tenant.ts',
          kind: 'change',
          reason: 'Adds a region field',
        },
        { path: 'packages/kit-ai/src/x.ts', kind: 'fix', reason: 'Fixes the retry loop' },
        { path: 'packages/kit-ai/src/y.ts', kind: 'fix', reason: 'Fixes the timeout' },
        { path: 'packages/kit-mcp/src/z.ts', kind: 'change', reason: 'Adds a tool' },
        { kind: 'change' },
      ],
      { since: '1.0.0' }
    )
    expect(out.ownership).toEqual({
      'kit-ai': {
        mode: 'patch',
        kind: 'fix',
        reason:
          'packages/kit-ai/src/x.ts: Fixes the retry loop; packages/kit-ai/src/y.ts: Fixes the timeout',
        since: '1.0.0',
      },
      'kit-mcp': {
        mode: 'patch',
        kind: 'change',
        reason: 'packages/kit-mcp/src/z.ts: Adds a tool',
        since: '1.0.0',
      },
    })
    expect(out.dropped).toEqual([
      { path: 'apps/web/src/api/routes/tenant.ts', kind: 'change', reason: 'Adds a region field' },
    ])
    expect(out.skipped).toEqual([{ entry: { kind: 'change' }, why: 'it has no path' }])
    expect(ownershipProblems(out.ownership)).toEqual([])
  })

  it('takes the replant’s map from 0.x paths, and never overrides an eject', () => {
    const out = convertLocalEdits(
      [
        { path: 'apps/web/src/api/services/uploads.ts', kind: 'change', reason: 'r1' },
        { path: 'apps/web/src/ui/lib/x.ts', kind: 'change', reason: 'r2' },
      ],
      {
        since: '1.0.0',
        packageOf: p =>
          p.includes('services/')
            ? { id: 'kit-core' }
            : p.includes('ui/lib')
              ? { id: 'kit-ui' }
              : null,
        existing: { 'kit-ui': { mode: 'eject', reason: REASON, since: '1.0.0' } },
      }
    )
    expect(Object.keys(out.ownership)).toEqual(['kit-core', 'kit-ui'])
    expect(out.ownership['kit-ui']?.mode).toBe('eject')
    expect(out.skipped[0]?.why).toBe('kit-ui is already owned as eject')
  })
})
