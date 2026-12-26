// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * The replant's plugin step (`node scripts/replant.mjs plugins`) on git fixtures built in a
 * temporary directory: the replant kit (`fixtures/replant-kit.ts`) given a 0.51 release with the
 * plugin barrels and the kit's reference plugin as a tree, and a 1.0 release where that plugin is a
 * package and whose plugin command is a stub that records how it is run; a fixture plugin
 * repository whose three plugins are released as trees at 1.0.0 and as packages at 2.0.0 (two for
 * kit 1.x, one for kit 2 only); a copy of 0.51 that removed the reference plugin, installed the
 * three published plugins (one edited a little, one rewritten) and wrote one of its own across the
 * three trees. Then `plant`, `carry`, `rewrite` and `plugins --apply`: each published plugin that
 * has a package release for 1.0 installed by `plugin add` from its clone, the copy's edits to it
 * items to re-make on the package; the app's own carried as a tree and handed to `plugin convert`;
 * the one with no package for 1.0 not carried, an item naming the ways out, until the agent's
 * `--own` carries it as the app's own; the records; the items exactly; a second run writes and
 * commits nothing; the copy's checkout is byte-for-byte untouched.
 *
 * Nothing here reads the live tree's plugins, guidance or tests: every text is written by the test,
 * so a host with other plugins installed runs it the same. The workbench's own modules are used as
 * 1.0's (its rename, its barrel writer, its unit checks), as the command uses them.
 *
 * Kit-only: the replant is kit tooling.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  BARRELS as BARREL_FILES,
  BARREL_KINDS,
  normaliseBarrel,
} from '../../../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import { importGoneReason, observeImports } from '../../../../scripts/replant/auto-close.mjs'
import {
  copyRepoKeys,
  itemId,
  localRemoteDir,
  pluginOrigin,
  remoteKeysOf,
  repoKey,
} from '../../../../scripts/replant/classify.mjs'
import { gateBiomeArgs, gateBiomeFlags } from '../../../../scripts/replant/common.mjs'
import { assignFiles } from '../../../../scripts/replant/next-done.mjs'
import {
  carriedScaffoldPaths,
  checkByPlugin,
  divergence,
  groupConvertLeft,
  packageRelease,
  probeStatements,
  settleRewriteItems,
  unrecordedPluginDirs,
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
    ...(id === 'tasks' ? { [TASKS_SKILL]: SKILL_TEXT('1.0.0') } : {}),
  }
}
/** tasks ships a skill: its tree release at `.claude/skills/`, its package under `skills/`. */
const TASKS_SKILL = '.claude/skills/tasks/SKILL.md'
const SKILL_TEXT = (v: string) => `# tasks ${v}\n\nThe tasks skill.\n`
const pathsOf = (id: string) => [
  `apps/web/src/plugins/${id}/**`,
  `packages/shared/src/plugins/${id}/**`,
  `apps/cli/src/plugins/${id}/**`,
  `docs/plugins/${id}/**`,
  ...(id === 'tasks' ? ['.claude/skills/tasks/**'] : []),
]

/**
 * 1.0's plugin command, a stub: it records every run (`REPLANT_PLUGIN_LOG`), `add <dir>@<tag>`
 * copies the release's folder to `packages/plugin-<id>/` and records its surface, `convert <id>`
 * writes the package's manifest and leaves one item for the author (exit 3), `check` passes.
 */
