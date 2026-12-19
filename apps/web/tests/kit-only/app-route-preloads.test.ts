/**
 * The kit's route table keeps every lazy page's loader: each page `App.tsx` declares with
 * `lazyPage` has its line in `PRELOADS`, so a deep link or a nav hover loads it early, and no page
 * is left on a bare `lazy()` (which has no loader to call).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(path.resolve(__dirname, '../../src/ui/App.tsx'), 'utf8')

describe("App.tsx's preload table", () => {
  it('lists every lazy page, and no page is a bare lazy()', () => {
    const pages = [...source.matchAll(/^const (\w+) = lazyPage\(/gm)].map(m => m[1])
    expect(pages.length).toBeGreaterThan(20)
    const table = source.slice(source.indexOf('const PRELOADS'))
    const missing = pages.filter(name => !table.includes(`preload: ${name}.preload`))
    expect(missing).toEqual([])
    expect(source).not.toMatch(/= lazy\(\(\) => import\('@\/ui\/pages\//)
  })
})
