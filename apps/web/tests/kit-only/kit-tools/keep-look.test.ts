/**
 * The look tooling over the checkout it runs in (`packages/kit-tools/src/design/brand.mjs`,
 * `packages/kit-tools/bin/design-docs.mjs`): this checkout's own files load every face its look
 * names, and `--from` naming the checkout being worked on is refused.
 *
 * Kit-only: split from kit-tools' package test (`packages/kit-tools/tests/config/keep-look.test.ts`,
 * which keeps the tooling over the kit's look fixture and throwaway copies): this half reads the
 * checkout.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  fontLoading,
  fontLoadingInputs,
} from '../../../../../packages/kit-tools/src/design/brand.mjs'

const REPO = path.resolve(__dirname, '../../../../..')
const SCRIPT = path.join(REPO, 'packages/kit-tools/bin/design-docs.mjs')
/** A file of the checkout the test runs in. */
const checkout = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')
/** A file of the checkout, or null when it has none: what the script's font check reads. */
const checkoutIfAny = (rel: string) => (existsSync(path.join(REPO, rel)) ? checkout(rel) : null)

describe('fontLoading', () => {
  it("is satisfied by the checkout's own files", () => {
    // Whatever faces this checkout's look names, its own files load each one, read as the script
    // reads them (`fontLoadingInputs`: a face the app self-hosts in ui/index.css included).
    const own = fontLoading(fontLoadingInputs(checkoutIfAny))
    expect(own.filter(f => !f.loaded && !(f.imported && f.declared))).toEqual([])
  })
})

describe('pnpm design:docs, run on a copy', () => {
  const node = (args: string[], cwd = REPO) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', cwd })

  it('--from naming the checkout being worked on is refused, not a silent no-op', () => {
    const r = node(['--adopt-default-look', '--from', REPO])
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/is the checkout being worked on/)
  })
})
