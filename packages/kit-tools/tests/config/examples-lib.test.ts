/**
 * `pnpm examples` (`packages/kit-tools/src/plugins/internal/examples-lib.mjs`): which examples a checkout has and what needs
 * what, the removal plan (refused whole when a dependent would be left behind, a kept surface is
 * named or an id is unknown; an optional feature with a recipe by name only), and the six edit
 * kinds applied to source — each idempotent, each
 * reading the file with the parser rather than a regex. Everything runs over fixture trees;
 * whether the KIT's own recipes match the kit's files is `example-recipes.test.ts`. Kit-only, as
 * the tests of the kit's other tooling are: a copy runs the command and receives it tested.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyEdit,
  dropOrphanImports,
  editProblems,
  flagCleanupSql,
  keepModule,
  listExamples,
  planRemoval,
  recipeProblems,
  renderList,
  renderPlan,
  translateEdit,
  writeFlagMigration,
  writePlan,
} from '../../src/plugins/internal/examples-lib.mjs'
import { deriveNames, KIT } from '../../src/setup/internal/rename-lib.mjs'

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

/** A fixture checkout: `files` written under a fresh root. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'examples-lib-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

const APP = `/**
 * The app's units, one line each.
 */
import { alpha } from './alpha'
import { beta } from './beta'
import type { Unit } from './types'

