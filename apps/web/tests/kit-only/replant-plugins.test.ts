/**
 * The replant's plugin step (`node scripts/replant.mjs plugins`) on git fixtures built in a
 * temporary directory: the replant kit (`fixtures/replant-kit.ts`) given a 0.51 release with the
 * plugin barrels and the kit's reference plugin as a tree, and a 1.0 release where that plugin is a
 * package; a fixture plugin repository whose two plugins are released as trees (and one, later, as
 * a package); a copy of 0.51 that removed the reference plugin, installed both published plugins
 * (one edited) and wrote one of its own across the three trees. Then `plant`, `carry`, `rewrite`
 * and `plugins --apply`: each plugin's files once, at the bytes asserted exactly; the barrels; the
 * records; the items exactly; the unit boundary checks; a second run writes and commits nothing;
 * the copy's checkout is byte-for-byte untouched.
 *
 * Nothing here reads the live tree's plugins, guidance or tests: every text is written by the test,
 * so a host with other plugins installed runs it the same. The workbench's own modules are used as
 * 1.0's (its rename, its barrel writer, its unit checks), as the command uses them.
 *
 * Kit-only: the replant is kit tooling.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  readUnits,
  unitFindings,
} from '../../../../packages/kit-tools/src/plugins/internal/units.mjs'
import {
  applyReplacements,
  deriveNames,
} from '../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import { pluginOrigin, remoteKeysOf, repoKey } from '../../../../scripts/replant/classify.mjs'
import {
  BARREL_FIRST,
  checkByPlugin,
  packageMajor,
  probeStatements,
  unrecordedPluginDirs,
  withBarrelFirst,
} from '../../../../scripts/replant/plugins-lib.mjs'
import { statePathOf } from '../../../../scripts/replant/state.mjs'
import { DAY, fakePnpm, git, replant, replantWorld, snapshot } from './fixtures/replant-kit'

const TINY_RENAME = `export function deriveNames(slug, display) {
  return { slug, display: display || slug, domain: slug + '.example.com' }
}
export function applyReplacements(text, names) {
  const out = text.replaceAll('Rocketflare', names.display).replaceAll('rocketflare', names.slug)
  return { text: out, total: out === text ? 0 : 1 }
}
export function isExcluded(rel) {
  return rel === 'CHANGELOG.md' || rel === 'LICENSE'
}
export function isBinary(buffer) {
  return buffer.includes(0)
}
`

const PLUGINS_URL = 'https://example.invalid/plugins.git'
const APP_URL = 'https://example.invalid/acme/desk.git'
const SLUG = 'acme-desk'

// ---- the barrels: 0.51's (beside the plugins' own `types.ts`) and 1.0's (the kit's types)

const listBarrel = (constName: string, type: string, from: string) =>
  `import type { ${type} } from '${from}'\n\nexport const ${constName} = [] as const satisfies readonly ${type}[]\n`
const BARRELS = (shape: 'old' | 'next') => ({
  'packages/shared/src/plugins/index.ts': listBarrel(
    'SHARED_PLUGINS',
    'SharedPlugin',
    shape === 'old' ? './types' : '@rocketflare/kit-contracts/plugins/types'
  ),
  'apps/web/src/plugins/server.ts': listBarrel(
    'SERVER_PLUGINS',
    'AnyServerPlugin',
    shape === 'old' ? './types' : '@rocketflare/kit-sdk/plugin-types'
  ),
  'apps/web/src/plugins/ui.ts': listBarrel(
    'UI_PLUGINS',
    'AnyUiPlugin',
    shape === 'old' ? './types' : '@rocketflare/kit-sdk/plugin-types'
  ),
  'apps/web/src/plugins/schema.ts': 'export {}\n',
  'apps/web/src/plugins/worker-exports.ts': 'export {}\n',
  'apps/cli/src/plugins/index.ts': listBarrel(
    'CLI_PLUGINS',
    'AnyCliPlugin',
    shape === 'old' ? './types' : '@rocketflare/kit-cli/plugins/types'
  ),
})

// ---- a plugin's three trees, in the kit's names (its release) -------------------------------

const pascal = (id: string) => id.replace(/(^|-)(\w)/g, (_m, _d, c: string) => c.toUpperCase())
const camel = (id: string) => pascal(id).replace(/^\w/, c => c.toLowerCase())

function pluginFiles(id: string): Record<string, string> {
  const c = camel(id)
  const web = `apps/web/src/plugins/${id}`
  return {
    [`${web}/plugin.json`]: `${JSON.stringify(
      {
        id,
        label: pascal(id),
        version: '1.0.0',
        anchor: `${web}/plugin.json`,
        paths: pathsOf(id),
        schema: { tables: [`${id}_items`] },
      },
      null,
      2
    )}\n`,
    [`${web}/index.ts`]: `import { ${c}Shared } from '@rocketflare/shared/plugins/${id}/index'\n\nexport const ${c}Server = { shared: ${c}Shared }\n`,
    [`${web}/ui/index.ts`]: `import { ${c}Shared } from '@rocketflare/shared/plugins/${id}/index'\n\nexport const ${c}Ui = { shared: ${c}Shared }\n`,
    [`${web}/ui/theme.css`]: `[data-theme='rocketflare-dark'] .${id} {\n  color: red;\n}\n`,
    [`${web}/tests/api/${id}.test.ts`]: `import { describe, expect, it } from 'vitest'\nimport { ${c}Server } from '../..'\n\ndescribe('${id}', () => {\n  it('is a plugin', () => {\n    expect(${c}Server.shared.id).toBe('${id}')\n  })\n})\n`,
    [`packages/shared/src/plugins/${id}/index.ts`]: `export const ${c}Shared = { id: '${id}', label: '${pascal(id)}' } as const\n`,
    [`apps/cli/src/plugins/${id}/index.ts`]: `/** \`rocketflare ${id} list\`: the plugin's CLI half. */\nexport const ${c}Cli = { id: '${id}' }\n`,
    [`docs/plugins/${id}/README.md`]: `# ${pascal(id)}\n\nRun \`rocketflare ${id} list\`. Its contracts are \`@rocketflare/shared/plugins/${id}\`.\n`,
  }
}
const pathsOf = (id: string) => [
  `apps/web/src/plugins/${id}/**`,
  `packages/shared/src/plugins/${id}/**`,
  `apps/cli/src/plugins/${id}/**`,
  `docs/plugins/${id}/**`,
]

