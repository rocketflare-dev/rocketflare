/**
 * `packages/kit-tools/src/upgrade/update-check-lib.mjs` — the decisions behind the `SessionStart` hook that tells a
 * copy of the kit about a newer release once per session (`packages/kit-tools/bin/update-check.mjs`): who is
 * checked at all, how long an answer is trusted, which tag is newest, what changed, and the one
 * message Claude is handed. The `config` project: no database, no network.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { kitPackages } from '../../src/gate/test-tiers.mjs'
import type { Manifest } from '../../src/upgrade/internal/upgrade-lib.d.mts'
import {
  CACHE_TTL_MS,
  changelogSummaries,
  FAILURE_TTL_MS,
  freshCache,
  latestVersion,
  MAX_LISTED,
  rawFileUrl,
  skipReason,
  updateMessage,
} from '../../src/upgrade/update-check-lib.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const REPO = 'https://github.com/rocketflare-dev/rocketflare.git'

const copy = (over: Partial<Manifest> = {}) =>
  ({
    kit: { name: 'rocketflare', repo: REPO, version: '0.9.0', commit: null },
    app: { slug: 'myapp' },
    ...over,
  }) as unknown as Manifest

describe('skipReason', () => {
  it('checks a copy on a fresh startup', () => {
    expect(skipReason({ source: 'startup', manifest: copy(), env: {} })).toBeNull()
  })

  it('skips resume, clear and compact — once per session', () => {
    for (const source of ['resume', 'clear', 'compact']) {
      expect(skipReason({ source, manifest: copy(), env: {} })).toBe(`session ${source}`)
    }
  })

  it('skips the kit itself, CI, an opt-out and a manifest it cannot use', () => {
    expect(skipReason({ source: 'startup', manifest: copy({ app: null }), env: {} })).toMatch(
      /kit itself/
    )
    expect(skipReason({ source: 'startup', manifest: copy(), env: { CI: 'true' } })).toBe('CI')
    for (const value of ['0', 'false', 'OFF', 'no']) {
      expect(
        skipReason({
          source: 'startup',
          manifest: copy(),
          env: { ROCKETFLARE_UPDATE_CHECK: value },
        })
      ).toMatch(/ROCKETFLARE_UPDATE_CHECK/)
    }
    expect(
      skipReason({ source: 'startup', manifest: copy(), env: { ROCKETFLARE_UPDATE_CHECK: '1' } })
    ).toBeNull()
    // A plain string: `.rocketflare.json` is a literal the rename preserves, while a regex that
    // escapes its dots is rewritten with the slug and fails in every renamed copy.
    expect(skipReason({ source: 'startup', manifest: null, env: {} })).toContain(
      'no .rocketflare.json'
    )
    const noVersion = copy({ kit: { repo: REPO, version: 'main' } as Manifest['kit'] })
    expect(skipReason({ source: 'startup', manifest: noVersion, env: {} })).toMatch(/kit\.version/)
  })

  it('skips an app that has left the kit: every package in the tree ejected', () => {
    const eject = {
      mode: 'eject',
      reason: 'This app owns the package as its own code',
      since: '1.0.0',
    }
    const packages = ['kit-core', 'kit-ui']
    const owning = (ownership: object) => ({ ...copy(), ownership }) as unknown as Manifest
    const left = owning({ 'kit-core': eject, 'kit-ui': eject })
    expect(skipReason({ source: 'startup', manifest: left, env: {}, packages })).toMatch(
      /left the kit/
    )
    // One package still sealed (or patched): the app still takes releases.
    const one = owning({ 'kit-core': eject })
    expect(skipReason({ source: 'startup', manifest: one, env: {}, packages })).toBeNull()
    expect(skipReason({ source: 'startup', manifest: left, env: {}, packages: [] })).toBeNull()
  })

  // The real manifest: `app: null` in the kit, stamped by `rename.mjs` in a copy — and this test
  // ships to both, so it asserts the decision each one should get rather than assuming the kit.
  // A copy that ejected every package (it owns this test then) has left the kit.
  it('stays silent in the kit repository itself and checks a renamed copy — from the real manifest', () => {
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))
    const packages = kitPackages(REPO_ROOT)
    const reason = skipReason({ source: 'startup', manifest, env: {}, packages })
    const allEjected = packages.every(id => manifest.ownership?.[id]?.mode === 'eject')
    if (manifest.app === null) expect(reason).toMatch(/kit itself/)
    else if (allEjected) expect(reason).toMatch(/left the kit/)
    else expect(reason).toBeNull()
  })
})

describe('freshCache', () => {
  const now = 1_800_000_000_000
  const cache = {
    repo: REPO,
    current: '0.9.0',
    checkedAt: now - 1000,
    latest: '0.10.0',
    summaries: [],
  }

  it('trusts an answer for this repo and version for a day', () => {
    expect(freshCache(cache, { repo: REPO, current: '0.9.0', now })).toBe(cache)
    expect(
      freshCache({ ...cache, checkedAt: now - CACHE_TTL_MS }, { repo: REPO, current: '0.9.0', now })
    ).toBeNull()
  })

  it('refetches after an upgrade, for another repo, or when the clock went backwards', () => {
    expect(freshCache(cache, { repo: REPO, current: '0.10.0', now })).toBeNull()
    expect(
      freshCache(cache, { repo: 'https://example.com/fork.git', current: '0.9.0', now })
    ).toBeNull()
    expect(
      freshCache({ ...cache, checkedAt: now + 60_000 }, { repo: REPO, current: '0.9.0', now })
    ).toBeNull()
    expect(freshCache(null, { repo: REPO, current: '0.9.0', now })).toBeNull()
  })

  it('remembers a failed check for an hour, not a day', () => {
    const failed = { ...cache, latest: null, failed: true }
    const at = (ago: number) =>
      freshCache({ ...failed, checkedAt: now - ago }, { repo: REPO, current: '0.9.0', now })
    expect(at(FAILURE_TTL_MS - 1)).not.toBeNull()
    expect(at(FAILURE_TTL_MS)).toBeNull()
  })
})

describe('latestVersion', () => {
  it('picks the numerically newest X.Y.Z from ls-remote lines, ignoring other refs', () => {
    expect(
      latestVersion([
        'aaa\trefs/tags/0.9.0',
        'bbb\trefs/tags/0.10.0',
        'ccc\trefs/tags/0.2.0',
        'ddd\trefs/tags/v1.0.0',
        'eee\trefs/tags/1.0.0-rc.1',
        '',
      ])
    ).toBe('0.10.0')
    expect(latestVersion(['aaa\trefs/tags/nightly'])).toBeNull()
  })

  it('with before, picks the newest below it', () => {
    const lines = [
      'a\trefs/tags/0.52.2',
      'b\trefs/tags/1.0.0',
      'c\trefs/tags/0.52.3',
      'd\trefs/tags/1.1.0',
    ]
    expect(latestVersion(lines)).toBe('1.1.0')
    expect(latestVersion(lines, { before: '1.0.0' })).toBe('0.52.3')
  })
})

describe('rawFileUrl', () => {
  it('maps https and ssh GitHub remotes, and nothing else', () => {
    expect(rawFileUrl(REPO, '0.10.0', 'CHANGELOG.md')).toBe(
      'https://raw.githubusercontent.com/rocketflare-dev/rocketflare/0.10.0/CHANGELOG.md'
    )
    expect(rawFileUrl('git@github.com:acme/kit.git', '1.0.0', 'CHANGELOG.md')).toBe(
      'https://raw.githubusercontent.com/acme/kit/1.0.0/CHANGELOG.md'
    )
    expect(rawFileUrl('https://gitlab.com/acme/kit.git', '1.0.0', 'CHANGELOG.md')).toBeNull()
  })
})

// The kit's CHANGELOG.md as the hook fetches it at a tag. Not this checkout's own file: a renamed
// copy's CHANGELOG starts empty (`restartAppVersion`), and this test runs in every copy.
const KIT_CHANGELOG = `# Changelog

Releases of the kit.

## 0.9.0 — 2026-09-18

A plugin's \`agentTools\` may now be async and answer per tenant.
[Porting note](docs/upgrades/0.9.0.md).

## 0.8.1 — 2026-09-18

Agent context now loads on demand.
[Porting note](docs/upgrades/0.8.1.md).

## 0.8.0 — 2026-09-18

**Plugin compatibility is OBSERVED rather than declared.**
[Porting note](docs/upgrades/0.8.0.md).
`

describe('changelogSummaries', () => {
  it('takes each release summary between the two versions, newest first', () => {
    const text = KIT_CHANGELOG
    const summaries = changelogSummaries(text, '0.8.0', '0.9.0')
    expect(summaries.map(s => s.version)).toEqual(['0.9.0', '0.8.1'])
    expect(summaries[0]?.summary).toMatch(/^A plugin's `agentTools` may now be async/)
    expect(summaries.every(s => !s.summary.includes('Porting note'))).toBe(true)
    expect(changelogSummaries(text, '0.9.0', '0.9.0')).toEqual([])
  })
})

describe('updateMessage', () => {
  it('is null when the copy is current or ahead', () => {
    expect(updateMessage({ current: '0.10.0', latest: '0.10.0', summaries: [] })).toBeNull()
    expect(updateMessage({ current: '0.11.0', latest: '0.10.0', summaries: [] })).toBeNull()
    expect(updateMessage({ current: '0.10.0', latest: null, summaries: [] })).toBeNull()
  })

  it('names both versions, lists the newest releases, counts the rest, and says to tell once', () => {
    const summaries = ['0.14.0', '0.13.0', '0.12.0', '0.11.0', '0.10.1'].map(v => ({
      version: v,
      summary: `what ${v} did`,
    }))
    const message = updateMessage({ current: '0.10.0', latest: '0.14.0', summaries }) ?? ''
    expect(message).toContain('update available: 0.14.0 (this app is on 0.10.0)')
    expect(message.match(/^- \d/gm)).toHaveLength(MAX_LISTED)
    expect(message).toContain('…and 2 earlier release(s)')
    expect(message).toContain('ONCE')
    expect(message).toContain('/rf-upgrade')
    expect(message).toContain('ROCKETFLARE_UPDATE_CHECK=0')
  })

  it('names the 0.44.1 stop for a copy below 0.44.0, before anything is planned', () => {
    const below = updateMessage({ current: '0.36.1', latest: '0.51.0', summaries: [] }) ?? ''
    expect(below).toContain('upgrades to 0.44.1 FIRST')
    expect(below).toContain('pnpm kit:upgrade --to 0.44.1 --apply')
    const past = updateMessage({ current: '0.44.1', latest: '0.51.0', summaries: [] }) ?? ''
    expect(past).not.toContain('0.44.1 FIRST')
  })

  it('never offers the replant release to a copy below it: it offers the newest it can port', () => {
    const summaries = [{ version: '0.52.3', summary: 'what 0.52.3 did' }]
    const message =
      updateMessage({ current: '0.52.2', latest: '1.1.0', latestBefore: '0.52.3', summaries }) ?? ''
    expect(message).toContain('update available: 0.52.3 (this app is on 0.52.2)')
    expect(message).toContain('- 0.52.3: what 0.52.3 did')
    expect(message).toContain('1.1.0 is out, and it is NOT an upgrade for this app')
    expect(message).toContain('replants onto it')
    expect(message).toContain('/rf-replant')
    expect(message).toContain('Do not suggest `/rf-upgrade` for 1.1.0')
    expect(message).not.toContain('update available: 1.1.0')

    const nothingOlder =
      updateMessage({
        current: '0.52.3',
        latest: '1.0.0',
        latestBefore: '0.52.3',
        summaries: [],
      }) ?? ''
    expect(nothingOlder).not.toContain('update available')
    expect(nothingOlder).toContain('1.0.0 is out, and it is NOT an upgrade')
    expect(nothingOlder).toContain('ONCE')
  })

  it('within the new line, an update is an update', () => {
    const message = updateMessage({ current: '1.0.0', latest: '1.1.0', summaries: [] }) ?? ''
    expect(message).toContain('update available: 1.1.0 (this app is on 1.0.0)')
    expect(message).not.toContain('replant')
  })
})
