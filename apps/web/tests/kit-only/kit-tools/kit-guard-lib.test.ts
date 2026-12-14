/**
 * The guard's rules against this checkout: the moved advice points at paths that exist, and every
 * `ServerPlugin` member a rule tells an agent to reach for is in the SDK's plugin types.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/kit-guard-lib.test.ts`,
 * which keeps the decisions over fixtures): these read the checkout's other kit packages.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  GUARD_RULES,
  SEAM_ADVICE,
} from '../../../../../packages/kit-tools/src/guard/internal/kit-guard-rules.mjs'
import { kitFile } from '../../../../../packages/kit-tools/src/repository/kit-files.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')

describe('the rules', () => {
  it('points the moved advice at paths that exist', () => {
    for (const advice of SEAM_ADVICE.slice(0, -1)) {
      for (const p of advice.paths) {
        const at = p.replace(/\/\*\*$/, '')
        expect(existsSync(path.join(REPO_ROOT, at)), `${advice.id}: ${at}`).toBe(true)
      }
    }
  })

  it('names only seams this checkout carries', () => {
    // The members a steer rule tells you to reach for must exist where it says they do: in the
    // SDK's plugin types, which `apps/web/src/plugins/types.ts` re-exports for published plugins.
    const types = path.join(REPO_ROOT, kitFile('kit-sdk/plugin-types'))
    const source = readFileSync(types, 'utf8')
    const members = new Set(
      [...GUARD_RULES, ...SEAM_ADVICE].flatMap(r =>
        [...(r.instead ?? '').matchAll(/`ServerPlugin\.(\w+)`/g)].map(m => m[1])
      )
    )
    for (const member of members) expect(source, member).toMatch(new RegExp(`\\b${member}\\??:`))
  })
})