// ---- the kit's reference plugin: a tree at 0.51, a package in 1.0 -----------------------------

const EXAMPLE_OLD = pluginFiles('example-feature')
const EXAMPLE_SURFACE_OLD = {
  id: 'example-feature',
  kind: 'plugin',
  label: 'The reference plugin',
  anchor: 'apps/web/src/plugins/example-feature/plugin.json',
  paths: pathsOf('example-feature'),
  source: { repo: 'https://github.com/rocketflare-dev/rocketflare.git', subdir: '' },
}
const EXAMPLE_NEXT = {
  'packages/plugin-example-feature/package.json':
    '{ "name": "@rocketflare/plugin-example-feature", "version": "1.0.0" }\n',
  'packages/plugin-example-feature/plugin.json': '{ "id": "example-feature" }\n',
  'packages/plugin-example-feature/src/server.ts': 'export const exampleFeatureServer = {}\n',
}
const EXAMPLE_SURFACE_NEXT = {
  id: 'example-feature',
  kind: 'plugin',
  label: 'The reference plugin',
  package: '@rocketflare/plugin-example-feature',
  anchor: 'packages/plugin-example-feature/plugin.json',
  paths: ['packages/plugin-example-feature/**'],
  source: { repo: 'https://github.com/rocketflare-dev/rocketflare.git', subdir: '' },
}

const SHARED_PACKAGE = `${JSON.stringify({ name: '@rocketflare/shared', exports: { './*': './src/*.ts' } }, null, 2)}\n`

