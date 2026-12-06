/**
 * The public surface is the measured used set plus `DELIBERATE_PUBLIC` (decision 9 of the 1.0
 * plan; `scripts/lib/kit-used-set.mjs`). Over this checkout's own consumers (the scaffold, the
 * example domains, the reference plugin), nothing imports a module that is not public, and every
 * deliberate key names a public entry with a reason. The published plugins are not here: the full
 * check is `node scripts/kit-used-set.mjs --plugins <dir>… --check`, run when the cut changes.
 *
 * Kit-only: it reads the kit's package map.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DELIBERATE_PUBLIC, isDeliberatePublic } from '../../../../scripts/lib/kit-packages.mjs'
import {
  compareUsedSet,
  consumerGroups,
  usedSet,
  usesInSource,
} from '../../../../scripts/lib/kit-used-set.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

describe('the used set over this checkout', () => {
  const report = compareUsedSet(usedSet(consumerGroups(REPO_ROOT)))

  it('has no consumer importing a module that is not public', () => {
    expect(
      Object.entries(report).flatMap(([pkg, r]) =>
        r.notPublic.map(n => `${pkg} ${n.subpath} (${n.tier}) ← ${n.groups.join(', ')}`)
      )
    ).toEqual([])
  })

  it('names only public entries on the deliberate list, each with a reason', () => {
    expect(
      Object.entries(report).flatMap(([pkg, r]) => r.staleDeliberate.map(k => `${pkg} ${k}`))
    ).toEqual([])
    for (const [pkg, keys] of Object.entries(DELIBERATE_PUBLIC))
      for (const [key, reason] of Object.entries(keys))
        expect(reason.split(/\s+/).length, `${pkg} ${key}`).toBeGreaterThanOrEqual(8)
  })
})

describe('reading a use', () => {
  it('counts imports, re-exports, dynamic imports, mocks and the test kit alias', () => {
    const source = [
      "import { a } from '@rocketflare/kit-core/org/members'",
      "export { b } from '@rocketflare/kit-sdk/auth'",
      "const c = await import('@rocketflare/kit-ui/hooks/useAuth')",
      "vi.mock('@rocketflare/kit-ai/chat/chat-turn', () => ({}))",
      "import { d } from '@testkit/fixtures/db'",
      "import e from '@rocketflare/kit-evals'",
      "import { z } from 'zod'",
    ].join('\n')
    expect(
      usesInSource(source, 'x.ts')
        .map(u => `${u.pkg} ${u.subpath}`)
        .sort()
    ).toEqual([
      'kit-ai ./chat/chat-turn',
      'kit-core ./org/members',
      'kit-evals .',
      'kit-sdk ./auth',
      'kit-testkit ./fixtures/db',
      'kit-ui ./hooks/useAuth',
    ])
  })

  it('counts a package source path written as a string only when asked', () => {
    const source = "export const s = ['../../packages/kit-testkit/src/setup/setup.ts']\n"
    expect(usesInSource(source, 'x.ts')).toEqual([])
    expect(usesInSource(source, 'x.ts', { paths: true })).toEqual([
      { pkg: 'kit-testkit', subpath: './setup/setup', how: 'path' },
    ])
  })

  it('reads a deliberate key ending /* as every entry under it', () => {
    const list = { 'kit-x': { 'routes/*': 'r', 'a/b': 'r' } }
    expect(isDeliberatePublic('kit-x', 'routes/members', list)).toBe(true)
    expect(isDeliberatePublic('kit-x', 'a/b', list)).toBe(true)
    expect(isDeliberatePublic('kit-x', 'a/c', list)).toBe(false)
    expect(isDeliberatePublic('kit-y', 'routes/members', list)).toBe(false)
  })
})
