/**
 * `pnpm examples add` (`packages/kit-tools/src/plugins/examples-add.mjs`) and the removal
 * of what it added: over a fixture tree holding a `packages/kit-examples` and an app's five lists.
 * Adding copies each file to its mirror root with the package specifiers rewritten, resolves what an
 * example requires, refuses a destination the app holds and a required feature it lacks; removing
 * gives the lists back byte for byte and names every copied file the app has edited since. Whether
 * the KIT's examples copy into a scanner-clean app is `apps/web/tests/kit-only/examples-add.test.ts`.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { planAdd, renderAddPlan, writeAdd } from '../../src/plugins/examples-add.mjs'
import {
  applyEdit,
  insertEdit,
  listExamples,
  planRemoval,
  recipeProblems,
  renderList,
  renderPlan,
  writePlan,
} from '../../src/plugins/internal/examples-lib.mjs'
import { KIT } from '../../src/setup/internal/rename-lib.mjs'

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'examples-add-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8')

/** The five lists as an app with no domains has them. */
const LISTS: Record<string, string> = {
  'apps/web/src/app.ts': `/** The app's domains. */

import type { AnyServerDomain } from '@rocketflare/kit-sdk/plugin-types'

export const APP_DOMAINS = [] as const satisfies readonly AnyServerDomain[]
`,
  'apps/web/src/app-ui.ts': `import type { AnyUiDomain } from '@rocketflare/kit-sdk/plugin-types'

export const APP_DOMAIN_UIS = [
  mine,
] as const satisfies readonly AnyUiDomain[]
`,
  'apps/web/src/app-schema.ts': `/** The app's tables. */
export {}
`,
  'packages/shared/src/app.ts': `import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'
import { mineShared } from './mine/index'

export const SHARED_DOMAINS = [mineShared] as const satisfies readonly SharedDomain[]

export const sharedDomains: readonly SharedDomain[] = SHARED_DOMAINS
`,
  'apps/cli/src/app.ts': `import type { AnyCliPlugin } from '@rocketflare/kit-cli/plugins/types'

export const APP_COMMANDS = [] as const satisfies readonly AnyCliPlugin[]
`,
}

/** The wiring of one example in the vocabulary of `packages/kit-tools/kit.json`. */
function wiring(id: string, name: string, cli = false) {
  return {
    edits: [
      { file: 'apps/web/src/app.ts', import: `import { ${name} } from './${id}'` },
      { file: 'apps/web/src/app.ts', entries: [name], in: 'APP_DOMAINS' },
      { file: 'apps/web/src/app-ui.ts', import: `import { ${name}Ui } from './${id}/ui'` },
      { file: 'apps/web/src/app-ui.ts', entries: [`${name}Ui`], in: 'APP_DOMAIN_UIS' },
      { file: 'apps/web/src/app-schema.ts', lines: [`export * from './${id}/db/schema'`] },
      {
        file: 'packages/shared/src/app.ts',
        import: `import { ${name}Shared } from './${id}/index'`,
      },
      { file: 'packages/shared/src/app.ts', entries: [`${name}Shared`], in: 'SHARED_DOMAINS' },
      ...(cli
        ? [
            { file: 'apps/cli/src/app.ts', import: `import { ${name}Cli } from './${id}'` },
            { file: 'apps/cli/src/app.ts', entries: [`${name}Cli`], in: 'APP_COMMANDS' },
          ]
        : []),
    ],
    run: ['node packages/kit-tools/bin/unit-doors.mjs'],
    flags: [id],
  }
}

function surface(id: string, name: string, extra: Record<string, unknown> = {}, cli = false) {
  return {
    id,
    kind: 'example',
    label: `The ${id} example`,
    anchor: `apps/web/src/${id}/index.ts`,
    copyFrom: `packages/kit-examples/src/${id}`,
    paths: [
      `apps/web/src/${id}/**`,
      `packages/shared/src/${id}/**`,
      `apps/cli/src/${id}/**`,
      `apps/web/tests/${id}/**`,
    ],
    wiring: wiring(id, name, cli),
    ...extra,
  }
}

