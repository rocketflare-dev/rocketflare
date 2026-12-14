/**
 * This checkout's own configs, as `packages/kit-tools/src/setup/dev-worker.mjs` needs them: the
 * Node test projects never load the Worker plugin.
 *
 * Kit-only: split from kit-tools' package test (`packages/kit-tools/tests/config/dev-worker.test.ts`,
 * which keeps the module's behaviour over temp directories): this half reads the checkout.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

describe("this checkout's configs", () => {
  const REPO = path.resolve(import.meta.dirname, '../../../../..')
  const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')

  it('the Node test projects never load the Worker plugin', () => {
    for (const rel of ['apps/web/vitest.config.ts']) {
      const text = read(rel)
      expect(text, rel).not.toContain('@cloudflare/vite-plugin')
      expect(text, rel).not.toMatch(/from ['"]\.\/vite\.config/)
    }
  })
})
