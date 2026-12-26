/**
 * The import scan `pnpm test --changed` asks before vitest (`src/gate/import-graph.mjs`), over a
 * small checkout: the edges it follows, and every case it leaves to vitest.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testsReaching } from '../../src/gate/import-graph.mjs'

/** Written into a sample's `vi.mock`: a check reads package tests as text for one of the app. */
const PAGE = '@/page'

const FILES: Record<string, string> = {
  'package.json': '{ "name": "my-app", "devDependencies": { "vitest": "5" } }',
  'apps/web/package.json': '{ "name": "@my-app/web", "dependencies": { "react": "19" } }',
  'packages/shared/package.json':
    '{ "name": "@my-app/shared", "exports": { "./*": { "default": "./src/*.ts" } } }',
  'packages/shared/src/leave.ts': 'export const leave = 1\n',
  'packages/kit-ui/package.json':
    '{ "name": "@rocketflare/kit-ui", "exports": { "./button": "./src/ui/button.tsx" } }',
  'packages/kit-ui/src/ui/button.tsx': "import 'react'\nexport const Button = 1\n",
  'apps/web/vitest.config.ts': "export default { setupFiles: ['./tests/ui/setup.ts'] }\n",
  'apps/web/tests/ui/setup.ts': "import '@/store'\n",
  'apps/web/src/store.ts': 'export const store = 1\n',
  'apps/web/src/page.tsx':
    "import { Button } from '@rocketflare/kit-ui/button'\nimport { leave } from '@my-app/shared/leave'\nexport const page = [Button, leave]\n",
  'apps/web/src/lazy.ts': "export const load = () => import('./page')\n",
  'apps/web/tests/ui/page.test.tsx': "import { page } from '@/page'\n",
  'apps/web/tests/ui/lazy.test.ts': "import { load } from '../../src/lazy'\n",
  'apps/web/tests/ui/actual.test.ts': `vi.mock('${PAGE}', async () => ({ ...(await vi.importActual<object>('${PAGE}')) }))\n`,
  'apps/web/tests/ui/other.test.ts': "import path from 'node:path'\n// import '@/page'\n",
}

let root: string
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'import-graph-'))
  for (const [rel, text] of Object.entries(FILES)) write(rel, text)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

function write(rel: string, text: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}
const reach = (changed: string[], extra: string[] = []) =>
  testsReaching(root, changed, { files: [...Object.keys(FILES), ...extra] })
const tests = (...changed: string[]) => {
  const r = reach(changed)
  if ('fallback' in r) throw new Error(r.fallback)
  return [...r.tests].map(f => path.basename(f)).sort()
}

describe('the tests a change reaches', () => {
  const PAGE_TESTS = ['actual.test.ts', 'lazy.test.ts', 'page.test.tsx']

  it('follows an alias, a relative path, a lazy import and importActual, never a comment', () => {
    expect(tests('apps/web/src/page.tsx')).toEqual(PAGE_TESTS)
  })

  it('follows a package by its name and its exports, whatever the app is called', () => {
    expect(tests('packages/kit-ui/src/ui/button.tsx')).toEqual(PAGE_TESTS)
    expect(tests('packages/shared/src/leave.ts')).toEqual(PAGE_TESTS)
  })

  it('finds a changed test itself, and nothing for a file no source imports', () => {
    expect(tests('apps/web/tests/ui/other.test.ts')).toEqual(['other.test.ts'])
    expect(tests('docs/guide.md')).toEqual([])
  })
})

describe('what is left to vitest', () => {
  it('a change that reaches a setup file a vitest config names', () => {
    expect(reach(['apps/web/src/store.ts'])).toEqual({
      fallback: 'the change reaches apps/web/tests/ui/setup.ts',
    })
  })

  it('a deleted source and a snapshot', () => {
    expect(reach(['apps/web/src/gone.ts'])).toHaveProperty('fallback')
    expect(reach(['apps/web/tests/ui/__snapshots__/page.test.tsx.snap'])).toHaveProperty('fallback')
  })

  it.each(['~/thing', './missing', '@/missing', '@my-app/shared-ui'])(
    'an import it cannot follow: %s',
    specifier => {
      const file = 'apps/web/src/odd.ts'
      write(file, `import '${specifier}'\n`)
      expect(reach(['apps/web/src/page.tsx'], [file])).toEqual({
        fallback: `cannot follow '${specifier}' in ${file}`,
      })
    }
  )
})
