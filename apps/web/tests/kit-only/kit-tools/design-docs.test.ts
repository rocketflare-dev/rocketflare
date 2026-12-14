/**
 * `pnpm design:docs` resolves from the workspace root: the root `package.json` script names
 * `packages/kit-tools/bin/design-docs.mjs`, which answers `--help`.
 *
 * Kit-only: split from kit-tools' package test (`packages/kit-tools/tests/config/design-docs.test.ts`,
 * which keeps the script's behaviour over throwaway checkouts): this half reads the checkout.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../../..')
const SCRIPT = path.join(REPO, 'packages/kit-tools/bin/design-docs.mjs')

describe('output', () => {
  it('resolves from the workspace root as `pnpm design:docs`', () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'))
    expect(pkg.scripts['design:docs']).toBe('node packages/kit-tools/bin/design-docs.mjs')
    expect(execFileSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' })).toMatch(
      /--contrast/
    )
  })
})