const OLD = {
  'scripts/lib/rename-lib.mjs': TINY_RENAME,
  'packages/shared/package.json': SHARED_PACKAGE,
  'apps/web/migrations/meta/_journal.json': `${JSON.stringify({ version: '7', dialect: 'postgresql', entries: [{ idx: 0, version: '7', when: 1, tag: '0000_init', breakpoints: true }] }, null, 2)}\n`,
  'apps/web/tsconfig.json': `${JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } })}\n`,
  ...BARRELS('old'),
  ...EXAMPLE_OLD,
}
const NEXT: Record<string, string | null> = {
  ...BARRELS('next'),
  ...Object.fromEntries(Object.keys(EXAMPLE_OLD).map(p => [p, null])),
  ...EXAMPLE_NEXT,
}

// ---- the copy -------------------------------------------------------------------------------

const TASKS_EDIT = 'export const tasksLimit = 10\n'

/** The fixture plugin repository: glossary and tasks released as trees, glossary later a package. */
function pluginRepo(): { dir: string; commits: Record<string, string> } {
  const dir = mkdtempSync(path.join(tmpdir(), 'rf-rpplugins-'))
  const run = (...args: string[]) => git(dir, ...args)
  run('init', '-q')
  run('remote', 'add', 'origin', PLUGINS_URL)
  const commits: Record<string, string> = {}
  for (const id of ['glossary', 'tasks']) {
    const root = `plugins/${id}`
    const files = {
      ...Object.fromEntries(Object.entries(pluginFiles(id)).map(([p, t]) => [`${root}/${p}`, t])),
      [`${root}/rocketflare-plugin.json`]: `${JSON.stringify({ id, version: '1.0.0', repo: PLUGINS_URL, anchor: `apps/web/src/plugins/${id}/plugin.json`, paths: pathsOf(id) }, null, 2)}\n`,
    }
    for (const [p, t] of Object.entries(files)) write(dir, p, t)
    run('add', '-A')
    run('commit', '-q', '-m', `${id} 1.0.0`)
    run('tag', `${id}-v1.0.0`)
    commits[id] = run('rev-parse', 'HEAD')
  }
  // glossary 2.0.0: a plugin package (`plugin.json` and `package.json`, no tree manifest).
  rmSync(path.join(dir, 'plugins/glossary/rocketflare-plugin.json'))
  write(dir, 'plugins/glossary/plugin.json', '{ "id": "glossary" }\n')
  write(dir, 'plugins/glossary/package.json', '{ "name": "@rocketflare/plugin-glossary" }\n')
  run('add', '-A')
  run('commit', '-q', '-m', 'glossary 2.0.0, a package')
  run('tag', 'glossary-v2.0.0')
  return { dir, commits }
}

function write(root: string, rel: string, text: string) {
  const abs = path.join(root, rel)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, text)
}

const tiny = (text: string) =>
  text.replaceAll('Rocketflare', 'Acme Desk').replaceAll('rocketflare', SLUG)
/** 1.0's names for the copy, as its plugin command writes a release in them. */
const NAMES = deriveNames(SLUG, 'Acme Desk')
const in10 = (text: string) => applyReplacements(text, NAMES).text

const surfaceOf = (id: string, source: object, extra: object = {}) => ({
  id,
  kind: 'plugin',
  label: pascal(id),
  anchor: `apps/web/src/plugins/${id}/plugin.json`,
  paths: pathsOf(id),
  registries: Object.keys(BARRELS('old')),
  source,
  installedAt: DAY,
  minKit: '0.51.0',
  ...extra,
})

let world: ReturnType<typeof replantWorld>
let plugins: ReturnType<typeof pluginRepo>
let copyRoot = ''
let wt = ''
let before = ''
let planned = ''
let planOut = ''
let applyOut = ''
let copyPluginFiles: string[] = []
let pnpmBin = ''

