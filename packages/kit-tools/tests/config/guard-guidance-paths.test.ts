/**
 * The guard steers the kit's guidance and opens the app's by the same globs this checkout's
 * `.rocketflare.json` `guidance` records (`docs/CONCEPTS.md` §13.9): the upgrade replaces the one
 * and never writes the other by that record, so a guard rule that drifted from it would steer an
 * agent off a file the upgrade treats as the app's, or let it edit one the upgrade will replace.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { GUARD_RULES } from '../../src/guard/internal/kit-guard-rules.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

describe('the guard’s guidance rules', () => {
  it('steer and open exactly the paths the manifest says are the kit’s and the app’s', () => {
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))
    if (!manifest.guidance) return // a copy whose upgrades have not reached the split
    const paths = (id: string) => GUARD_RULES.find(r => r.id === id)?.paths
    expect(paths('kit-guidance')).toEqual(manifest.guidance.kit)
    expect(paths('app-guidance')).toEqual(manifest.guidance.app)
  })
})
