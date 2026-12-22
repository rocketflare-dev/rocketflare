/**
 * `@testkit` is registered in exactly two places, and the third absence is the point.
 *
 * `tsconfig.json` makes it typecheck; `vitest.config.ts` makes it resolve when tests run;
 * `vite.config.ts` deliberately does NOT.
 *
 * **The two bundles are protected asymmetrically, and only one of them by the build.** Measured,
 * not reasoned:
 *
 *   - `src/ui/**` — Rolldown resolves no `@testkit`, so the client half of `pnpm build` FAILS. The
 *     harness (`@testing-library/react`, the seed fixtures, a Postgres client) cannot reach a browser.
 *   - `src/api/**` — the Worker half of `pnpm build` (`@cloudflare/vite-plugin`) resolves it, and
 *     the build SUCCEEDS with the harness bundled: measured +214 KB on a 2.4 MB Worker, silently
 *     (+866 KB under `wrangler deploy`'s own bundler before it).
 *
 * So on the API side the build is not a backstop at all, and the scan below is the ONLY thing
 * between a stray import and 866 KB of test fixtures in production. Weakening it — narrowing the
 * file glob, exempting a directory — removes the sole protection for that half. The scan also
 * gives the better diagnostic on both halves: a failed Rolldown resolve says only that SOMETHING
 * was missing, while the scan names the file and the line, which is what an agent installing a
 * plugin needs.
 *
 * A kit check (the always tier): it fails in every app.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { staticImports } from '../../src/fixtures/plugins'
import { sourceFiles, WEB_ROOT } from '../../src/fixtures/source-files'
import { scanTimeout } from '../../src/setup/latency'

const read = (rel: string) => readFileSync(path.join(WEB_ROOT, rel), 'utf8')

describe('the @testkit alias', () => {
  it('is registered in tsconfig.json for the public entries only, so a test typechecks', () => {
    const tsconfig = JSON.parse(read('tsconfig.json')) as {
      compilerOptions: { paths: Record<string, string[]> }
    }
    const src = '../../packages/kit-testkit/src'
    expect(
      Object.fromEntries(
        Object.entries(tsconfig.compilerOptions.paths).filter(([k]) => k.startsWith('@testkit'))
      )
    ).toEqual({
      '@testkit/integration': [`${src}/integration.ts`],
      '@testkit/integrations': [`${src}/integrations.ts`],
      '@testkit/unit': [`${src}/unit.ts`],
      '@testkit/conformance/*': [`${src}/conformance/*`],
      '@testkit/fixtures/*': [`${src}/fixtures/*`],
      '@testkit/setup/*': [`${src}/setup/*`],
    })
  })

  it('is registered in vitest.config.ts for the public entries only, so a test resolves them', () => {
    const config = read('vitest.config.ts')
    const pattern = config.match(/find: (\/\^@testkit[^\n]*\/),\n/)?.[1]
    expect(pattern, 'the @testkit alias is one anchored pattern').toBeTruthy()
    const re = new RegExp(String(pattern).slice(1, -1))
    for (const entry of [
      'integration',
      'integrations',
      'unit',
      'conformance/routes/me',
      'conformance/platform/ai',
      'fixtures/agent-runs',
      'setup/latency',
    ])
      expect(re.test(`@testkit/${entry}`), entry).toBe(true)
    // The test kit's own internals and its private modules are not entries.
    // The conformance marker (`conformance/index.ts`) is private: the kit's suites hold it.
    for (const entry of [
      'internal/agent-runs',
      'conformance',
      'kit-ui',
      'real-db',
      'startup-error',
      '',
    ])
      expect(re.test(`@testkit/${entry}`), entry).toBe(false)
  })

  it('is NOT registered in vite.config.ts — the whole reason it is safe', () => {
    expect(read('vite.config.ts')).not.toMatch(/@testkit/)
  })

  it('names the entries that exist', () => {
    for (const entry of [
      '../../packages/kit-testkit/src/integration.ts',
      '../../packages/kit-testkit/src/integrations.ts',
      '../../packages/kit-testkit/src/unit.ts',
    ]) {
      expect(existsSync(path.join(WEB_ROOT, entry)), entry).toBe(true)
    }
  })
})

/**
 * Every `@testkit` import in shipped code under `root` (`apps/web`): `src/**` and every workspace
 * package's `src/**` (`sourceFiles`). A plugin keeps its own tests INSIDE its directory
 * (`src/plugins/<id>/tests/**`), so `src/` is not all shipped code. Those are tests and `@testkit`
 * is exactly what they should import; what must never import it is code that reaches a bundle.
 */
function testkitImports(root: string = WEB_ROOT): string[] {
  const offenders: string[] = []
  for (const file of sourceFiles(root).filter(f => !/(^|\/)tests\//.test(f))) {
    for (const { specifier, line } of staticImports(readFileSync(path.join(root, file), 'utf8'))) {
      if (specifier === '@testkit' || specifier.startsWith('@testkit/')) {
        offenders.push(
          `${file}:${line} imports '${specifier}' — the test kit is for tests. Move the ` +
            'helper into the plugin, or take the value as an argument; src/ must never import it.'
        )
      }
    }
  }
  return offenders
}

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(sourceFiles().length, process.env)

describe('nothing under src/ imports it', () => {
  it(
    'has no @testkit import in any tracked source file, a workspace package’s included',
    () => {
      expect(testkitImports()).toEqual([])
    },
    SCAN
  )

  it('finds one in packages/kit-*/src, and none in a package’s tests', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'testkit-alias-'))
    try {
      const write = (rel: string, text: string) => {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
        writeFileSync(path.join(root, rel), text)
      }
      execFileSync('git', ['init', '-q'], { cwd: root })
      write('apps/web/src/ok.ts', 'export const ok = 1\n')
      write('packages/kit-ai/src/x.ts', "import { request } from '@testkit/integration'\n")
      write(
        'packages/kit-ai/src/tests/y.test.ts',
        "import { request } from '@testkit/integration'\n"
      )
      const found = testkitImports(path.join(root, 'apps/web'))
      expect(found).toHaveLength(1)
      expect(found[0]).toMatch(/^\.\.\/\.\.\/packages\/kit-ai\/src\/x\.ts:1 /)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
