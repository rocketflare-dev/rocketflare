import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import {
  apiTestFiles,
  ISOLATE_MARKER,
  isMarkedIsolated,
  looksLikeItNeedsIsolation,
  testDirs,
} from '../../src/setup/isolation'

/**
 * A file that mocks a module would leak that fake into every later file sharing the `api`
 * project's module registry; it must opt out with `// @vitest-isolate` on line 1.
 * vitest.config.ts routes files from the same directories (`testDirs`: the kit's `tests/api` and
 * every installed plugin's `src/plugins/<id>/tests/api`) with the same predicate, so this test is
 * what keeps the two in agreement. A kit check (the always tier): it fails in every app.
 */
const files = testDirs(WEB_ROOT, 'api').flatMap(dir =>
  apiTestFiles(dir.abs).map(f => ({ rel: `${dir.rel}/${f}`, abs: path.join(dir.abs, f) }))
)

describe('api test isolation contract', () => {
  it('finds the api test files', () => {
    // The app's own, its plugins' and domains', and the kit checks (the always tier).
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files.map(f => [f.rel, f.abs]))(
    '%s carries the isolate marker if it mocks modules',
    (rel, abs) => {
      const source = fs.readFileSync(abs, 'utf8')
      if (looksLikeItNeedsIsolation(source)) {
        expect(isMarkedIsolated(source), `${rel} must start with ${ISOLATE_MARKER}`).toBe(true)
      }
    }
  )
})

describe('the heuristic', () => {
  it('flags a module mock and a registry reset, not a spy or a stub the setups undo', () => {
    expect(looksLikeItNeedsIsolation("vi.mock('@/x')")).toBe(true)
    expect(looksLikeItNeedsIsolation("vi.doMock('@/x')")).toBe(true)
    expect(looksLikeItNeedsIsolation('vi.resetModules()')).toBe(true)
    expect(looksLikeItNeedsIsolation("vi.spyOn(globalThis, 'fetch')")).toBe(false)
    expect(looksLikeItNeedsIsolation("vi.stubGlobal('fetch', f)")).toBe(false)
    expect(looksLikeItNeedsIsolation("vi.stubEnv('X', '1')")).toBe(false)
  })
})