const MANIFEST = {
  kit: { name: KIT.slug, repo: 'https://github.com/x/kit.git' },
  app: null,
  surfaces: [
    surface('ex-alpha', 'exAlpha', { requires: { surfaces: ['feature-k'] } }),
    surface('ex-beta', 'exBeta', { requires: { surfaces: ['ex-alpha'] } }, true),
    {
      id: 'feature-k',
      kind: 'optional-feature',
      anchor: 'apps/web/src/ui/pages/k/K.tsx',
      paths: ['apps/web/src/ui/pages/k/**'],
      remove: { edits: [], tables: ['k_rows'] },
    },
  ],
}

const PACKAGE: Record<string, string> = {
  'packages/kit-examples/src/ex-alpha/web/index.ts': `import { exAlphaShared } from '@rocketflare/kit-examples/ex-alpha/shared'
import { rows } from './db/schema'

export const exAlpha = { id: 'ex-alpha', shared: exAlphaShared, rows }
`,
  'packages/kit-examples/src/ex-alpha/web/db/schema.ts': `import { pgTable, text } from 'drizzle-orm/pg-core'
export const rows = pgTable('ex_alpha_rows', { id: text('id') })
`,
  'packages/kit-examples/src/ex-alpha/web/ui/index.ts': `export const exAlphaUi = { id: 'ex-alpha' }
`,
  'packages/kit-examples/src/ex-alpha/web/public.ts': `export const whoIsHere = () => []
`,
  'packages/kit-examples/src/ex-alpha/shared/index.ts': `export const exAlphaShared = { id: 'ex-alpha' }
`,
  'packages/kit-examples/tests/ex-alpha/api/alpha.test.ts': `import { exAlpha } from '@rocketflare/kit-examples/ex-alpha/web/index'
import { exAlphaShared } from '@rocketflare/kit-examples/ex-alpha/shared'
import { makeApp } from '@rocketflare/kit-testkit/app'

export { exAlpha, exAlphaShared, makeApp }
`,
  'packages/kit-examples/src/ex-beta/web/index.ts': `import { whoIsHere } from '@rocketflare/kit-examples/ex-alpha/web/public'
import { exBetaShared } from '@rocketflare/kit-examples/ex-beta/shared'

export const exBeta = { id: 'ex-beta', whoIsHere, shared: exBetaShared }
`,
  'packages/kit-examples/src/ex-beta/web/db/schema.ts': `export {}
`,
  'packages/kit-examples/src/ex-beta/web/ui/index.ts': `export const exBetaUi = { id: 'ex-beta' }
`,
  'packages/kit-examples/src/ex-beta/shared/index.ts': `export const exBetaShared = { id: 'ex-beta' }
`,
  'packages/kit-examples/src/ex-beta/cli/index.ts': `import { exBetaShared } from '@rocketflare/kit-examples/ex-beta/shared/index'
export const exBetaCli = { id: 'ex-beta', shared: exBetaShared }
`,
}

function checkout(extra: Record<string, string> = {}, manifest: unknown = MANIFEST) {
  return tree({
    '.rocketflare.json': JSON.stringify(manifest),
    'apps/web/src/ui/pages/k/K.tsx': 'export {}\n',
    ...LISTS,
    ...PACKAGE,
    ...extra,
  })
}

