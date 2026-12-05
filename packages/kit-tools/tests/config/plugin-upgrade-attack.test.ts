/**
 * `plugin upgrade` against an app's edits to a tree plugin, case by case, from an attacking review:
 * each case states what the upgrade must do (never lose or overwrite the app's content, never
 * delete what the app still uses). Fixtures are real git repositories under the OS temp
 * directory; `KEEP_ATTACK=1` keeps them for inspection. The `config` project: no database.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const KIT_ROOT = path.resolve(__dirname, '../../../..')
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.test',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.test',
}
const git = (cwd: string, args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: gitEnv,
  }).trim()

let root: string
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'rf-plugin-upgrade-attack-'))
})
afterAll(() => {
  if (!process.env.KEEP_ATTACK) rmSync(root, { recursive: true, force: true })
})

const write = (dir: string, rel: string, text: string | Buffer) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const read = (dir: string, rel: string) => readFileSync(path.join(dir, rel), 'utf8')
const exists = (dir: string, rel: string) => existsSync(path.join(dir, rel))

function makeHost(name: string) {
  const host = path.join(root, name, 'host')
  mkdirSync(host, { recursive: true })
  for (const file of [
    'package.json',
    'biome.json',
    'docs/plugin-api.md',
    'docs/plugin-surface.json',
    'tsconfig.base.json',
    'apps/web/tsconfig.json',
    'apps/cli/tsconfig.json',
    'packages/shared/tsconfig.json',
    'apps/web/wrangler.toml',
    'apps/web/wrangler.staging.toml',
    'packages/shared/src/plugins/index.ts',
    'apps/web/src/plugins/server.ts',
    'apps/web/src/plugins/ui.ts',
    'apps/web/src/plugins/schema.ts',
    'apps/web/src/plugins/worker-exports.ts',
    'apps/cli/src/plugins/index.ts',
  ]) {
    mkdirSync(path.dirname(path.join(host, file)), { recursive: true })
    cpSync(path.join(KIT_ROOT, file), path.join(host, file))
  }
  cpSync(path.join(KIT_ROOT, 'packages/kit-tools'), path.join(host, 'packages/kit-tools'), {
    recursive: true,
    filter: src => !src.includes(`${path.sep}node_modules`),
  })
  const manifest = JSON.parse(readFileSync(path.join(KIT_ROOT, '.rocketflare.json'), 'utf8'))
  manifest.surfaces = manifest.surfaces.filter((s: { kind?: string }) => s.kind !== 'plugin')
  manifest.app = { slug: 'acme', display: 'Acme', domain: 'acme.example' }
  write(host, '.rocketflare.json', `${JSON.stringify(manifest, null, 2)}\n`)
  write(host, '.gitignore', '.upgrade/\n.rocketflare.local.json\nnode_modules/\n')
  mkdirSync(path.join(host, 'node_modules'))
  for (const parser of ['typescript6', 'oxc-parser']) {
    symlinkSync(
      realpathSync(path.join(KIT_ROOT, 'node_modules', parser)),
      path.join(host, 'node_modules', parser)
    )
  }
  git(host, ['init', '-q', '-b', 'main'])
  git(host, ['add', '.'])
  git(host, ['commit', '-q', '-m', 'host'])
  return host
}

const P = 'apps/web/src/plugins/orders'
const lines = (n: number, edit: Record<number, string> = {}) =>
  `${Array.from({ length: n }, (_, i) => edit[i + 1] ?? `export const line${i + 1} = ${i + 1}`).join('\n')}\n`
const skill = (name: string, body: string) =>
  `---\nname: ${name}\ndescription: Use the ${name} skill.\n---\n\n# ${name}\n\n${body}\n`
const PNG = (seed: number) =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, seed]), Buffer.alloc(64, seed)])

type Files = Record<string, string | Buffer | null>
function makePlugin(name: string, v1: Files, v2: Files, x1: object = {}, x2: object = {}) {
  const dir = path.join(root, name, 'plugin')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-q', '-b', 'main'])
  const release = (version: string, files: Files, extra: object) => {
    const manifest = `${JSON.stringify(
      {
        id: 'orders',
        label: 'Orders',
        version,
        repo: dir,
        subdir: '',
        minKit: '0.1.0',
        uses: {},
        skills: ['orders'],
        ...extra,
      },
      null,
      2
    )}\n`
    write(dir, 'rocketflare-plugin.json', manifest)
    write(dir, `${P}/plugin.json`, manifest)
    for (const [rel, text] of Object.entries(files)) {
      if (text === null) rmSync(path.join(dir, rel), { force: true })
      else write(dir, rel, text)
    }
    git(dir, ['add', '-A'])
    git(dir, ['commit', '-q', '-m', version])
    git(dir, ['tag', '-a', '-m', version, version])
  }
  release(
    '1.0.0',
    {
      [`${P}/index.ts`]: 'export {}\n',
      'skills/orders/SKILL.md': skill('orders', 'Step one.'),
      ...v1,
    },
    x1
  )
  release('1.1.0', v2, x2)
  return dir
}

function run(host: string, args: string[]) {
  const r = spawnSync(
    process.execPath,
    [path.join(host, 'packages/kit-tools/bin/plugin.mjs'), ...args],
    { cwd: host, encoding: 'utf8', env: gitEnv }
  )
  return { status: r.status, out: `${r.stdout ?? ''}\n${r.stderr ?? ''}`, stdout: r.stdout ?? '' }
}

/** Installs 1.0.0, lets `edit` change the app, commits, returns the host. */
function installed(name: string, plugin: string, edit: (host: string) => void) {
  const host = makeHost(name)
  const added = run(host, ['add', `${plugin}@1.0.0`, '--apply', '--allow-dirty'])
  expect(added.status, added.out).toBe(0)
  edit(host)
  git(host, ['add', '-A'])
  git(host, ['commit', '-q', '-m', 'app edits', '--allow-empty'])
  return host
}
const upgrade = (host: string, extra: string[] = []) =>
  run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply', ...extra])

