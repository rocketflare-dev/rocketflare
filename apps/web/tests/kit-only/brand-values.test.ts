/**
 * The kit's brand values live in the app's files only: `src/brand.ts` (the slug, the name, the
 * tagline, the dev accounts' domain) and `ui/brand/` (the mark, the drawing). The kit's UI — what becomes the
 * `kit-ui` package, which no rename translates — names none of them, so a copy's brand is never a
 * value inside the kit. Kit-only: it names the kit's own values.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRAND } from '@/brand'

const UI = path.resolve(__dirname, '../../src/ui')
const KIT_UI_FOLDERS = ['components', 'hooks', 'lib', 'stores', 'styles']

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const file = path.join(dir, name)
    return statSync(file).isDirectory() ? walk(file) : [file]
  })
}

describe("the kit's brand values", () => {
  it('are the kit’s in src/brand.ts', () => {
    expect(BRAND).toEqual({
      slug: 'rocketflare',
      name: 'Rocketflare',
      tagline: "Your team's work, its knowledge and its agents, in one place.",
      devAccountDomain: 'rocketflare.local',
    })
  })

  it("appear in no file of the kit's UI", () => {
    const values = [BRAND.name, BRAND.tagline, BRAND.devAccountDomain]
    const hits = KIT_UI_FOLDERS.flatMap(folder => walk(path.join(UI, folder)))
      .filter(file => /\.(tsx?|css)$/.test(file))
      .flatMap(file => {
        const text = readFileSync(file, 'utf8')
        return values.filter(v => text.includes(v)).map(v => `${path.relative(UI, file)}: ${v}`)
      })
    expect(hits).toEqual([])
  })
})
