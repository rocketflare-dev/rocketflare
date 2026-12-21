/**
 * The kit's brand values live in the app's files only: `src/brand.ts` (the slug, the name, the
 * tagline, the dev accounts' domain) and `ui/brand/` (the mark, the drawing). The kit's UI — what becomes the
 * `kit-ui` package, which no rename translates — names none of them, so a copy's brand is never a
 * value inside the kit. And the palette's one hue is the kit's ember, 35, which an app turns with
 * the rename's `--colour` or brand.css `--brand-hue`. Kit-only: it names the kit's own values.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { kitFiles } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import { BRAND } from '@/brand'

const REPO = path.resolve(__dirname, '../../../..')

describe("the kit's brand values", () => {
  it('are the kit’s in src/brand.ts', () => {
    expect(BRAND).toEqual({
      slug: 'rocketflare',
      name: 'Rocketflare',
      tagline: "Your team's work, its knowledge and its agents, in one place.",
      devAccountDomain: 'rocketflare.local',
      words: { organisation: 'organisation', organisations: 'organisations' },
    })
  })

  it("appear in no file of the kit's UI", () => {
    const values = [BRAND.name, BRAND.tagline, BRAND.devAccountDomain]
    const hits = kitFiles('kit-ui', { match: /\.(tsx?|css)$/ }).flatMap(file => {
      const text = readFileSync(path.join(REPO, file), 'utf8')
      return values.filter(v => text.includes(v)).map(v => `${file}: ${v}`)
    })
    expect(hits).toEqual([])
  })

  it('turn the palette on the kit’s hue, ember (35): neutrals, primary and rail alike', () => {
    const tokens = readFileSync(path.join(REPO, 'apps/web/src/shared/theme-tokens.css'), 'utf8')
    const hues = (name: string) =>
      [...tokens.matchAll(new RegExp(`${name}: oklch\\([\\d.]+%? [\\d.]+ ([\\d.]+)\\)`, 'g'))].map(
        m => m[1]
      )
    for (const name of ['--color-primary', '--color-neutral', '--color-base-100'])
      expect(hues(name), name).toEqual(['35', '35'])
  })
})
