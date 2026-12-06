/**
 * The kit's look loads its two faces, IBM Plex Sans and JetBrains Mono, by their fontsource
 * packages: the fact `packages/kit-tools/tests/config/keep-look.test.ts` once asserted by name.
 * A package test runs in copies, where an app may have changed its fonts, so it reads the
 * checkout's faces instead; the kit's own choice is held here. Kit-only.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { fontLoading } from '../../../../packages/kit-tools/src/design/brand.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')

describe("the kit's look", () => {
  it('loads IBM Plex Sans and JetBrains Mono through their fontsource packages', () => {
    const kit = {
      mainTsx: read('apps/web/src/ui/main.tsx'),
      packageJson: read('apps/web/package.json'),
    }
    const faces = fontLoading({
      tokensCss: read('apps/web/src/shared/theme-tokens.css'),
      ...kit,
      kit,
    })
    expect(faces.map(f => [f.family, f.pkg, f.imported, f.declared, Boolean(f.version)])).toEqual([
      ['IBM Plex Sans Variable', '@fontsource-variable/ibm-plex-sans', true, true, true],
      ['JetBrains Mono Variable', '@fontsource-variable/jetbrains-mono', true, true, true],
    ])
  })
})