const PLUGIN_STUB = `import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const args = process.argv.slice(2)
if (process.env.REPLANT_PLUGIN_LOG) appendFileSync(process.env.REPLANT_PLUGIN_LOG, JSON.stringify(args) + '\\n')
const m = JSON.parse(readFileSync('.rocketflare.json', 'utf8'))
const save = () => writeFileSync('.rocketflare.json', JSON.stringify(m, null, 2) + '\\n')
const put = (rel, bytes) => { mkdirSync(path.dirname(rel), { recursive: true }); writeFileSync(rel, bytes) }
if (args[0] === 'add') {
  const at = args[1].lastIndexOf('@')
  const dir = args[1].slice(0, at)
  const tag = args[1].slice(at + 1)
  const sub = args.includes('--subdir') ? args[args.indexOf('--subdir') + 1] : ''
  const show = f => execFileSync('git', ['show', tag + ':' + f], { cwd: dir })
  const pj = JSON.parse(show((sub ? sub + '/' : '') + 'plugin.json').toString())
  const files = execFileSync('git', ['ls-tree', '-r', '--name-only', tag, '--', sub || '.'], { cwd: dir, encoding: 'utf8' }).split('\\n').filter(Boolean)
  // The package's skill lands at .claude/skills/<id>/, and an install never overwrites a file.
  const skill = (sub ? sub + '/' : '') + 'skills/' + pj.id + '/SKILL.md'
  const skillAt = '.claude/skills/' + pj.id + '/SKILL.md'
  const taken = files.includes(skill) && existsSync(skillAt) ? [skillAt + ': the app has its own file there'] : []
  if (!args.includes('--apply')) {
    console.log(JSON.stringify({ command: 'add', id: pj.id, status: taken.length ? 'refused' : 'planned', refusals: taken.length ? [{ code: 'path-taken', details: taken }] : [] }))
    process.exit(taken.length ? 7 : 0)
  }
  if (taken.length) process.exit(7)
  if (files.includes(skill)) put(skillAt, show(skill))
  for (const f of files) put('packages/plugin-' + pj.id + '/' + (sub ? f.slice(sub.length + 1) : f), show(f))
  m.surfaces.push({ id: pj.id, kind: 'plugin', anchor: 'packages/plugin-' + pj.id + '/plugin.json', package: '@rocketflare/plugin-' + pj.id, paths: ['packages/plugin-' + pj.id + '/**'], source: { repo: dir, subdir: sub, version: pj.version }, kit: pj.kit })
  save()
  console.log('installed ' + pj.id + ' ' + pj.version)
} else if (args[0] === 'convert') {
  const id = args[1]
  put('packages/plugin-' + id + '/plugin.json', JSON.stringify({ id, version: '1.0.0', kit: '>=1.0.0 <2' }) + '\\n')
  const tree = 'apps/web/src/plugins/' + id + '/'
  const placed = execFileSync('git', ['ls-files', tree], { encoding: 'utf8' }).split('\\n').filter(Boolean).map(from => ({ from, to: 'packages/plugin-' + id + '/src/' + from.slice(tree.length), role: 'engine' }))
  console.log(JSON.stringify({ id, dir: 'packages/plugin-' + id, placed, left: [{ file: 'apps/web/src/plugins/' + id + '/index.ts', to: 'packages/plugin-' + id + '/src/index.ts', kind: 'host-import', line: 1, specifier: '@/db', detail: 'a host module' }] }))
  process.exit(3)
} else if (args[0] === 'check') {
  console.log(JSON.stringify({ ok: true, failures: [], warnings: [] }))
} else process.exit(2)
`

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
  // A kit module 1.0 removed, which the app's own plugin imports.
  'apps/web/src/db/index.ts': 'export const db = {}\n',
  ...BARRELS('old'),
  ...EXAMPLE_OLD,
}
const NEXT: Record<string, string | null> = {
  ...BARRELS('next'),
  'packages/kit-tools/bin/plugin.mjs': PLUGIN_STUB,
  ...Object.fromEntries(Object.keys(EXAMPLE_OLD).map(p => [p, null])),
  ...EXAMPLE_NEXT,
  'apps/web/src/db/index.ts': null,
}

// ---- the copy -------------------------------------------------------------------------------

const TASKS_EDIT = 'export const tasksLimit = 10\n'
const PUBLISHED = ['glossary', 'tasks', 'wiki']
/** Each 2.0.0 package's `kit` range: wiki's is for a later kit, so no release of it fits 1.0. */
const RANGES: Record<string, string> = {
  glossary: '>=1.0.0 <2',
  tasks: '>=1.0.0 <2',
  wiki: '>=2.0.0 <3',
}

/**
 * The fixture plugin repository: glossary, tasks and wiki released as trees at 1.0.0, then each
 * as a plugin package at 2.0.0 (`plugin.json` and `package.json`, its code under `src/`).
 */
function pluginRepo(): { dir: string; commits: Record<string, string> } {
  const dir = mkdtempSync(path.join(tmpdir(), 'rf-rpplugins-'))
  const run = (...args: string[]) => git(dir, ...args)
  run('init', '-q')
  run('remote', 'add', 'origin', PLUGINS_URL)
  const commits: Record<string, string> = {}
  for (const id of PUBLISHED) {
    const root = `plugins/${id}`
    const files = {
      // A tree release holds its skills under `skills/`; the install copied them to `.claude/skills/`.
      ...Object.fromEntries(
        Object.entries(pluginFiles(id)).map(([p, t]) => [
          `${root}/${p.replace(/^\.claude\/skills\//, 'skills/')}`,
          t,
        ])
      ),
      [`${root}/rocketflare-plugin.json`]: `${JSON.stringify({ id, version: '1.0.0', repo: PLUGINS_URL, anchor: `apps/web/src/plugins/${id}/plugin.json`, paths: pathsOf(id) }, null, 2)}\n`,
    }
    for (const [p, t] of Object.entries(files)) write(dir, p, t)
    run('add', '-A')
    run('commit', '-q', '-m', `${id} 1.0.0`)
    run('tag', `${id}-v1.0.0`)
    commits[id] = run('rev-parse', 'HEAD')
  }
  for (const id of PUBLISHED) {
    rmSync(path.join(dir, `plugins/${id}`), { recursive: true, force: true })
    const c = camel(id)
    write(
      dir,
      `plugins/${id}/plugin.json`,
      `${JSON.stringify({ id, version: '2.0.0', kit: RANGES[id] })}\n`
    )
    write(
      dir,
      `plugins/${id}/package.json`,
      `{ "name": "@rocketflare/plugin-${id}", "version": "2.0.0" }\n`
    )
    write(dir, `plugins/${id}/src/index.ts`, `export const ${c}Server = { id: '${id}' }\n`)
    if (id === 'tasks') write(dir, 'plugins/tasks/skills/tasks/SKILL.md', SKILL_TEXT('2.0.0'))
    write(
      dir,
      `plugins/${id}/src/contracts/index.ts`,
      `export const ${c}Shared = { id: '${id}' }\n`
    )
    run('add', '-A')
    run('commit', '-q', '-m', `${id} 2.0.0, a package`)
    run('tag', `${id}-v2.0.0`)
  }
  return { dir, commits }
}

