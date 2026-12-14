/**
 * The checkout's wiring of `pnpm dev:tunnel`: cloudflared is never built on install
 * (`pnpm-workspace.yaml`), and `apps/web`'s scripts go through kit-tools' `cfld.mjs` wrapper.
 *
 * Kit-only: split from kit-tools' package test (`packages/kit-tools/tests/config/cloudflared.test.ts`,
 * which keeps the wrapper's own behaviour): this half reads the checkout.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

describe('workspace wiring', () => {
  const root = path.resolve(__dirname, '../../../../..')
  const workspace = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8')
  const list = (key: string) =>
    (workspace.match(new RegExp(`^${key}:\\n((?:  - .*\\n?)+)`, 'm'))?.[1] ?? '')
      .split('\n')
      .map(l => l.replace(/^ {2}- /, '').trim())
      .filter(Boolean)

  it('cloudflared is never built on install — dev:tunnel installs it', () => {
    expect(list('onlyBuiltDependencies')).not.toContain('cloudflared')
    expect(list('onlyBuiltDependencies')).toEqual(expect.arrayContaining(['esbuild', 'workerd']))
    expect(list('ignoredBuiltDependencies')).toContain('cloudflared')
  })

  it('dev:tunnel goes through the wrapper', () => {
    const pkg = JSON.parse(
      readFileSync(path.join(__dirname, '../../../../../apps/web/package.json'), 'utf8')
    )
    expect(pkg.scripts['dev:tunnel']).toMatch(
      /^node \.\.\/\.\.\/packages\/kit-tools\/bin\/cfld\.mjs /
    )
    expect(pkg.scripts.cfld).toBe('node ../../packages/kit-tools/bin/cfld.mjs')
  })
})
