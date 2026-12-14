/**
 * Chunk discipline at the source, held strictly in the kit: `components/shared` is the barrel
 * `App.tsx` imports EAGERLY, so one markdown import anywhere under it puts `react-markdown` in the
 * main chunk. In an app the same check only warns (`packages/kit-testkit/checks/config/ui-bundle.test.ts`), as the
 * bundle check does (`packages/kit-tools/bin/check-ui-bundle.mjs`). Kit-only: the kit's own bundle.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { kitDir } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'

describe("the kit's components/shared", () => {
  it('imports no markdown renderer, directly or through components/ai', () => {
    const dir = path.resolve(__dirname, '../../../..', kitDir('kit-ui/components/shared'))
    const offenders = readdirSync(dir)
      .filter(f => f.endsWith('.ts') || f.endsWith('.tsx'))
      .filter(file => {
        const imports = (
          readFileSync(path.join(dir, file), 'utf8').match(/^import .*$/gm) ?? []
        ).join('\n')
        return /react-markdown|remark-|components\/ai/.test(imports)
      })
    expect(offenders).toEqual([])
  })
})