function write(root: string, rel: string, text: string) {
  const abs = path.join(root, rel)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, text)
}

const tiny = (text: string) =>
  text.replaceAll('Rocketflare', 'Acme Desk').replaceAll('rocketflare', SLUG)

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
let ownOut = ''
let afterFirst = ''
let pnpmBin = ''
let logFile = ''
const WIKI_REWRITE = 'export const wikiServer = { pages: 1, rewrittenByTheApp: true }\n'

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
  // (b) glossary as released, (c) tasks with one edited file and one added, (e) wiki rewritten:
  // all in the app's 0.x names.
  for (const id of PUBLISHED)
    for (const [p, t] of Object.entries(pluginFiles(id))) copy.write(p, tiny(t))
  copy.write(
    'apps/web/src/plugins/tasks/index.ts',
    `${tiny(pluginFiles('tasks')['apps/web/src/plugins/tasks/index.ts'])}\n${TASKS_EDIT}`
  )
  copy.write('apps/web/src/plugins/tasks/extra.ts', 'export const tasksExtra = 1\n')
  // tasks' docs as the copy left them: an edited README and a note it added. A published plugin's
  // docs are its repository's, so neither is an edit to re-make (F21).
  copy.write(
    'docs/plugins/tasks/README.md',
    `${tiny(pluginFiles('tasks')['docs/plugins/tasks/README.md'])}\nprevious: 1.0.0\n`
  )
  copy.write('docs/plugins/tasks/upgrades/unreleased.md', '# Unreleased\n')
  copy.write('apps/web/src/plugins/wiki/index.ts', WIKI_REWRITE)
  copy.write('apps/web/src/plugins/wiki/ui/index.ts', 'export const wikiUi = { app: true }\n')
  // (a) the app's own plugin, across the three trees, written in the app's names.
  for (const [p, t] of Object.entries(pluginFiles('notes'))) copy.write(p, tiny(t))
  // Its index imports a kit module 1.0 removed: the import rewrite leaves it, and so does convert.
  copy.write(
    'apps/web/src/plugins/notes/index.ts',
    `import { db } from '@/db'\n${tiny(pluginFiles('notes')['apps/web/src/plugins/notes/index.ts'])}export const notesDb = db\n`
  )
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
    copy.write(file, `${['glossary', 'notes', 'tasks', 'wiki'].map(line).join('\n')}\n${text}`)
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
    surfaceOf('wiki', {
      repo: PLUGINS_URL,
      subdir: 'plugins/wiki',
      version: '1.0.0',
      commit: plugins.commits.wiki,
    }),
    // 0.51 recorded an app's own plugin as any other: its repository (the app's) and a commit.
    surfaceOf('notes', { repo: APP_URL, subdir: '', version: '0.1.0', commit: '0'.repeat(40) }),
  ]
  copy.write('.rocketflare.json', `${JSON.stringify(m, null, 2)}\n`)
  copy.commit('the plugins')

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
  // The guidance step carries a plugin's skill as the copy had it, before the plugin step.
  write(wt, TASKS_SKILL, SKILL_TEXT('1.0.0'))
  // ...and its docs, which the plugin step drops for a published package (F21).
  write(wt, 'docs/plugins/tasks/upgrades/unreleased.md', '# Unreleased\n')
  git(wt, 'add', '-A')
  git(wt, 'commit', '-q', '-m', 'the guidance')
  before = snapshot(copyRoot)
  planned = git(wt, 'rev-parse', 'HEAD')
  logFile = path.join(pnpmBin, 'plugin-runs.log')
  const env = { REPLANT_PLUGIN_LOG: logFile }
  planOut = replant(['plugins', wt, '--plugin-source', plugins.dir], env).out
  const a = replant(['plugins', wt, '--apply', '--plugin-source', plugins.dir], env)
  applyOut = a.out
  if (a.code !== 0) throw new Error(a.out)
  afterFirst = git(wt, 'rev-parse', 'HEAD')
  // The agent judges wiki diverged: the app's own plugin, not the published package.
  const o = replant(
    ['plugins', wt, '--apply', '--plugin-source', plugins.dir, '--own', 'wiki'],
    env
  )
  ownOut = o.out
  if (o.code !== 0) throw new Error(o.out)
}, 120_000)

afterAll(() => {
  world?.cleanup()
  if (plugins) rmSync(plugins.dir, { recursive: true, force: true })
  if (pnpmBin) rmSync(pnpmBin, { recursive: true, force: true })
})

const read = (rel: string) => readFileSync(path.join(wt, rel), 'utf8')
const state = () => JSON.parse(readFileSync(statePathOf(wt, '1.0.0'), 'utf8'))

const runs = () =>
  readFileSync(logFile, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l) as string[])