describe('examples add', () => {
  it('copies to the mirror roots, rewriting the package specifiers to the app’s', () => {
    const root = checkout()
    const plan = planAdd(root, MANIFEST, { ids: ['ex-alpha'] })
    expect(plan.refused).toEqual([])
    expect(plan.copies.map(c => c.to).sort()).toEqual([
      'apps/web/src/ex-alpha/db/schema.ts',
      'apps/web/src/ex-alpha/index.ts',
      'apps/web/src/ex-alpha/public.ts',
      'apps/web/src/ex-alpha/ui/index.ts',
      'apps/web/tests/ex-alpha/api/alpha.test.ts',
      'packages/shared/src/ex-alpha/index.ts',
    ])
    writeAdd(root, plan)
    expect(read(root, 'apps/web/src/ex-alpha/index.ts')).toContain(
      "from '@rocketflare/shared/ex-alpha/index'"
    )
    expect(read(root, 'apps/web/src/ex-alpha/index.ts')).toContain("from './db/schema'")
    const test = read(root, 'apps/web/tests/ex-alpha/api/alpha.test.ts')
    expect(test).toContain("from '@/ex-alpha/index'")
    expect(test).toContain("from '@testkit/app'")
    expect(read(root, 'apps/web/src/app.ts')).toContain(
      "import { exAlpha } from './ex-alpha'\n\nexport const APP_DOMAINS = [exAlpha] as const"
    )
    expect(read(root, 'apps/web/src/app-ui.ts')).toContain('  mine,\n  exAlphaUi,\n]')
    expect(read(root, 'apps/web/src/app-schema.ts')).toBe(
      "/** The app's tables. */\nexport {}\nexport * from './ex-alpha/db/schema'\n"
    )
    expect(read(root, 'packages/shared/src/app.ts')).toContain('[mineShared, exAlphaShared]')
  })

  it('brings what an example requires, first, and refuses a required feature the app lacks', () => {
    const root = checkout()
    const plan = planAdd(root, MANIFEST, { ids: ['ex-beta'] })
    expect(plan.refused).toEqual([])
    expect(plan.ids).toEqual(['ex-alpha', 'ex-beta'])
    expect(plan.pulled).toEqual(['ex-alpha'])
    expect(plan.copies.map(c => c.to)).toContain('apps/cli/src/ex-beta/index.ts')
    const cli = plan.copies.find(c => c.to === 'apps/cli/src/ex-beta/index.ts')
    expect(cli?.text).toContain("from '@rocketflare/shared/ex-beta/index'")
    expect(renderAddPlan(plan)).toContain('needed by the others')

    rmSync(path.join(root, 'apps/web/src/ui/pages/k/K.tsx'))
    expect(planAdd(root, MANIFEST, { ids: ['ex-beta'] }).refused).toEqual([
      "'ex-alpha' needs feature-k, which this checkout does not have (an optional feature removed from it: bring it back first)",
    ])
  })

  it('refuses an unknown id, a destination the app holds, and a file in no root', () => {
    const root = checkout({ 'apps/web/src/ex-alpha/public.ts': 'export const mine = 1\n' })
    expect(planAdd(root, MANIFEST, { ids: ['nope'] }).refused[0]).toMatch(
      /'nope' is not an example add can copy/
    )
    expect(planAdd(root, MANIFEST, { ids: ['ex-alpha'] }).refused).toEqual([
      expect.stringMatching(/already holds 1 file .*apps\/web\/src\/ex-alpha\/public\.ts/),
    ])
    const stray = checkout({ 'packages/kit-examples/src/ex-alpha/README.md': '# a\n' })
    expect(planAdd(stray, MANIFEST, { ids: ['ex-alpha'] }).refused).toEqual([
      expect.stringMatching(/README\.md sits in no example root/),
    ])
  })

  it('says an added example is added, and adds nothing twice', () => {
    const root = checkout()
    writeAdd(root, planAdd(root, MANIFEST, { all: true }))
    const rows = listExamples(root, MANIFEST)
    expect(rows.filter(r => r.kind === 'example').map(r => [r.id, r.state])).toEqual([
      ['ex-alpha', 'added'],
      ['ex-beta', 'added'],
    ])
    const again = planAdd(root, MANIFEST, { ids: ['ex-beta'] })
    expect(again.ids).toEqual([])
    expect(again.already).toEqual(['ex-beta'])
    expect(renderList(listExamples(checkout(), MANIFEST))).toMatch(/not added +ex-alpha/)
  })
})