beforeAll(() => {
  world = replantWorld({
    old: OLD,
    next: NEXT,
    surfaces: { old: [EXAMPLE_SURFACE_OLD], next: [EXAMPLE_SURFACE_NEXT] },
  })
  plugins = pluginRepo()
  const { copy, wt: w } = world.freshCopy()
  copyRoot = copy.root
  wt = w
  git(copyRoot, 'remote', 'add', 'origin', APP_URL)
  // (d) the reference plugin removed.
  for (const p of Object.keys(EXAMPLE_OLD)) copy.write(p, null)
  // (b) glossary as released, (c) tasks with one edited file: both in the app's 0.x names.
  for (const id of ['glossary', 'tasks'])
    for (const [p, t] of Object.entries(pluginFiles(id))) copy.write(p, tiny(t))
  copy.write(
    'apps/web/src/plugins/tasks/index.ts',
    `${tiny(pluginFiles('tasks')['apps/web/src/plugins/tasks/index.ts'])}\n${TASKS_EDIT}`
  )
  // (a) the app's own plugin, across the three trees, written in the app's names.
  for (const [p, t] of Object.entries(pluginFiles('notes'))) copy.write(p, tiny(t))
  // The barrels name all three, as 0.51's `plugin add` left them.
  const lines: Record<string, (id: string) => string> = {
    'packages/shared/src/plugins/index.ts': id =>
      `import { ${camel(id)}Shared } from './${id}/index'`,
    'apps/web/src/plugins/server.ts': id => `import { ${camel(id)}Server } from './${id}'`,
    'apps/web/src/plugins/ui.ts': id => `import { ${camel(id)}Ui } from './${id}/ui'`,
    'apps/cli/src/plugins/index.ts': id => `import { ${camel(id)}Cli } from './${id}'`,
  }
  for (const [file, line] of Object.entries(lines)) {
    const text = readFileSync(path.join(copyRoot, file), 'utf8')
    copy.write(file, `${['glossary', 'notes', 'tasks'].map(line).join('\n')}\n${text}`)
  }
  const m = JSON.parse(readFileSync(path.join(copyRoot, '.rocketflare.json'), 'utf8'))
  m.surfaces = [
    ...m.surfaces.filter((s: { id: string }) => s.id !== 'example-feature'),
    surfaceOf('glossary', {
      repo: PLUGINS_URL,
      subdir: 'plugins/glossary',
      version: '1.0.0',
      commit: plugins.commits.glossary,
    }),
    surfaceOf('tasks', {
      repo: PLUGINS_URL,
      subdir: 'plugins/tasks',
      version: '1.0.0',
      commit: plugins.commits.tasks,
    }),
    // 0.51 recorded an app's own plugin as any other: its repository (the app's) and a commit.
    surfaceOf('notes', { repo: APP_URL, subdir: '', version: '0.1.0', commit: '0'.repeat(40) }),
  ]
  copy.write('.rocketflare.json', `${JSON.stringify(m, null, 2)}\n`)
  copy.commit('the plugins')
  copyPluginFiles = git(copyRoot, 'ls-files')
    .split('\n')
    .filter(p => /\/(glossary|tasks|notes)\//.test(p))
    .sort()

  pnpmBin = fakePnpm()
  const p = replant(
    ['plant', copyRoot, '--kit', world.kit.dir, '--worktree', wt, '--apply', '--install'],
    { PATH: `${pnpmBin}${path.delimiter}${process.env.PATH}` }
  )
  if (p.code !== 0) throw new Error(p.out)
  for (const step of ['carry', 'rewrite']) {
    const r = replant([step, wt, '--apply'])
    if (r.code !== 0) throw new Error(`${step}: ${r.out}`)
  }
  // The rewrite writes its report and commits nothing: the run commits it, as a person would.
  if (git(wt, 'status', '--porcelain')) {
    git(wt, 'add', '-A')
    git(wt, 'commit', '-q', '-m', 'the rewrite')
  }
  before = snapshot(copyRoot)
  planned = git(wt, 'rev-parse', 'HEAD')
  planOut = replant(['plugins', wt, '--plugin-source', plugins.dir]).out
  const a = replant(['plugins', wt, '--apply', '--plugin-source', plugins.dir])
  applyOut = a.out
  if (a.code !== 0) throw new Error(a.out)
}, 120_000)

afterAll(() => {
  world?.cleanup()
  if (plugins) rmSync(plugins.dir, { recursive: true, force: true })
  if (pnpmBin) rmSync(pnpmBin, { recursive: true, force: true })
})

const read = (rel: string) => readFileSync(path.join(wt, rel), 'utf8')
const state = () => JSON.parse(readFileSync(statePathOf(wt, '1.0.0'), 'utf8'))

describe('replant plugins', () => {
  it('as a plan lists each plugin and writes nothing', () => {
    expect(planOut).toContain('• glossary (external): ')
    expect(planOut).toContain('• tasks (external): ')
    expect(planOut).toContain('• notes (app): ')
    expect(planOut).not.toContain('example-feature')
    expect(planOut).toContain('Nothing was written. `--apply` carries them.')
  })

  it('applied, commits one plugin each with its trailers', () => {
    const log = (key: string) =>
      git(wt, 'log', `--format=%(trailers:key=${key},valueonly)`, `${planned}..HEAD`)
        .split('\n')
        .filter(Boolean)
        .reverse()
    expect(log('Replant-Phase')).toEqual(['plugins/glossary', 'plugins/tasks', 'plugins/notes'])
    expect(git(wt, 'status', '--porcelain')).toBe('')
    // The fixture's 1.0 has no plugin command and no generator: both checks say so.
    expect(applyOut).toContain('plugin check: not run (the worktree has no plugin command)')
    expect(applyOut).toContain('db:generate probe: not run')
  })

  it("carries each plugin's files once, at the same paths", () => {
    const now = git(wt, 'ls-files')
      .split('\n')
      .filter(p => /\/(glossary|tasks|notes)\//.test(p))
      .sort()
    expect(now).toEqual(copyPluginFiles)
  })

  it('writes an unedited published plugin as 1.0 writes its release', () => {
    for (const [rel, text] of Object.entries(pluginFiles('glossary'))) {
      if (rel.endsWith('.test.ts')) continue
      expect(read(rel), rel).toBe(in10(text))
    }
    expect(read('apps/web/src/plugins/glossary/ui/theme.css')).toContain("'rocketflare-dark'")
    expect(read('apps/web/src/plugins/glossary/index.ts')).toContain(
      "from '@rocketflare/shared/plugins/glossary/index'"
    )
    expect(read('apps/cli/src/plugins/glossary/index.ts')).toContain('`acme-desk glossary list`')
  })

  it("keeps an edited plugin's edit, with the kit's names given back", () => {
    const text = read('apps/web/src/plugins/tasks/index.ts')
    expect(text).toContain(TASKS_EDIT)
    expect(text).toContain("from '@rocketflare/shared/plugins/tasks/index'")
    expect(text).not.toContain(`@${SLUG}/`)
  })

  it("rewrites the app's own plugin and records it as the app's", () => {
    expect(read('apps/web/src/plugins/notes/index.ts')).toContain(
      "from '@rocketflare/shared/plugins/notes/index'"
    )
    expect(read('apps/web/src/plugins/notes/ui/theme.css')).toContain("'rocketflare-dark'")
    const m = JSON.parse(read('.rocketflare.json'))
    const byId = new Map(m.surfaces.map((s: { id: string }) => [s.id, s]))
    expect(byId.get('notes')).toMatchObject({ appOwned: true, source: { repo: APP_URL } })
    expect(byId.get('glossary')).toMatchObject({
      source: { repo: PLUGINS_URL, commit: plugins.commits.glossary, subdir: 'plugins/glossary' },
    })
    expect(byId.get('glossary')).not.toHaveProperty('appOwned')
    // The plant removed 1.0's reference plugin, which the copy had removed.
    expect(existsSync(path.join(wt, 'packages/plugin-example-feature'))).toBe(false)
  })

  it('loads the plugin API first in a server test that enters the plugin', () => {
    const t = read('apps/web/src/plugins/glossary/tests/api/glossary.test.ts')
    expect(t.split('\n').filter(l => l.startsWith('import'))[0]).toBe(BARREL_FIRST)
  })

  it('writes the barrel lines in 1.0 shape', () => {
    expect(read('apps/web/src/plugins/server.ts')).toBe(
      "import type { AnyServerPlugin } from '@rocketflare/kit-sdk/plugin-types'\nimport { glossaryServer } from './glossary'\nimport { notesServer } from './notes'\nimport { tasksServer } from './tasks'\n\nexport const SERVER_PLUGINS = [\n  glossaryServer,\n  notesServer,\n  tasksServer,\n] as const satisfies readonly AnyServerPlugin[]\n"
    )
    expect(read('apps/cli/src/plugins/index.ts')).toContain("import { tasksCli } from './tasks'")
    expect(read('packages/shared/src/plugins/index.ts')).toContain(
      "import { notesShared } from './notes/index'"
    )
    // No plugin ships a schema half here: the schema barrel is 1.0's, as planted.
    expect(read('apps/web/src/plugins/schema.ts')).toBe('export {}\n')
  })

  it('records exactly the items, a diff beside the state for the edit', () => {
    const items = state()
      .items.filter((i: { kind: string }) => i.kind.startsWith('plugin'))
      .map(
        (i: { kind: string; state: string; paths: string[] }) =>
          `${i.kind} ${i.state} ${i.paths.join(',')}`
      )
      .sort()
    expect(items).toEqual(
      [
        'plugin done ',
        'plugin done ',
        'plugin done ',
        // The four barrels the copy edited (shared, server, ui, cli), finished by the last commit.
        'plugin-barrel done ',
        'plugin-barrel done ',
        'plugin-barrel done ',
        'plugin-barrel done ',
        'plugin-edit deferred apps/web/src/plugins/tasks/index.ts',
        'plugin-package-major deferred ',
        'plugin-test-order deferred apps/web/src/plugins/glossary/tests/api/glossary.test.ts',
        'plugin-test-order deferred apps/web/src/plugins/notes/tests/api/notes.test.ts',
        'plugin-test-order deferred apps/web/src/plugins/tasks/tests/api/tasks.test.ts',
      ].sort()
    )
    const s = state()
    const major = s.items.find((i: { kind: string }) => i.kind === 'plugin-package-major')
    expect(major.source.detail).toEqual({
      tag: 'glossary-v2.0.0',
      version: '2.0.0',
      command: 'pnpm plugin upgrade glossary --to 2.0.0',
    })
    const edit = s.items.find((i: { kind: string }) => i.kind === 'plugin-edit')
    const diff = readFileSync(path.join(wt, edit.source.diff), 'utf8')
    expect(diff).toContain('+export const tasksLimit = 10')
    // The barrel files the inventory listed as edited are done with the last plugin's commit.
    const last = git(wt, 'rev-parse', 'HEAD')
    const barrels = s.items.filter((i: { kind: string }) => i.kind === 'plugin-barrel')
    expect(barrels.length).toBeGreaterThan(0)
    for (const b of barrels) expect(b).toMatchObject({ state: 'done', commit: last })
  })

  it("passes the unit boundary checks: no plugin reaches another's internals", () => {
    const manifest = JSON.parse(read('.rocketflare.json'))
    const units = readUnits(wt, { manifest })
    expect(units.map(u => u.id).sort()).toEqual(['glossary', 'notes', 'tasks'])
    expect(unitFindings(wt, { manifest, units })).toEqual([])
  })

  it('run again, writes and commits nothing', () => {
    const head = git(wt, 'rev-parse', 'HEAD')
    const r = replant(['plugins', wt, '--apply', '--plugin-source', plugins.dir])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('Every plugin is carried: nothing to write.')
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(wt, 'status', '--porcelain')).toBe('')
  })

  it("leaves the copy's checkout and refs as they were", () => {
    expect(snapshot(copyRoot)).toBe(before)
    expect(existsSync(path.join(copyRoot, '.upgrade'))).toBe(false)
  })
})

describe('the plugin step’s rules', () => {
  it('tells the kit’s, the app’s own and a published plugin apart', () => {
    const opts = {
      kitRepo: repoKey('https://github.com/rocketflare-dev/rocketflare.git'),
      pinPluginIds: new Set(['example-feature']),
      copyRepos: remoteKeysOf(`origin\tgit@github.com:acme/desk.git (fetch)\n`),
    }
    expect(pluginOrigin({ id: 'example-feature', source: { repo: 'x' } }, opts)).toBe('kit')
    expect(
      pluginOrigin({ id: 'notes', source: { repo: 'https://github.com/acme/desk' } }, opts)
    ).toBe('app')
    expect(pluginOrigin({ id: 'notes', source: { repo: '.' } }, opts)).toBe('app')
    expect(pluginOrigin({ id: 'notes' }, opts)).toBe('app')
    expect(pluginOrigin({ id: 'a', source: { repo: PLUGINS_URL } }, opts)).toBe('external')
  })

  it('finds a package release only after the installed version', () => {
    const shapes: Record<string, { package: boolean; tree: boolean }> = {
      'a-v1.0.0': { package: false, tree: true },
      'a-v2.0.0': { package: true, tree: false },
      'a-v1.5.0': { package: false, tree: true },
    }
    const tags = [...Object.keys(shapes), 'b-v9.0.0']
    const shapeAt = (t: string) => shapes[t]
    expect(packageMajor({ id: 'a', installed: '1.0.0', tags, shapeAt })).toEqual({
      tag: 'a-v2.0.0',
      version: '2.0.0',
      command: 'pnpm plugin upgrade a --to 2.0.0',
    })
    expect(packageMajor({ id: 'a', installed: '2.0.0', tags, shapeAt })).toBeNull()
  })

  it('puts the plugin API first only in a server test that leaves its tests folder', () => {
    const root = 'apps/web/src/plugins/a/tests/'
    const leaves = "import { x } from '../../services/x'\n"
    expect(withBarrelFirst(`${root}api/x.test.ts`, leaves, root)?.split('\n')[2]).toBe(BARREL_FIRST)
    expect(withBarrelFirst(`${root}ui/x.test.tsx`, leaves, root)).toBeNull()
    expect(
      withBarrelFirst(`${root}api/x.test.ts`, "import { h } from '../helpers'\n", root)
    ).toBeNull()
    expect(withBarrelFirst(`${root}api/helpers.ts`, leaves, root)).toBeNull()
  })

  it('sorts a generated migration by whose table each statement names', () => {
    const sql =
      'CREATE TABLE "a_items" ("id" uuid);--> statement-breakpoint\nALTER TABLE "users" DROP COLUMN "x";--> statement-breakpoint\nALTER TABLE "users" ADD COLUMN "y" text;'
    const out = probeStatements(sql, new Map([['a', ['a_items']]]))
    expect(out.map(s => [s.plugin, Boolean(s.destructive)])).toEqual([
      ['a', false],
      [null, true],
      [null, false],
    ])
  })

  it('files plugin check findings under their plugin', () => {
    const by = checkByPlugin(
      {
        failures: [{ id: 'a:egress:x', message: 'fails' }],
        warnings: [
          { id: 'kit', message: 'apps/web/src/plugins/b/x.ts: warned' },
          { id: 'z', message: 'other' },
        ],
      },
      ['a', 'b']
    )
    expect(by.get('a')?.failures).toEqual(['fails'])
    expect(by.get('b')?.warnings).toEqual(['apps/web/src/plugins/b/x.ts: warned'])
    expect(by.get('')?.warnings).toEqual(['other'])
  })

  it('names a plugin folder the committed records do not', () => {
    expect(
      unrecordedPluginDirs(
        ['apps/web/src/plugins/a/plugin.json', 'apps/web/src/plugins/b/plugin.json'],
        [{ id: 'a' }]
      )
    ).toEqual(['apps/web/src/plugins/b/'])
  })
})
