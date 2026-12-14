/**
 * The update check's `skipReason` over this checkout's own `.rocketflare.json`: silent in the kit
 * repository, a check in a renamed copy.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/update-check-lib.test.ts`,
 * which keeps every decision over manifests it writes): this one reads the checkout.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { skipReason } from '../../../../../packages/kit-tools/src/upgrade/update-check-lib.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')

describe('skipReason', () => {
  // The real manifest: `app: null` in the kit, stamped by `rename.mjs` in a copy — and this test
  // ships to both, so it asserts the decision each one should get rather than assuming the kit.
  it('stays silent in the kit repository itself and checks a renamed copy — from the real manifest', () => {
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))
    const reason = skipReason({ source: 'startup', manifest, env: {} })
    if (manifest.app === null) expect(reason).toMatch(/kit itself/)
    else expect(reason).toBeNull()
  })
})