describe('removing an added example', () => {
  it('leaves the five lists byte for byte as they were before the add', () => {
    const root = checkout()
    writeAdd(root, planAdd(root, MANIFEST, { all: true }))
    for (const [file, text] of Object.entries(LISTS)) expect(read(root, file)).not.toBe(text)
    const plan = planRemoval(root, MANIFEST, { all: true })
    expect(plan.refused).toEqual([])
    expect(plan.edited).toEqual([])
    expect(plan.flags).toEqual(['ex-alpha', 'ex-beta'])
    expect(plan.tables).toEqual(['ex_alpha_rows'])
    writePlan(root, plan)
    for (const [file, text] of Object.entries(LISTS)) expect(read(root, file), file).toBe(text)
    expect(existsSync(path.join(root, 'apps/web/src/ex-alpha'))).toBe(false)
    expect(existsSync(path.join(root, 'apps/cli/src/ex-beta'))).toBe(false)
  })

  it('names each copied file edited since the add, and the app’s own files among the paths', () => {
    const root = checkout()
    writeAdd(root, planAdd(root, MANIFEST, { ids: ['ex-alpha'] }))
    writeFileSync(path.join(root, 'apps/web/src/ex-alpha/public.ts'), 'export const x = 2\n')
    writeFileSync(path.join(root, 'apps/web/src/ex-alpha/extra.ts'), 'export {}\n')
    // A layout change alone is not an edit.
    writeFileSync(
      path.join(root, 'apps/web/src/ex-alpha/ui/index.ts'),
      "export const exAlphaUi = {\n  id: 'ex-alpha',\n}\n"
    )
    const plan = planRemoval(root, MANIFEST, { ids: ['ex-alpha'] })
    expect(plan.edited).toEqual([
      { file: 'apps/web/src/ex-alpha/extra.ts', why: 'not-copied' },
      { file: 'apps/web/src/ex-alpha/public.ts', why: 'edited' },
    ])
    expect(renderPlan(root, plan)).toContain(
      'apps/web/src/ex-alpha/public.ts — edited since it was added'
    )
  })

  it('refuses while another added example requires it', () => {
    const root = checkout()
    writeAdd(root, planAdd(root, MANIFEST, { all: true }))
    expect(planRemoval(root, MANIFEST, { ids: ['ex-alpha'] }).refused).toEqual([
      "'ex-alpha' is needed by ex-beta, which would be left behind — remove it in the same call (pnpm examples remove ex-beta ex-alpha)",
    ])
  })
})

