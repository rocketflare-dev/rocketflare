/**
 * The kit's route table keeps every lazy page's loader: `App.tsx` declares each page with
 * `lazyPage`, never a bare `lazy()` (which has no loader for `RoutePreloadProvider` to find), and
 * hands the provider the same route elements its `<Routes>` render.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(path.resolve(__dirname, '../../src/ui/App.tsx'), 'utf8')

describe("App.tsx's lazy pages", () => {
  it('are lazyPage, and the provider reads the routes the <Routes> render', () => {
    expect([...source.matchAll(/^const \w+ = lazyPage\(/gm)].length).toBeGreaterThan(20)
    expect(source).not.toMatch(/= lazy\(\(\) => import\('@\/ui\/pages\//)
    expect(source).toMatch(/<Routes>\{APP_ROUTES\}<\/Routes>/)
    expect(source).toMatch(/<Routes>\{SHELL_ROUTES\}<\/Routes>/)
    expect(source).toMatch(/\{APP_ROUTES\}\s*\{SHELL_ROUTES\}/)
  })
})