const phases = (from: string, to = 'HEAD') =>
  git(wt, 'log', '--format=%(trailers:key=Replant-Phase,valueonly)', `${from}..${to}`)
    .split('\n')
    .filter(Boolean)
    .reverse()

describe('replant plugins', () => {
  it('as a plan says how each is carried and writes nothing', () => {
    expect(planOut).toContain('• glossary (external): the published package 2.0.0, by `plugin add`')
    expect(planOut).toContain('• tasks (external): the published package 2.0.0, by `plugin add`')
    expect(planOut).toContain('• wiki (external): NOT carried (an item says why)')
    expect(planOut).toContain(
      'no package release of wiki admits kit 1.0.0 (the newest, 2.0.0, declares "kit": ">=2.0.0 <3")'
    )
    expect(planOut).toContain("or carry it as the app's own plugin with --own wiki")
    expect(planOut).toMatch(/• notes \(app\): the app's own: \d+ file\(s\) to write/)
    // The divergence the agent judges from: tasks changed one file and added one (its docs, which
    // are its repository's, count for neither).
    expect(planOut).toContain('the copy changed 1 of its 9 file(s)')
    expect(planOut).toContain(
      "the copy's 2 doc file(s) under docs/plugins/tasks/ dropped: a published plugin's docs are its repository's"
    )
    expect(planOut).not.toContain('example-feature')
    expect(planOut).toContain('Nothing was written. `--apply` carries them.')
  })

  it('installs each published package with 1.0’s own plugin add, from the clone', () => {
    const adds = runs().filter(r => r[0] === 'add' && r.includes('--apply'))
    expect(adds).toEqual([
      [
        'add',
        `${plugins.dir}@glossary-v2.0.0`,
        '--subdir',
        'plugins/glossary',
        '--apply',
        '--allow-dirty',
      ],
      [
        'add',
        `${plugins.dir}@tasks-v2.0.0`,
        '--subdir',
        'plugins/tasks',
        '--apply',
        '--allow-dirty',
      ],
    ])
    expect(read('packages/plugin-glossary/plugin.json')).toContain('"version":"2.0.0"')
    expect(read('packages/plugin-tasks/src/index.ts')).toBe(
      "export const tasksServer = { id: 'tasks' }\n"
    )
    // A dry run first: the skill the guidance step carried is where the package's lands, so it
    // goes (the copy's edit to it would be its item), and the add lays the release's there.
    expect(runs().filter(r => r[0] === 'add' && !r.includes('--apply'))).toContainEqual([
      'add',
      `${plugins.dir}@tasks-v2.0.0`,
      '--subdir',
      'plugins/tasks',
      '--allow-dirty',
      '--json',
    ])
    expect(read(TASKS_SKILL)).toBe(SKILL_TEXT('2.0.0'))
    expect(git(wt, 'log', '--format=%B', `${planned}..${afterFirst}`)).toContain(
      `the copy's ${TASKS_SKILL} removed before the add`
    )
    // No tree of a published plugin is written: its package is the plugin.
    for (const id of ['glossary', 'tasks'])
      expect(existsSync(path.join(wt, `apps/web/src/plugins/${id}`)), id).toBe(false)
  })

  it('commits one plugin each with its trailers; one with no package for 1.0 waits', () => {
    expect(phases(planned, afterFirst)).toEqual([
      'plugins/glossary',
      'plugins/tasks',
      'plugins/notes',
    ])
    expect(applyOut).toContain('Not carried: wiki')
    expect(applyOut).toContain('plugin check: passes')
    expect(applyOut).toContain('db:generate probe: not run')
    expect(git(wt, 'status', '--porcelain')).toBe('')
  })

  it("carries the app's own plugin as a tree, then hands it to plugin convert", () => {
    expect(runs().filter(r => r[0] === 'convert')).toEqual([
      ['convert', 'notes', '--apply', '--allow-dirty', '--json'],
      ['convert', 'wiki', '--apply', '--allow-dirty', '--json'],
    ])
    expect(read('apps/web/src/plugins/notes/index.ts')).toContain(
      "from '@rocketflare/shared/plugins/notes/index'"
    )
    expect(read('apps/web/src/plugins/notes/ui/theme.css')).toContain("'rocketflare-dark'")
    expect(existsSync(path.join(wt, 'packages/plugin-notes/plugin.json'))).toBe(true)
    const m = JSON.parse(read('.rocketflare.json'))
    const byId = new Map(m.surfaces.map((s: { id: string }) => [s.id, s]))
    expect(byId.get('notes')).toMatchObject({ appOwned: true, source: { repo: APP_URL } })
    expect(byId.get('glossary')).toMatchObject({
      anchor: 'packages/plugin-glossary/plugin.json',
      kit: '>=1.0.0 <2',
      source: { version: '2.0.0', subdir: 'plugins/glossary' },
    })
    expect(byId.get('glossary')).not.toHaveProperty('appOwned')
    // The plant removed 1.0's reference plugin, which the copy had removed.
    expect(existsSync(path.join(wt, 'packages/plugin-example-feature'))).toBe(false)
  })

  it('plants every barrel as the barrel writer writes it, byte for byte', () => {
    // The planted lines go through `addBarrelLine` (the plugin command's own writer); a barrel laid
    // out any other way — a blank line after the header, lines out of order — would be re-written
    // by the next `plugin add` of an app-owned package, an edit nobody made.
    const planted = BARREL_KINDS.filter(kind => existsSync(path.join(wt, BARREL_FILES[kind].file)))
    expect(planted.length).toBeGreaterThan(0)
    for (const kind of planted) {
      const text = read(BARREL_FILES[kind].file)
      expect(normaliseBarrel(text, kind), BARREL_FILES[kind].file).toBe(text)
    }
  })

  it('carries a diverged published plugin as the app’s own on --own, and records the choice', () => {
    expect(phases(afterFirst)).toEqual(['plugins/wiki'])
    expect(ownOut).toMatch(
      /✔ wiki: [0-9a-f]{12}, carried as own \(pnpm plugin convert wiki --apply: packages\/plugin-wiki, 1 item\(s\) left\)/
    )
    expect(read('apps/web/src/plugins/wiki/index.ts')).toBe(WIKI_REWRITE)
    const m = JSON.parse(read('.rocketflare.json'))
    expect(m.surfaces.find((s: { id: string }) => s.id === 'wiki')).toMatchObject({
      appOwned: true,
      source: { repo: PLUGINS_URL },
    })
    const body = git(wt, 'log', '-1', '--format=%B')
    expect(body).toContain(
      "published from https://example.invalid/plugins.git but carried as the app's own (--own)"
    )
    expect(body).toContain('Carried as: own.')
    expect(body).toContain(`Replant-Item: ${itemId('plugin-unresolved', 'wiki')}`)
    expect(body).not.toContain('Replant-Item: edited-')
    const items = state().items
    const carried = Object.fromEntries(
      items
        .filter((i: { kind: string }) => i.kind === 'plugin')
        .map((i: { source: { plugin: string; carriedAs: string } }) => [
          i.source.plugin,
          i.source.carriedAs,
        ])
    )
    expect(carried).toEqual({
      glossary: 'published',
      tasks: 'published',
      notes: 'own',
      wiki: 'own',
    })
    const tasks = items.find((i: { id: string }) => i.id === itemId('plugin', 'tasks'))
    expect(tasks.source.release).toEqual({ version: '2.0.0', tag: 'tasks-v2.0.0' })
    expect(tasks.source.divergence).toMatchObject({ edited: 1, added: 1 })
  })

  it('records exactly the items: each edit to re-make on the package, with its diff and home', () => {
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
        'plugin done ',
        // The four barrels the copy edited (shared, server, ui, cli), finished by the last commit.
        'plugin-barrel done ',
        'plugin-barrel done ',
        'plugin-barrel done ',
        'plugin-barrel done ',
        // notes' import of a module 1.0 removed: the rewrite and convert both leave it, one item
        // at the package path (never a second at the tree path convert moved).
        'plugin-convert-left todo packages/plugin-notes/src/index.ts',
        'plugin-convert-left todo packages/plugin-wiki/src/index.ts',
        'plugin-edit todo apps/web/src/plugins/tasks/extra.ts',
        // The 0.x path, and the package file the edit is re-made on.
        'plugin-edit todo apps/web/src/plugins/tasks/index.ts,packages/plugin-tasks/src/index.ts',
        'plugin-unresolved done ',
      ].sort()
    )
    const s = state()
    const edit = s.items.find(
      (i: { id: string; kind: string; paths: string[] }) =>
        i.kind === 'plugin-edit' && i.paths[0] === 'apps/web/src/plugins/tasks/index.ts'
    )
    expect(edit.source.detail.home).toEqual({
      kind: 'engine',
      path: 'packages/plugin-tasks/src/index.ts',
      guessed: false,
    })
    expect(edit.source.description).toContain('to re-make on packages/plugin-tasks/src/index.ts')
    const diff = readFileSync(path.join(wt, edit.source.diff), 'utf8')
    expect(diff).toContain('+export const tasksLimit = 10')
    const added = s.items.find(
      (i: { kind: string; paths: string[] }) =>
        i.kind === 'plugin-edit' && i.paths[0] === 'apps/web/src/plugins/tasks/extra.ts'
    )
    expect(added.source.detail).toMatchObject({ change: 'added', home: { kind: 'none' } })
    // A published plugin's docs are no edit of the app's: no item, and no copy of them left behind.
    expect(
      s.items.filter(
        (i: { kind: string; paths: string[] }) =>
          i.kind.startsWith('plugin') && i.paths.some(p => p.startsWith('docs/plugins/tasks/'))
      )
    ).toEqual([])
    expect(existsSync(path.join(wt, 'docs/plugins/tasks'))).toBe(false)
    // A batch decision on the edit owns the package file it re-makes the edit on.
    const owned = assignFiles(
      [{ id: edit.id, note: 'the limit re-made', nothing: false, also: [], files: [] }],
      s.items,
      ['packages/plugin-tasks/src/index.ts']
    )
    expect(owned.problems).toEqual([])
    expect(owned.byDecision.get(edit.id)).toEqual(['packages/plugin-tasks/src/index.ts'])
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
  it('runs plugin check only once every carried package is installed', () => {
    // The worktree installed before the plugins: a converted package's dependencies are not
    // linked yet, and plugin check would report every import of it as TS2307.
    mkdirSync(path.join(wt, 'node_modules'), { recursive: true })
    const pkg = 'packages/plugin-notes/package.json'
    write(
      wt,
      pkg,
      '{ "name": "@rocketflare/plugin-notes", "dependencies": { "@rocketflare/kit-sdk": "workspace:*" } }\n'
    )
    try {
      const before = replant(['plugins', wt, '--check', '--plugin-source', plugins.dir])
      expect(before.code, before.out).toBe(0)
      expect(before.out).toContain('The checks did not run')
      expect(before.out).toContain('@rocketflare/kit-sdk (packages/plugin-notes)')
      expect(before.out).not.toContain('plugin check: passes')
      // The install is an item of its own (#375): pnpm install, the lock committed, --check.
      const install = state().items.find((i: { id: string }) => i.id === 'plugins:install')
      expect(install).toMatchObject({
        kind: 'carry-leftover',
        state: 'todo',
        paths: ['pnpm-lock.yaml'],
      })
      expect(install.source.description).toContain('`pnpm install`')
      expect(install.source.description).toContain('--check')
      expect(before.out).toContain('the item plugins:install')
      write(wt, 'packages/plugin-notes/node_modules/@rocketflare/kit-sdk/package.json', '{}\n')
      const after = replant(['plugins', wt, '--check', '--plugin-source', plugins.dir])
      expect(after.out).toContain('plugin check: passes')
      expect(after.out).toContain('biome over the converted packages: not run')
      // Biome over each converted package: a finding the conversion carried is an item now,
      // settled once Biome passes, not first met by a later `done` or `finish`.
      const biome = path.join(wt, 'node_modules/.bin/biome')
      const fakeBiome = (fails: boolean) => {
        write(
          wt,
          'node_modules/.bin/biome',
          // A warning (an unused suppression) fails only under the gate's --error-on-warnings.
          `#!/bin/sh\ncase "$*" in *--error-on-warnings*plugin-notes*) ${fails ? 'echo "packages/plugin-notes/src/index.ts suppressions/unused"; exit 1' : 'exit 0'};; esac\nexit 0\n`
        )
        chmodSync(biome, 0o755)
      }
      fakeBiome(true)
      const lint = replant(['plugins', wt, '--check', '--plugin-source', plugins.dir])
      expect(lint.out).toContain('biome over the converted packages: FAILS in notes')
      const item = () =>
        state().items.find((i: { id: string }) => i.id === itemId('plugin-lint', 'notes'))
      // Its paths are the files Biome reported, not the package folder (which would own every
      // file of the package no other item names).
      expect(item()).toMatchObject({
        kind: 'plugin-lint',
        state: 'todo',
        paths: ['packages/plugin-notes/src/index.ts'],
      })
      expect(item().source.detail).toContain('suppressions/unused')
      fakeBiome(false)
      const clean = replant(['plugins', wt, '--check', '--plugin-source', plugins.dir])
      expect(clean.out).toContain('biome over the converted packages: passes')
      expect(item()).toMatchObject({ state: 'done', reason: 'no longer reported by the checks' })
    } finally {
      rmSync(path.join(wt, 'node_modules'), { recursive: true, force: true })
      rmSync(path.join(wt, 'packages/plugin-notes/node_modules'), { recursive: true, force: true })
      git(wt, 'checkout', '--', '.')
      git(wt, 'clean', '-fdq', '--', 'packages')
    }
  })
})

describe('the plugin step’s rules', () => {
  it('runs Biome with the gate’s lint flags', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'replant-biome-'))
    try {
      // The gate's lint step is the worktree's `pnpm lint`: its flags, else the gate's own.
      expect(gateBiomeFlags(dir)).toEqual(['--error-on-warnings'])
      write(
        dir,
        'package.json',
        JSON.stringify({
          scripts: { lint: 'biome check . --error-on-warnings --max-diagnostics=50' },
        })
      )
      expect(gateBiomeArgs(dir, ['packages/plugin-x'])).toEqual([
        'check',
        '--error-on-warnings',
        '--max-diagnostics=50',
        '--no-errors-on-unmatched',
        '--files-ignore-unknown=true',
        'packages/plugin-x',
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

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

  it('reads the app’s own plugins through a scratch clone whose origin is a local path', () => {
    // The scratch clone's origin is the copy's checkout; that checkout's origin is the copy's
    // repository, which the app's own plugins record.
    const remotes: Record<string, string> = {
      '/work/scratch': 'origin\t/work/copy (fetch)\norigin\t/work/copy (push)\n',
      '/work/copy': 'origin\tgit@github.com:acme/desk.git (fetch)\n',
    }
    const keys = copyRepoKeys('/work/scratch', d => remotes[d] ?? null)
    expect(keys).toContain(repoKey('https://github.com/acme/desk'))
    const opts = { kitRepo: null, pinPluginIds: new Set<string>(), copyRepos: keys }
    expect(
      pluginOrigin({ id: 'crm', source: { repo: 'https://github.com/acme/desk.git' } }, opts)
    ).toBe('app')
    // Before: only the local path, and every own plugin read as published.
    expect(
      pluginOrigin(
        { id: 'crm', source: { repo: 'https://github.com/acme/desk.git' } },
        { ...opts, copyRepos: remoteKeysOf(remotes['/work/scratch']) }
      )
    ).toBe('external')
    expect(localRemoteDir('file:///work/copy', '/x')).toBe('/work/copy')
    expect(localRemoteDir('../copy', '/work/scratch')).toBe('/work/scratch/../copy')
    expect(localRemoteDir('https://github.com/acme/desk.git', '/x')).toBeNull()
    expect(localRemoteDir('git@github.com:acme/desk.git', '/x')).toBeNull()
    // A cycle of local remotes ends.
    expect(
      copyRepoKeys('/a', d => (d === '/a' ? 'o\t/b (fetch)\n' : 'o\t/a (fetch)\n')).sort()
    ).toEqual(['/a', '/b'])
  })

  it('takes the newest package release whose kit range admits the release', () => {
    const shapes: Record<string, { package: boolean; tree: boolean; range: string | null }> = {
      'a-v1.0.0': { package: false, tree: true, range: null },
      'a-v4.0.0': { package: true, tree: false, range: '>=1.0.0 <2' },
      'a-v4.1.0': { package: true, tree: false, range: '>=1.0.0 <2' },
      'a-v5.0.0': { package: true, tree: false, range: '>=2.0.0 <3' },
    }
    const tags = [...Object.keys(shapes), 'b-v9.0.0']
    const shapeAt = (t: string) => shapes[t]
    expect(packageRelease({ id: 'a', tags, kit: '1.0.0', shapeAt })).toEqual({
      tag: 'a-v4.1.0',
      version: '4.1.0',
      range: '>=1.0.0 <2',
    })
    expect(packageRelease({ id: 'a', tags, kit: '3.0.0', shapeAt })).toEqual({
      problem:
        'no package release of a admits kit 3.0.0 (the newest, 5.0.0, declares "kit": ">=2.0.0 <3")',
    })
    expect(packageRelease({ id: 'a', tags: ['a-v1.0.0'], kit: '1.0.0', shapeAt })).toEqual({
      problem: 'no release of a is a plugin package',
    })
  })

  it('clears only the copy’s own files of the plugin from where its scaffold lands', () => {
    const plan = (...details: string[]) =>
      JSON.stringify({ refusals: [{ code: 'path-taken', details }] })
    const mine = new Set(['.claude/skills/a/SKILL.md'])
    expect(
      carriedScaffoldPaths(plan('.claude/skills/a/SKILL.md: the app has its own file there'), mine)
    ).toEqual(['.claude/skills/a/SKILL.md'])
    // Another of the app's files, or any other refusal, is left for the add to refuse.
    expect(
      carriedScaffoldPaths(
        plan(
          '.claude/skills/a/SKILL.md: the app has its own file there',
          'apps/web/src/x.ts: the app has its own file there'
        ),
        mine
      )
    ).toEqual([])
    expect(
      carriedScaffoldPaths(
        JSON.stringify({
          refusals: [
            {
              code: 'path-taken',
              details: ['.claude/skills/a/SKILL.md: the app has its own file there'],
            },
            { code: 'kit-range', details: [] },
          ],
        }),
        mine
      )
    ).toEqual([])
    expect(carriedScaffoldPaths('not json', mine)).toEqual([])
  })

  it('measures how far a copy diverged from a published plugin', () => {
    expect(
      divergence([
        { plugin: { status: 'identical' } },
        { plugin: { status: 'edited' }, edit: { added: 3, removed: 1 } },
        { plugin: { status: 'edited' }, edit: { added: 1, removed: 0 } },
        { plugin: { status: 'not-upstream' } },
      ])
    ).toEqual({ files: 4, edited: 2, added: 1, lines: 5 })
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

describe('the import-rewrite items of a converted plugin', () => {
  const TREE = 'apps/web/src/plugins/notes'
  const PKG = 'packages/plugin-notes/src'
  const rewrite = (file: string, line: number) => ({
    id: `r-${file}-${line}`,
    kind: 'plugin-rewrite',
    paths: [file],
    title: `${file}:${line}: \`db\` is not exported anywhere in 1.0`,
    detail: { line },
  })
  const placed = [
    { from: `${TREE}/index.ts`, to: `${PKG}/index.ts` },
    { from: `${TREE}/ui/page.ts`, to: `${PKG}/ui/page.ts` },
    // Scaffold: stays at its app path.
    { from: `${TREE}/routes.ts`, to: `${TREE}/routes.ts` },
  ]

  it('drops the one convert repeats, moves the rest to the package path, keeps a scaffold file', () => {
    const { items, dropped } = settleRewriteItems(
      [
        rewrite(`${TREE}/index.ts`, 1),
        rewrite(`${TREE}/ui/page.ts`, 3),
        rewrite(`${TREE}/routes.ts`, 2),
        { id: 'edit', kind: 'plugin-edit', paths: [`${TREE}/index.ts`], title: undefined },
      ],
      placed,
      [{ file: `${TREE}/index.ts`, line: 1 }]
    )
    expect(dropped).toEqual([`r-${TREE}/index.ts-1`])
    expect(items.map(i => [i.kind, i.paths[0], i.title ?? null])).toEqual([
      [
        'plugin-rewrite',
        `${PKG}/ui/page.ts`,
        `${PKG}/ui/page.ts:3: \`db\` is not exported anywhere in 1.0`,
      ],
      [
        'plugin-rewrite',
        `${TREE}/routes.ts`,
        `${TREE}/routes.ts:2: \`db\` is not exported anywhere in 1.0`,
      ],
      ['plugin-edit', `${TREE}/index.ts`, null],
    ])
  })

  it('folds a rewrite item into convert’s for the same file and specifier, at a shifted line', () => {
    // The rewrite's line is the 0.x text's; convert reads the rewritten text, four lines lower.
    const left = {
      file: `${TREE}/api/tools.ts`,
      to: `${PKG}/api/tools.ts`,
      kind: 'outside',
      line: 33,
      specifier: '@/plugins/api',
      detail: 'apps/web/src/plugins/api does not resolve',
    }
    const { items, dropped } = settleRewriteItems(
      [
        {
          id: 'r-29',
          kind: 'plugin-rewrite',
          paths: [`${TREE}/api/tools.ts`],
          title: `${TREE}/api/tools.ts:29: \`offerTools\` is the copy's own`,
          detail: { line: 29, specifier: '@/plugins/api' },
        },
        {
          id: 'cl-33',
          kind: 'plugin-convert-left',
          paths: [`${PKG}/api/tools.ts`],
          title: `${PKG}/api/tools.ts:33: \`plugin convert\` left outside ('@/plugins/api')`,
          detail: { left },
        },
      ],
      [{ from: `${TREE}/api/tools.ts`, to: `${PKG}/api/tools.ts` }],
      [left]
    )
    expect(dropped).toEqual(['r-29'])
    expect(items.map(i => i.id)).toEqual(['cl-33'])
    expect(items[0].title).toContain("the import rewrite: `offerTools` is the copy's own")
  })
})

describe('the items plugin convert leaves', () => {
  const PKG = 'packages/plugin-notes/src'
  const left = (
    file: string,
    line: number,
    kind = 'outside',
    specifier = '@/plugins/api/peers'
  ) => ({
    id: `cl-${file}-${line}`,
    kind: 'plugin-convert-left',
    paths: [`${PKG}/${file}`],
    title: `${PKG}/${file}:${line}: left`,
    detail: {
      left: {
        file: `apps/web/src/plugins/notes/${file}`,
        to: `${PKG}/${file}`,
        kind,
        line,
        specifier,
        detail: 'apps/web/src/plugins/api/peers does not resolve',
      },
    },
  })

  it('groups one import left the same way in many files into one item listing its sites', () => {
    const items = groupConvertLeft(
      [
        left('a.ts', 3),
        left('b.ts', 5),
        left('b.ts', 9),
        left('c.ts', 2, 'self-path', '__dirname'),
        left('d.ts', 2, 'self-path', '__dirname'),
        left('e.ts', 1, 'outside', '@/plugins/api'),
      ],
      'notes'
    )
    expect(items.map(i => [i.kind, i.paths])).toEqual([
      ['plugin-convert-left', [`${PKG}/a.ts`, `${PKG}/b.ts`]],
      ['plugin-convert-left', [`${PKG}/c.ts`]],
      ['plugin-convert-left', [`${PKG}/d.ts`]],
      ['plugin-convert-left', [`${PKG}/e.ts`]],
    ])
    expect(items[0].title).toContain(`at 3 sites, one fix: ${PKG}/a.ts:3; ${PKG}/b.ts:5,9`)
    expect(items[0].id).toBe(groupConvertLeft([left('x.ts', 1), left('y.ts', 1)], 'notes')[0].id)

    // `import-gone` closes the group once none of its files imports the specifier.
    const wt = mkdtempSync(path.join(tmpdir(), 'rf-group-'))
    mkdirSync(path.join(wt, PKG), { recursive: true })
    writeFileSync(path.join(wt, PKG, 'a.ts'), "import { allTables } from '@/plugins/api/peers'\n")
    writeFileSync(path.join(wt, PKG, 'b.ts'), "import { allTables } from '@/plugins/api/peers'\n")
    const group = { ...items[0], state: 'todo', source: { detail: items[0].detail } }
    const state = { items: [group], copy: {} }
    observeImports(state as never, wt)
    expect(importGoneReason(group as never, state as never, wt)).toBeNull()
    writeFileSync(
      path.join(wt, PKG, 'a.ts'),
      "import { allTables } from '@rocketflare/kit-sdk/db'\n"
    )
    expect(importGoneReason(group as never, state as never, wt)).toBeNull()
    writeFileSync(
      path.join(wt, PKG, 'b.ts'),
      "import { allTables } from '@rocketflare/kit-sdk/db'\n"
    )
    expect(importGoneReason(group as never, state as never, wt)).toContain('none of its 2 files')
    rmSync(wt, { recursive: true, force: true })
  })
})