describe('attack: plugin upgrade over app edits', () => {
  it('D1 a file the release ADDS at a path where the app already has its own file is not overwritten', () => {
    const plugin = makePlugin(
      'collide',
      {},
      { [`${P}/server/helpers.ts`]: 'export const helper = "release"\n' }
    )
    const host = installed('collide', plugin, h =>
      write(h, `${P}/server/helpers.ts`, 'export const helper = "app"\nexport const mine = 42\n')
    )
    const up = upgrade(host)
    // Either kept, or a conflict beside it: never silently replaced.
    expect(read(host, `${P}/server/helpers.ts`), up.out).toContain('mine = 42')
  })

  it('D1b same, after an unfinished apply: the re-run rewrites a file the app edited in between', () => {
    const plugin = makePlugin(
      'rerun',
      { [`${P}/server/clash.ts`]: lines(6) },
      {
        [`${P}/server/clash.ts`]: lines(6, { 3: 'export const line3 = "release"' }),
        [`${P}/server/fresh.ts`]: 'export const fresh = "release"\n',
      }
    )
    const host = installed('rerun', plugin, h =>
      write(h, `${P}/server/clash.ts`, lines(6, { 3: 'export const line3 = "app"' }))
    )
    const first = upgrade(host)
    expect(first.status, first.out).toBe(4)
    // The developer adapts the file the release just added, and re-runs the apply.
    write(host, `${P}/server/fresh.ts`, 'export const fresh = "adapted by the app"\n')
    rmSync(path.join(host, `${P}/server/clash.ts.rej`))
    upgrade(host, ['--allow-dirty'])
    expect(read(host, `${P}/server/fresh.ts`)).toContain('adapted by the app')
  })

  it('D2 a file the app deleted on purpose is not brought back by a release that changes it', () => {
    const plugin = makePlugin(
      'deleted',
      { [`${P}/server/unwanted.ts`]: lines(4) },
      { [`${P}/server/unwanted.ts`]: lines(4, { 1: 'export const line1 = "release"' }) }
    )
    const host = installed('deleted', plugin, h => rmSync(path.join(h, `${P}/server/unwanted.ts`)))
    const up = upgrade(host)
    expect(exists(host, `${P}/server/unwanted.ts`), up.out).toBe(false)
  })

  it('D3 a removed file imported only by another removed-but-imported file is kept too', () => {
    const plugin = makePlugin(
      'chain',
      {
        [`${P}/api/a.ts`]: "export { b as a } from './b'\n",
        [`${P}/api/b.ts`]: 'export const b = 1\n',
      },
      { [`${P}/api/a.ts`]: null, [`${P}/api/b.ts`]: null }
    )
    const host = installed('chain', plugin, h =>
      write(
        h,
        'apps/web/src/uses-a.ts',
        "import { a } from '@/plugins/orders/api/a'\n\nexport const x = a\n"
      )
    )
    const up = upgrade(host)
    expect(exists(host, `${P}/api/a.ts`), up.out).toBe(true)
    expect(exists(host, `${P}/api/b.ts`), up.out).toBe(true)
  })

  it("D4 an index.ts imported as '.' is seen as imported", () => {
    const plugin = makePlugin(
      'dot',
      { [`${P}/lib/index.ts`]: 'export const y = 1\n' },
      { [`${P}/lib/index.ts`]: null }
    )
    const host = installed('dot', plugin, h =>
      write(h, `${P}/lib/extra.ts`, "import { y } from '.'\n\nexport const z = y\n")
    )
    const up = upgrade(host)
    expect(exists(host, `${P}/lib/index.ts`), up.out).toBe(true)
  })

  it('D5 a removed stylesheet a CSS @import names is kept', () => {
    const plugin = makePlugin(
      'css',
      { [`${P}/ui/theme.css`]: '.orders { color: red; }\n' },
      { [`${P}/ui/theme.css`]: null }
    )
    const host = installed('css', plugin, h =>
      write(h, 'apps/web/src/ui/app.css', "@import '../plugins/orders/ui/theme.css';\n")
    )
    const up = upgrade(host)
    expect(exists(host, `${P}/ui/theme.css`), up.out).toBe(true)
  })

  it('D6 a removed module only vi.mock()ed / require()d by a test is kept', () => {
    const plugin = makePlugin(
      'mock',
      { [`${P}/api/mocked.ts`]: 'export const m = 1\n' },
      { [`${P}/api/mocked.ts`]: null }
    )
    const host = installed('mock', plugin, h =>
      write(
        h,
        'apps/web/tests/api/mocked.test.ts',
        "import { vi } from 'vitest'\n\nvi.mock('@/plugins/orders/api/mocked', () => ({ m: 2 }))\n"
      )
    )
    const up = upgrade(host)
    expect(exists(host, `${P}/api/mocked.ts`), up.out).toBe(true)
  })

  it('D7 with --allow-dirty, an UNTRACKED app file that imports a removed file keeps it', () => {
    const plugin = makePlugin(
      'untracked',
      { [`${P}/api/gone.ts`]: 'export const g = 1\n' },
      { [`${P}/api/gone.ts`]: null }
    )
    const host = installed('untracked', plugin, () => {})
    write(
      host,
      'apps/web/src/draft.ts',
      "import { g } from '@/plugins/orders/api/gone'\n\nexport const d = g\n"
    )
    const up = upgrade(host, ['--allow-dirty'])
    expect(exists(host, `${P}/api/gone.ts`), up.out).toBe(true)
  })

  it('D8 a binary skill file the app replaced is not overwritten by the release', () => {
    const plugin = makePlugin(
      'binskill',
      { 'skills/orders/diagram.png': PNG(1) },
      { 'skills/orders/diagram.png': PNG(2) }
    )
    const host = installed('binskill', plugin, h =>
      write(h, '.claude/skills/orders/diagram.png', PNG(9))
    )
    const up = upgrade(host)
    expect(
      readFileSync(path.join(host, '.claude/skills/orders/diagram.png')).equals(PNG(9)),
      up.out
    ).toBe(true)
  })

  it('D9 a binary plugin file the app never touched is updated, and a new one is installed', () => {
    const plugin = makePlugin(
      'bincode',
      { [`${P}/ui/logo.png`]: PNG(1) },
      { [`${P}/ui/logo.png`]: PNG(2), [`${P}/ui/new.png`]: PNG(3) }
    )
    const host = installed('bincode', plugin, () => {})
    const up = upgrade(host)
    expect(up.status, up.out).toBe(0)
    expect(readFileSync(path.join(host, `${P}/ui/logo.png`)).equals(PNG(2)), up.out).toBe(true)
    expect(exists(host, `${P}/ui/new.png`), up.out).toBe(true)
  })

  it('D10 a file the app added inside a skill directory the release drops is kept', () => {
    const plugin = makePlugin(
      'dropskill',
      { 'skills/orders-extra/SKILL.md': skill('orders-extra', 'Extra.') },
      { 'skills/orders-extra/SKILL.md': null },
      { skills: ['orders', 'orders-extra'] },
      { skills: ['orders'] }
    )
    const host = installed('dropskill', plugin, h =>
      write(h, '.claude/skills/orders-extra/our-runbook.md', '# How WE run it\n')
    )
    const up = upgrade(host)
    expect(exists(host, '.claude/skills/orders-extra/our-runbook.md'), up.out).toBe(true)
  })

  it('D11 a file with CRLF line endings and one app edit: the app edit survives, the plan is honest', () => {
    const plugin = makePlugin(
      'crlf',
      { [`${P}/server/crlf.ts`]: lines(12) },
      { [`${P}/server/crlf.ts`]: lines(12, { 1: 'export const line1 = "release"' }) }
    )
    const host = installed('crlf', plugin, h =>
      write(
        h,
        `${P}/server/crlf.ts`,
        lines(12, { 10: 'export const line10 = "app"' }).replace(/\n/g, '\r\n')
      )
    )
    const up = upgrade(host)
    const text = read(host, `${P}/server/crlf.ts`)
    expect(text).toContain('line10 = "app"')
    // The two edits are 9 lines apart: they should merge, not conflict.
    expect(up.status, up.out).toBe(0)
    expect(text).toContain('line1 = "release"')
  })

  it('D12 a plugin file the app replaced with a symlink to its own file is not written through', () => {
    const plugin = makePlugin(
      'symlink',
      { [`${P}/server/config.ts`]: lines(6) },
      { [`${P}/server/config.ts`]: lines(6, { 1: 'export const line1 = "release"' }) }
    )
    const host = installed('symlink', plugin, h => {
      write(h, 'apps/web/src/app-config.ts', lines(6, { 6: 'export const line6 = "app"' }))
      rmSync(path.join(h, `${P}/server/config.ts`))
      symlinkSync('../../../app-config.ts', path.join(h, `${P}/server/config.ts`))
    })
    const up = upgrade(host)
    // The app's own file, outside the plugin's roots, must not be rewritten by a plugin upgrade.
    expect(read(host, 'apps/web/src/app-config.ts'), up.out).toBe(
      lines(6, { 6: 'export const line6 = "app"' })
    )
  })

  it('E1 a skill file new in the release where the app already wrote one is kept (conflict)', () => {
    const plugin = makePlugin('skillnew', {}, { 'skills/orders/extra.md': '# Release extra\n' })
    const host = installed('skillnew', plugin, h =>
      write(h, '.claude/skills/orders/extra.md', '# Our own extra\n')
    )
    const up = upgrade(host)
    expect(read(host, '.claude/skills/orders/extra.md'), up.out).toBe('# Our own extra\n')
  })

  it('E2 a note file new in the release where the app already wrote one is kept', () => {
    const plugin = makePlugin('notenew', {}, { 'docs/upgrades/README.md': '# Release readme\n' })
    const host = installed('notenew', plugin, h =>
      write(h, 'docs/plugins/orders/upgrades/README.md', '# Our readme\n')
    )
    const up = upgrade(host)
    expect(read(host, 'docs/plugins/orders/upgrades/README.md'), up.out).toContain('# Our readme')
  })

  it('E3 renamed names (rocketflare -> acme): edits on both sides merge cleanly', () => {
    const body = (edit: Record<number, string> = {}) =>
      `${lines(12, edit)}export const brand = 'Rocketflare'\nexport const pkg = '@rocketflare/shared'\n`
    const plugin = makePlugin(
      'names',
      { [`${P}/server/named.ts`]: body() },
      { [`${P}/server/named.ts`]: body({ 1: 'export const line1 = "release"' }) }
    )
    const host = installed('names', plugin, h => {
      const t = read(h, `${P}/server/named.ts`)
      write(
        h,
        `${P}/server/named.ts`,
        t.replace('export const line10 = 10', 'export const line10 = "app"')
      )
    })
    const up = upgrade(host)
    expect(up.status, up.out).toBe(0)
    const t = read(host, `${P}/server/named.ts`)
    expect(t).toContain('line10 = "app"')
    expect(t).toContain('line1 = "release"')
    expect(t).toContain("brand = 'Acme'")
  })

  it('E5 a conflict keeps the app file: no release hunk lands on a duplicate block', () => {
    const row = (n: number) =>
      `  'row-number-${String(n).padStart(2, '0')}-with-a-long-enough-label',`
    const rows = (edit: Record<number, string> = {}, from = 1, to = 20) =>
      Array.from({ length: to - from + 1 }, (_, i) => edit[from + i] ?? row(from + i)).join('\n')
    const file = (edit: Record<number, string> = {}, tail = '') =>
      `export const rows = [\n${rows(edit)}\n]\n${tail}`
    const plugin = makePlugin(
      'dup',
      { [`${P}/server/dup.ts`]: file() },
      {
        [`${P}/server/dup.ts`]: file({
          10: "  'row-ten-from-the-release-with-a-long-enough-label',",
        }),
      }
    )
    // The app changes row 11 (next to the release's row 10) and keeps its own copy of rows 6..15.
    const ours = `\nexport const ourRows = [\n${rows({}, 6, 15)}\n]\n`
    const host = installed('dup', plugin, h =>
      write(
        h,
        `${P}/server/dup.ts`,
        file({ 11: "  'row-eleven-as-this-app-has-it-with-a-long-label'," }, ours)
      )
    )
    const before = read(host, `${P}/server/dup.ts`)
    const up = upgrade(host)
    const after = read(host, `${P}/server/dup.ts`)
    expect(after.slice(after.indexOf('ourRows')), up.out).toBe(
      before.slice(before.indexOf('ourRows'))
    )
  })

  it('D13 the anchor the app edited keeps the edit (or the plan says it is replaced)', () => {
    const plugin = makePlugin('anchor', {}, { [`${P}/index.ts`]: 'export const v = 2\n' })
    const host = installed('anchor', plugin, h => {
      const a = JSON.parse(read(h, `${P}/plugin.json`))
      a.appOwned = [`${P}/config/**`]
      write(h, `${P}/plugin.json`, `${JSON.stringify(a, null, 2)}\n`)
    })
    const up = upgrade(host)
    const kept = JSON.parse(read(host, `${P}/plugin.json`)).appOwned
    expect(kept ?? up.out).toEqual([`${P}/config/**`])
  })
})

describe('attack: kit crons read from the checkout', () => {
  it('K1 a kit unit whose scheduledTasks keys are not string literals still has its crons kept', async () => {
    const { droppedCrons, kitCronsIn } = await import('../../src/plugins/internal/plugin-lib.mjs')
    const co = path.join(root, 'crons')
    write(
      co,
      'packages/kit-core/src/unit.ts',
      "import { NIGHTLY } from './schedules'\nexport const unit = { scheduledTasks: { [NIGHTLY]: [prune] } }\n"
    )
    write(
      co,
      'packages/kit-agents/src/unit.ts',
      "const tasks = { '16 * * * *': [sweep] }\nexport const unit = { scheduledTasks: tasks }\n"
    )
    const kitCrons = kitCronsIn(co)
    // A plugin that once declared the kit's own expressions stops declaring them.
    const dropped = droppedCrons(
      { crons: ['0 4 * * *', '16 * * * *'] },
      { crons: [] },
      {
        kitCrons: kitCrons ?? undefined,
      }
    )
    expect(kitCrons).not.toEqual([])
    expect(dropped).toEqual([])
  })
})