describe("an example's eval suites", () => {
  const EVALS = {
    'packages/kit-examples/src/ex-alpha/evals/suites/ex-alpha/a.eval.ts': 'export {}\n',
    'packages/kit-examples/src/ex-alpha/evals/datasets/ex-alpha-a.jsonl': '{}\n',
  }
  const withEvals = {
    ...MANIFEST,
    surfaces: MANIFEST.surfaces.map(s =>
      s.id === 'ex-alpha'
        ? {
            ...s,
            paths: [
              ...(s.paths ?? []),
              'apps/evals/suites/ex-alpha/**',
              'apps/evals/datasets/ex-alpha-*.jsonl',
            ],
          }
        : s
    ),
  }

  it('are copied into apps/evals when the app has it, and removed with the example', () => {
    const root = checkout({ ...EVALS, 'apps/evals/package.json': '{}\n' }, withEvals)
    const plan = planAdd(root, withEvals, { ids: ['ex-alpha'] })
    expect(plan.skippedEvals).toEqual([])
    expect(plan.copies.map(c => c.to)).toEqual(
      expect.arrayContaining([
        'apps/evals/suites/ex-alpha/a.eval.ts',
        'apps/evals/datasets/ex-alpha-a.jsonl',
      ])
    )
    writeAdd(root, plan)
    const removal = planRemoval(root, withEvals, { ids: ['ex-alpha'] })
    expect(removal.refused).toEqual([])
    expect(removal.deletes).toContain('apps/evals/suites/ex-alpha/a.eval.ts')
    writePlan(root, removal)
    expect(existsSync(path.join(root, 'apps/evals/suites/ex-alpha'))).toBe(false)
    expect(existsSync(path.join(root, 'apps/evals/package.json'))).toBe(true)
  })

  it('are left out, in one line of the plan, when the app has no apps/evals; remove needs none', () => {
    const root = checkout(EVALS, withEvals)
    const plan = planAdd(root, withEvals, { ids: ['ex-alpha'] })
    expect(plan.refused).toEqual([])
    expect(plan.skippedEvals.sort()).toEqual([
      'apps/evals/datasets/ex-alpha-a.jsonl',
      'apps/evals/suites/ex-alpha/a.eval.ts',
    ])
    expect(plan.copies.some(c => c.to.startsWith('apps/evals/'))).toBe(false)
    expect(renderAddPlan(plan)).toContain('Leaves out 2 eval files: this app has no apps/evals')
    writeAdd(root, plan)
    expect(existsSync(path.join(root, 'apps/evals'))).toBe(false)
    const removal = planRemoval(root, withEvals, { ids: ['ex-alpha'] })
    expect(removal.refused).toEqual([])
    expect(removal.deletes.some(f => f.startsWith('apps/evals/'))).toBe(false)
    expect(removal.edited).toEqual([])
  })
})

describe('the wiring recipe', () => {
  it('is checked: copyFrom and wiring go together, and add can insert every edit', () => {
    for (const s of MANIFEST.surfaces) expect(recipeProblems(s)).toEqual([])
    const s = surface('ex-alpha', 'exAlpha')
    expect(recipeProblems({ ...s, wiring: undefined })).toEqual([
      'ex-alpha: copyFrom needs a wiring recipe (what add inserts)',
    ])
    expect(recipeProblems({ ...s, remove: {} })[0]).toMatch(/both wiring and remove/)
    expect(
      recipeProblems({
        ...s,
        wiring: { edits: [{ file: 'apps/web/src/app.ts', specifiers: ['exAlpha'] }] },
      })
    ).toEqual([
      'ex-alpha: wiring.edits[0]: add cannot insert it (wiring holds import, lines, entries)',
    ])
    expect(
      recipeProblems({ ...s, wiring: { edits: [{ file: 'apps/web/src/app.ts', import: 'x' }] } })
    ).toEqual([
      "ex-alpha: wiring.edits[0].import must be one line: import { name… } from '<specifier>'",
    ])
  })

  it('inserts each edit so that applying it gives the text back, and only once', () => {
    const cases: [string, Record<string, unknown>][] = [
      ['const L = []\n', { entries: ['a'], in: 'L' }],
      ['const L = [x]\n', { entries: ['a', 'b'], in: 'L' }],
      ['const L = [\n  x,\n  y,\n]\n', { entries: ['a'], in: 'L' }],
      ["import { x } from './x'\n\nexport const L = [x]\n", { import: "import { a } from './a'" }],
      ['/** h */\n', { lines: ["export * from './a/db/schema'"] }],
    ]
    for (const [text, raw] of cases) {
      const edit = { file: 'src/f.ts', ...raw }
      const once = insertEdit('src/f.ts', text, edit)
      expect(once.added.length, text).toBeGreaterThan(0)
      expect(insertEdit('src/f.ts', once.text, edit).added, text).toEqual([])
      expect(applyEdit('src/f.ts', once.text, edit).text, text).toBe(text)
    }
    expect(() => insertEdit('src/f.ts', 'const O = {}\n', { entries: ['a'], in: 'O' })).toThrow(
      /arrays only/
    )
  })
})