export const APP_UNITS = [alpha, beta] as const satisfies readonly Unit[]
`

const SCHEMA = `/** The app's tables. */
export * from './alpha/db/schema'
`

const MANIFEST = {
  kit: { name: KIT.slug, repo: 'https://github.com/x/kit.git' },
  app: null,
  surfaces: [
    {
      id: 'alpha',
      kind: 'example',
      label: 'The alpha example',
      anchor: 'src/alpha/index.ts',
      paths: ['src/alpha/**', 'tests/alpha.test.ts'],
      registries: ['src/app.ts', 'src/schema.ts'],
      remove: {
        edits: [
          { file: 'src/app.ts', specifiers: ['alpha'] },
          { file: 'src/app.ts', entries: ['alpha'], in: 'APP_UNITS' },
          { file: 'src/schema.ts', lines: ["export * from './alpha/db/schema'"] },
        ],
        run: ['node packages/kit-tools/bin/regenerate.mjs'],
        steps: ['Delete the alpha rows by hand'],
      },
    },
    {
      id: 'beta',
      kind: 'example',
      label: 'The beta example, which calls alpha',
      anchor: 'src/beta/index.ts',
      paths: ['src/beta/**'],
      registries: ['src/app.ts'],
      requires: { surfaces: ['alpha'] },
      remove: {
        edits: [
          { file: 'src/app.ts', specifiers: ['beta'] },
          { file: 'src/app.ts', entries: ['beta'], in: 'APP_UNITS' },
        ],
      },
    },
    {
      id: 'model',
      kind: 'example',
      label: 'A document to rewrite',
      anchor: 'docs/MODEL.md',
      paths: ['docs/MODEL.md'],
      registries: [],
      remove: { keep: 'rewrite it for your app' },
    },
    { id: 'core-thing', kind: 'optional-feature', anchor: 'src/core.ts', paths: ['src/core.ts'] },
  ],
}

function checkout(manifest: unknown = MANIFEST) {
  return tree({
    '.rocketflare.json': JSON.stringify(manifest),
    'src/app.ts': APP,
    'src/schema.ts': SCHEMA,
    'src/core.ts': 'export const core = 1\n',
    'src/alpha/index.ts': 'export const alpha = { id: "alpha" }\n',
    'src/alpha/db/schema.ts':
      "import { pgTable, text } from 'drizzle-orm/pg-core'\nexport const alphaRows = pgTable('alpha_rows', { id: text('id') })\n",
    'src/beta/index.ts': 'export const beta = { id: "beta" }\n',
    'tests/alpha.test.ts': 'export {}\n',
    'tests/keep.test.ts': 'export {}\n',
    'docs/MODEL.md': '# Model\n',
  })
}

const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8')

describe('the list', () => {
  it('says what is present, kept and removed, and what needs what', () => {
    const root = checkout()
    const rows = listExamples(root, MANIFEST)
    expect(rows.map(r => [r.id, r.state])).toEqual([
      ['alpha', 'present'],
      ['beta', 'present'],
      ['model', 'keep'],
    ])
    expect(rows.find(r => r.id === 'alpha')?.neededBy).toEqual(['beta'])
    expect(rows.find(r => r.id === 'beta')?.needs).toEqual(['alpha'])
    expect(renderList(rows)).toContain('needs alpha')
    rmSync(path.join(root, 'src/beta'), { recursive: true })
    expect(listExamples(root, MANIFEST).find(r => r.id === 'beta')?.state).toBe('removed')
    expect(listExamples(root, MANIFEST).find(r => r.id === 'alpha')?.neededBy).toEqual([])
  })

  it('counts the plugin the kit vendors as its reference, and no other plugin', () => {
    const repo = 'https://github.com/x/kit.git'
    const manifest = {
      ...MANIFEST,
      surfaces: [
        { id: 'ref', kind: 'plugin', anchor: 'p/ref.json', source: { repo, subdir: '' } },
        { id: 'other', kind: 'plugin', anchor: 'p/o.json', source: { repo: 'https://x/o.git' } },
      ],
    }
    expect(listExamples(tree({}), manifest).map(r => [r.id, r.state])).toEqual([['ref', 'removed']])
  })
})

describe('the plan', () => {
  it('refuses an example a present one needs, unless both go in the same call', () => {
    const root = checkout()
    const alone = planRemoval(root, MANIFEST, { ids: ['alpha'] })
    expect(alone.refused).toEqual([expect.stringMatching(/'alpha' is needed by beta/)])
    expect(renderPlan(root, alone)).toMatch(/^Refused — nothing written/)
    const both = planRemoval(root, MANIFEST, { ids: ['beta', 'alpha'] })
    expect(both.refused).toEqual([])
    expect(both.ids).toEqual(['beta', 'alpha'])
  })

  it('refuses an unknown id and a kept surface by name; --all passes the kept one by', () => {
    const root = checkout()
    expect(planRemoval(root, MANIFEST, { ids: ['gamma'] }).refused).toEqual([
      expect.stringMatching(/'gamma' is not an example .*alpha, beta, model/),
    ])
    expect(planRemoval(root, MANIFEST, { ids: ['model'] }).refused).toEqual([
      "'model' is kept, not removed: rewrite it for your app",
    ])
    const all = planRemoval(root, MANIFEST, { all: true })
    expect(all.refused).toEqual([])
    expect(all.ids).toEqual(['alpha', 'beta'])
    expect(all.kept).toEqual([{ id: 'model', reason: 'rewrite it for your app' }])
  })

  it('removes an optional feature with a recipe by name only, naming its tables and migration', () => {
    const feature = {
      id: 'feature-gamma',
      kind: 'optional-feature',
      label: 'The gamma feature',
      anchor: 'src/gamma.ts',
      paths: ['src/gamma.ts'],
      registries: ['src/app.ts'],
      remove: {
        edits: [{ file: 'src/app.ts', lines: ['// gamma'] }],
        tables: ['gamma_rows'],
      },
    }
    const manifest = { ...MANIFEST, surfaces: [...MANIFEST.surfaces, feature] }
    const root = checkout(manifest)
    writeFileSync(path.join(root, 'src/gamma.ts'), 'export const gamma = 1\n')
    // `--all` is the examples: a feature is a capability, never demo content.
    expect(planRemoval(root, manifest, { all: true }).ids).toEqual(['alpha', 'beta'])
    const plan = planRemoval(root, manifest, { ids: ['feature-gamma'] })
    expect(plan.refused).toEqual([])
    expect(plan.features).toEqual(['feature-gamma'])
    expect(plan.deletes).toEqual(['src/gamma.ts'])
    expect(plan.tables).toEqual(['gamma_rows'])
    expect(renderPlan(root, plan)).toContain(
      'pnpm db:generate --name remove-feature-gamma   # read the SQL: DROP TABLE gamma_rows'
    )
    // A feature with no recipe is not the command's to remove.
    expect(planRemoval(root, manifest, { ids: ['core-thing'] }).refused).toEqual([
      expect.stringMatching(/'core-thing' is not an example or a removable feature/),
    ])
    const list = renderList(listExamples(root, manifest))
    expect(list).toMatch(/Features this checkout can remove[^\n]*\n\n {2}present +feature-gamma/)
    expect(list).not.toContain('core-thing')
  })

  it('refuses an example with no recipe, pointing at the upgrade and the by-hand route', () => {
    const manifest = {
      ...MANIFEST,
      surfaces: MANIFEST.surfaces.map(s => (s.id === 'beta' ? { ...s, remove: undefined } : s)),
    }
    expect(planRemoval(checkout(manifest), manifest, { ids: ['beta'] }).refused).toEqual([
      expect.stringMatching(/'beta' has no removal recipe.*kit:upgrade.*rf-adapt\/adapting\.md/),
    ])
  })

  it('lists the files, the edits, the tables, the commands and the steps — writing nothing', () => {
    const root = checkout()
    const plan = planRemoval(root, MANIFEST, { all: true })
    expect(plan.deletes).toEqual([
      'src/alpha/db/schema.ts',
      'src/alpha/index.ts',
      'src/beta/index.ts',
      'tests/alpha.test.ts',
    ])
    expect(plan.tables).toEqual(['alpha_rows'])
    expect(plan.run).toEqual(['node packages/kit-tools/bin/regenerate.mjs'])
    expect(plan.steps).toEqual(['Delete the alpha rows by hand'])
    const app = plan.writes.find(w => w.file === 'src/app.ts')
    expect(app?.after).toContain('export const APP_UNITS = [] as const satisfies readonly Unit[]')
    expect(app?.after).not.toMatch(/import \{ (alpha|beta) \}/)
    expect(app?.after).toContain(' * The app’s units'.replace('’', "'"))
    const text = renderPlan(root, plan)
    expect(text).toContain('pnpm db:generate --name remove-examples')
    expect(text).toContain('DROP TABLE alpha_rows')
    expect(text).toContain('src/alpha/  (2 files)')
    expect(text).toContain('Nothing written')
    expect(read(root, 'src/app.ts')).toBe(APP)
    expect(existsSync(path.join(root, 'src/alpha/index.ts'))).toBe(true)
  })

  it('applies: deletes, prunes the emptied directories, edits, and keeps a module a module', () => {
    const root = checkout()
    const written = writePlan(root, planRemoval(root, MANIFEST, { all: true }))
    expect(written.sort()).toEqual(['src/app.ts', 'src/schema.ts'])
    expect(existsSync(path.join(root, 'src/alpha'))).toBe(false)
    expect(existsSync(path.join(root, 'src/beta'))).toBe(false)
    expect(existsSync(path.join(root, 'tests/keep.test.ts'))).toBe(true)
    expect(read(root, 'src/schema.ts')).toBe("/** The app's tables. */\nexport {}\n")
    expect(read(root, 'src/app.ts')).toContain("import type { Unit } from './types'")
    // Run again: nothing left to do, nothing refused.
    const again = planRemoval(root, MANIFEST, { all: true })
    expect(again.ids).toEqual([])
    expect(again.absent).toEqual(['alpha', 'beta'])
    expect(renderPlan(root, again)).toMatch(/^Nothing to remove/)
  })

  it('removes a dependent alone and leaves what it needed', () => {
    const root = checkout()
    writePlan(root, planRemoval(root, MANIFEST, { ids: ['beta'] }))
    expect(read(root, 'src/app.ts')).toContain('export const APP_UNITS = [alpha] as const')
    expect(read(root, 'src/app.ts')).toContain("import { alpha } from './alpha'")
    expect(existsSync(path.join(root, 'src/alpha/index.ts'))).toBe(true)
  })

  it('reports an edit whose target is already gone, and a file that is gone, without failing', () => {
    const root = checkout()
    writeFileSync(path.join(root, 'src/app.ts'), 'export const APP_UNITS = [] as const\n')
    rmSync(path.join(root, 'src/schema.ts'))
    const plan = planRemoval(root, MANIFEST, { all: true })
    expect(plan.refused).toEqual([])
    expect(plan.writes.find(w => w.file === 'src/schema.ts')?.gone).toBe(true)
    expect(plan.writes.find(w => w.file === 'src/app.ts')?.results.map(r => r.found)).toEqual([
      [],
      [],
      [],
      [],
    ])
    expect(renderPlan(root, plan)).toMatch(/— \d+ edits?, \d+ already gone/)
    expect(renderPlan(root, plan, { verbose: true })).toContain('(already gone)')
  })
})

describe('the edits', () => {
  it('entries: an array element by value, an object member by key, multi-line or not', () => {
    const src = [
      "export const KEYS = ['a-b', 'c', 'd'] as const",
      'const REG = {',
      "  'a-b': first,",
      '  // the second',
      '  c: { nested: [1, 2] },',
      '  d,',
      '} satisfies Record<string, unknown>',
      '',
    ].join('\n')
    const keys = applyEdit('x.ts', src, { file: 'x.ts', entries: ['a-b'], in: 'KEYS' })
    expect(keys.text).toContain("export const KEYS = ['c', 'd'] as const")
    const reg = applyEdit('x.ts', src, { file: 'x.ts', entries: ['c', 'd'], in: 'REG' })
    expect(reg.found).toEqual(['c', 'd'])
    expect(reg.text).toContain("'a-b': first,\n}")
    expect(reg.text).not.toContain('the second')
    const none = applyEdit('x.ts', src, { file: 'x.ts', entries: ['zzz'], in: 'REG' })
    expect(none).toEqual({ text: src, found: [] })
    expect(() => applyEdit('x.ts', src, { file: 'x.ts', entries: ['a'], in: 'NOPE' })).toThrow(
      /no array or object literal named NOPE/
    )
  })

  it('entries: a member path, a tuple by its first element, an object by its id', () => {
    const src = [
      'const items = [KIT_NAV.home, KIT_NAV.chat, KIT_NAV.search]',
      'const mounts = [',
      "  ['/api/a', aRouter],",
      '  // the chat mount',
      "  ['/api/chat', chatRouter],",
      "  ['/api/b', bRouter, gate],",
      ']',
      'const SECTIONS = [',
      '  // feature-chat',
      "  { id: 'chat', order: 0 },",
      "  { id: 'team', order: 1 },",
      ']',
      '',
    ].join('\n')
    const nav = applyEdit('x.ts', src, {
      file: 'x.ts',
      entries: ['KIT_NAV.chat', 'KIT_NAV.search'],
      in: 'items',
    })
    expect(nav.text).toContain('const items = [KIT_NAV.home]\n')
    const mounts = applyEdit('x.ts', src, { file: 'x.ts', entries: ['/api/chat'], in: 'mounts' })
    expect(mounts.found).toEqual(['/api/chat'])
    expect(mounts.text).toContain("  ['/api/a', aRouter],\n  ['/api/b', bRouter, gate],\n]")
    const sections = applyEdit('x.ts', src, { file: 'x.ts', entries: ['chat'], in: 'SECTIONS' })
    expect(sections.text).toContain("const SECTIONS = [\n  { id: 'team', order: 1 },\n]")
  })

  it('routes: the JSX element by its path, with the comment right above it', () => {
    const src = [
      'export const App = () => (',
      '  <Routes>',
      '    <Route path="/" element={<Home />} />',
      '    {/* The chat page. */}',
      '    <Route',
      '      path="/chat/:id?"',
      '      element={',
      '        <Guard>',
      '          <ChatPage />',
      '        </Guard>',
      '      }',
      '    />',
      '    <Route path="/search" element={<SearchPage />} />',
      '  </Routes>',
      ')',
      '',
    ].join('\n')
    const out = applyEdit('x.tsx', src, { file: 'x.tsx', routes: ['/chat/:id?', '/search', '/x'] })
    expect(out.found).toEqual(['/chat/:id?', '/search'])
    expect(out.text).toBe(
      [
        'export const App = () => (',
        '  <Routes>',
        '    <Route path="/" element={<Home />} />',
        '  </Routes>',
        ')',
        '',
      ].join('\n')
    )
    expect(applyEdit('x.tsx', out.text, { file: 'x.tsx', routes: ['/search'] }).found).toEqual([])
  })

  it('entries: a property inside a call argument, and a whole list emptied', () => {
    const src = 'run({\n  agents: {\n    one: { a: 1 },\n    two: 2,\n  },\n  other: 1,\n})\n'
    const out = applyEdit('x.ts', src, { file: 'x.ts', entries: ['one', 'two'], in: 'agents' })
    expect(out.text).toBe('run({\n  agents: {\n    \n  },\n  other: 1,\n})\n')
  })

  it('specifiers: from every import and export list; a list left empty goes whole', () => {
    const src = [
      "import { a, b } from './ab'",
      "import { c } from './c'",
      "export type { A, B } from './types'",
      'export { a as aa, c }',
      '',
    ].join('\n')
    const out = applyEdit('x.ts', src, { file: 'x.ts', specifiers: ['a', 'c', 'B'] })
    // `a as aa` matches by its local name; `export { a as aa, c }` loses both, so it goes whole.
    expect(out.text).toBe("import { b } from './ab'\nexport type { A } from './types'\n")
  })

  it('statements: the declaration, the comments above it, and every call chain on it', () => {
    const src = [
      '/** File header. */',
      "import { program } from './program'",
      '',
      '/** Members. */',
      "const members = program.command('members')",
      'members',
      "  .command('list')",
      '  .action(() => {})',
      '',
      "const keep = program.command('keep')",
      '',
    ].join('\n')
    const out = applyEdit('x.ts', src, { file: 'x.ts', statements: ['members'] })
    expect(out.found).toEqual(['members', 'members'])
    expect(out.text).toBe(
      "/** File header. */\nimport { program } from './program'\n\n\nconst keep = program.command('keep')\n"
    )
  })

  it('statements: never takes the file header with the first statement', () => {
    const src = '/** File header. */\nconst TEXT = `a\nb`\nexport const other = 1\n'
    const out = applyEdit('x.ts', src, { file: 'x.ts', statements: ['TEXT'] })
    expect(out.text).toBe('/** File header. */\nexport const other = 1\n')
  })

  it('lines and from/to: exact lines, and a block between two markers', () => {
    const src = 'a\n  // ---- one ----\nx\nend one\nb\n'
    expect(applyEdit('x.md', src, { file: 'x.md', lines: ['// ---- one ----'] }).text).toBe(
      'a\nx\nend one\nb\n'
    )
    expect(applyEdit('x.md', src, { file: 'x.md', from: '// ---- one', to: 'end one' }).text).toBe(
      'a\nb\n'
    )
    expect(applyEdit('x.md', src, { file: 'x.md', from: '// ---- two', to: 'end' }).found).toEqual(
      []
    )
    expect(() => applyEdit('x.md', src, { file: 'x.md', from: '// ---- one', to: 'zzz' })).toThrow(
      /no line after it starting "zzz"/
    )
  })

  it('drops an import the edits orphaned, and never one that was already unused', () => {
    const before =
      "import { z } from 'zod'\nimport { unused } from './u'\nexport const s = z.string()\n"
    const after = "import { z } from 'zod'\nimport { unused } from './u'\nexport {}\n"
    expect(dropOrphanImports('x.ts', before, after)).toBe(
      "import { unused } from './u'\nexport {}\n"
    )
  })

  it('gives a TypeScript file left with no import or export the module marker', () => {
    expect(keepModule('x.ts', '/** Tables. */\n')).toBe('/** Tables. */\nexport {}\n')
    expect(keepModule('x.ts', "export * from './a'\n")).toBe("export * from './a'\n")
    expect(keepModule('x.md', 'text\n')).toBe('text\n')
  })

  it('translates the kit’s names into a copy’s, file paths aside', () => {
    const names = deriveNames('acme-co', 'Acme Co')
    const edit = {
      file: `src/${KIT.slug}.ts`,
      specifiers: [`@${KIT.slug}/cli/ai`, `@${KIT.slug}/shared/ai`],
    }
    // The app's own packages take its scope; the contracts package and the sealed packages keep
    // the kit's, as every copy does.
    expect(translateEdit(edit, names)).toEqual({
      file: `src/${KIT.slug}.ts`,
      specifiers: ['@acme-co/cli/ai', `@${KIT.slug}/shared/ai`],
    })
    expect(translateEdit(edit, null)).toBe(edit)
  })
})

describe('recipe problems', () => {
  it('accepts the six kinds, a kept surface, commands, steps and tables', () => {
    for (const s of MANIFEST.surfaces) expect(recipeProblems(s)).toEqual([])
    expect(editProblems({ file: 'a.ts', from: 'x', to: 'y' })).toEqual([])
    expect(editProblems({ file: 'a.ts', statements: ['X'] })).toEqual([])
    expect(editProblems({ file: 'a.tsx', routes: ['/x'] })).toEqual([])
    expect(recipeProblems({ id: 's', remove: { tables: ['a_rows'] } })).toEqual([])
  })

  it('refuses a malformed recipe, naming what is wrong', () => {
    expect(recipeProblems({ id: 's', remove: { keep: '', edits: [] } })).toEqual([
      's: remove.keep must be the sentence saying why',
      's: remove: a kept surface has no edits or commands',
    ])
    expect(recipeProblems({ id: 's', remove: { run: ['rm -rf /'], extra: 1 } })).toEqual([
      's: remove.extra is not a key',
      "s: remove.run: 'rm -rf /' is not `node packages/kit-tools/bin/<command>.mjs [args]`",
    ])
    expect(editProblems({ file: '../a.ts', lines: ['x'], specifiers: ['y'] })).toEqual([
      "edit.file has a '..' path segment",
      'edit needs exactly one of import, lines, from, statements, specifiers, entries, routes (has lines, specifiers)',
    ])
    expect(editProblems({ file: 'a.md', statements: ['X'] })).toEqual([
      'edit: statements edits read source files only',
    ])
    expect(editProblems({ file: 'a.ts', entries: ['x'] })).toEqual(['edit.in must name the list'])
    expect(recipeProblems({ id: 's', remove: { tables: ['Bad-Name'] } })).toEqual([
      "s: remove.tables: 'Bad-Name' is not a table name",
    ])
  })
})

describe('feature flags', () => {
  // alpha and beta each register a flag; the removal deletes their rows through a migration.
  const FLAGGED = {
    ...MANIFEST,
    surfaces: MANIFEST.surfaces.map(s =>
      s.id === 'alpha' || s.id === 'beta'
        ? { ...s, remove: { ...s.remove, flags: [`${s.id}-flag`] } }
        : s
    ),
  }

  /** A migrations folder with one migration and its snapshot, as drizzle-kit leaves it. */
  function withMigrations(root: string) {
    const meta = path.join(root, 'apps/web/migrations/meta')
    mkdirSync(meta, { recursive: true })
    writeFileSync(path.join(root, 'apps/web/migrations/0000_init.sql'), 'CREATE TABLE x ();\n')
    writeFileSync(
      path.join(meta, '_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'postgresql',
        entries: [{ idx: 0, version: '7', when: 1, tag: '0000_init', breakpoints: true }],
      })
    )
    writeFileSync(
      path.join(meta, '0000_snapshot.json'),
      JSON.stringify({ id: 'snap-0', prevId: 'none', version: '7', tables: { x: {} } })
    )
    return root
  }

  it('names the flags in the plan, and says the migration deletes them and their overrides', () => {
    const root = checkout(FLAGGED)
    const plan = planRemoval(root, FLAGGED, { all: true })
    expect(plan.flags).toEqual(['alpha-flag', 'beta-flag'])
    const text = renderPlan(root, plan)
    expect(text).toContain(
      'apps/web/migrations/<next>_remove-examples-flags.sql — deletes the feature flags alpha-flag, beta-flag'
    )
    expect(text).toContain('pnpm db:migrate   # also deletes the flags alpha-flag, beta-flag')
    // A surface with no flags plans none.
    expect(planRemoval(root, MANIFEST, { all: true }).flags).toEqual([])
  })

  it('writes the next migration as drizzle-kit --custom would: SQL, journal entry, chained snapshot', () => {
    const root = withMigrations(checkout(FLAGGED))
    const plan = planRemoval(root, FLAGGED, { all: true })
    const written = writeFlagMigration(root, plan, { now: 42, uuid: () => 'snap-1' })
    expect(written).toBe('apps/web/migrations/0001_remove-examples-flags.sql')
    expect(read(root, written ?? '')).toBe(flagCleanupSql(['alpha-flag', 'beta-flag']))
    expect(read(root, written ?? '')).toContain(
      `DELETE FROM "feature_flags" WHERE "key" IN ('alpha-flag', 'beta-flag');`
    )
    const journal = JSON.parse(read(root, 'apps/web/migrations/meta/_journal.json'))
    expect(journal.entries.at(-1)).toEqual({
      idx: 1,
      version: '7',
      when: 42,
      tag: '0001_remove-examples-flags',
      breakpoints: true,
    })
    // The schema did not change: the snapshot is the previous one, chained to it.
    expect(JSON.parse(read(root, 'apps/web/migrations/meta/0001_snapshot.json'))).toEqual({
      id: 'snap-1',
      prevId: 'snap-0',
      version: '7',
      tables: { x: {} },
    })
    expect(existsSync(path.join(root, 'apps/web/migrations/meta/0000_snapshot.json'))).toBe(false)
    // A second run (a half-finished removal) writes nothing more.
    expect(writeFlagMigration(root, plan)).toBeNull()
    expect(JSON.parse(read(root, 'apps/web/migrations/meta/_journal.json')).entries).toHaveLength(2)
  })

  it('writes nothing with no flags or no migrations folder, and refuses a malformed key', () => {
    const root = withMigrations(checkout())
    expect(writeFlagMigration(root, planRemoval(root, MANIFEST, { all: true }))).toBeNull()
    const bare = checkout(FLAGGED)
    expect(writeFlagMigration(bare, planRemoval(bare, FLAGGED, { all: true }))).toBeNull()
    expect(recipeProblems({ id: 's', remove: { flags: ["x'; drop table y"] } })).toEqual([
      "s: remove.flags: 'x'; drop table y' is not a feature flag key",
    ])
    expect(() => flagCleanupSql(['ok', 'B A D'])).toThrow(/not a feature flag key/)
  })
})
