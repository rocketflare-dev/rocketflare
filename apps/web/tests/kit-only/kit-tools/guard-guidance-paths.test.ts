/**
 * The guard's rules against this checkout's `.rocketflare.json`.
 *
 * No rule matches only files the rename deletes (`kitOnly`): a copy has none of them, so such a
 * rule steers an agent about files that are not in the app (one once steered `scripts/**`, the
 * kit's maintainer scripts, and in a copy every file there is the app's own).
 *
 * The guard steers the kit's guidance and opens the app's by the same globs this checkout's
 * `.rocketflare.json` `guidance` records (`docs/CONCEPTS.md` §13.9): the upgrade replaces the one
 * and never writes the other by that record, so a guard rule that drifted from it would steer an
 * agent off a file the upgrade treats as the app's, or let it edit one the upgrade will replace.
 *
 * Moved whole from kit-tools' package tests (`packages/kit-tools/tests/config/`): it reads this
 * checkout's manifest and git tree, so it is kit-only.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { GUARD_RULES } from '../../../../../packages/kit-tools/src/guard/internal/kit-guard-rules.mjs'
import {
  kitOnlyGlobs,
  matchesAny,
} from '../../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')

const readManifest = () =>
  JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))

const tracked = () =>
  execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)

/** The rules whose paths, in `files`, match only files the rename deletes (`kitOnly`). */
function rulesOverKitOnly(
  rules: readonly { id: string; paths: readonly string[] }[],
  files: readonly string[],
  kitOnly: readonly string[]
): string[] {
  return rules.flatMap(rule =>
    rule.paths
      .filter(glob => {
        const matched = files.filter(f => matchesAny(f, [glob]))
        return matched.length > 0 && matched.every(f => matchesAny(f, kitOnly as string[]))
      })
      .map(glob => `${rule.id}: ${glob}`)
  )
}

describe('the guard’s rules', () => {
  it('steer nothing a copy loses: no rule matches only files the rename deletes', () => {
    expect(rulesOverKitOnly(GUARD_RULES, tracked(), kitOnlyGlobs(readManifest()))).toEqual([])
  })

  it('catch a rule over the kit’s maintainer scripts', () => {
    const files = ['scripts/release.mjs', 'scripts/replant/a.mjs', 'apps/web/src/worker.ts']
    const rules = [
      { id: 'kit-tooling', paths: ['scripts/**'] },
      { id: 'worker-entry', paths: ['apps/web/src/worker.ts'] },
    ]
    expect(rulesOverKitOnly(rules, files, ['scripts/release.mjs', 'scripts/replant/**'])).toEqual([
      'kit-tooling: scripts/**',
    ])
  })

  it('steer and open exactly the paths the manifest says are the kit’s and the app’s', () => {
    const manifest = readManifest()
    if (!manifest.guidance) return // a copy whose upgrades have not reached the split
    const paths = (id: string) => GUARD_RULES.find(r => r.id === id)?.paths
    expect(paths('kit-guidance')).toEqual(manifest.guidance.kit)
    expect(paths('app-guidance')).toEqual(manifest.guidance.app)
  })
})
