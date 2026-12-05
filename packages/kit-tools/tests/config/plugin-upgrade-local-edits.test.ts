/**
 * `pnpm plugin upgrade` on a copied (tree) plugin the app has edited. The upgrader must never lose
 * the app's edit: a file both sides changed is merged three ways (base: the installed release's
 * file, ours: the app's, theirs: the new release's) and a real conflict is left as the app's file
 * with the release's change beside it; a file the release stops shipping that the app's code still
 * imports is left in place; the plugin's notes and skills the app changed go through the same
 * merge; every record of the surface is stamped; the plan's counts add up; the audit an apply ends
 * with is the upgraded plugin's alone. Each case runs the real command over a throwaway copy.
 *
 * The `config` project: no database, no network.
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
  root = mkdtempSync(path.join(tmpdir(), 'rf-upgrade-edits-'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const write = (dir: string, rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const read = (dir: string, rel: string) => readFileSync(path.join(dir, rel), 'utf8')

/** An app (Acme) on this checkout's tooling, with the tomls and barrels an install writes. */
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
  // `plugin check` and the import reader parse source: the host borrows the kit's parsers.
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
const skill = (body: string) =>
  `---\nname: orders\ndescription: Use the orders skill.\n---\n\n# Orders\n\n${body}\n`

/**
 * The cron orders 1.1.0 declares: one neither of this checkout's tomls holds, since the host copies
 * them and a plugin installed here may already declare any given expression (connectors' is
 * "17 * * * *"), and then the writer has nothing to report missing.
 */
const CRON = (() => {
  const tomls = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']
    .map(file => readFileSync(path.join(KIT_ROOT, file), 'utf8'))
    .join('\n')
  const minute = Array.from({ length: 60 }, (_, m) => (m + 17) % 60).find(
    m => !tomls.includes(`"${m} * * * *"`)
  )
  if (minute === undefined) throw new Error('every hourly cron is in the tomls already')
  return `${minute} * * * *`
})()

/** The `orders` plugin: 1.0.0, then 1.1.0 changing, adding and dropping files. */
function makePlugin(name: string) {
  const dir = path.join(root, name, 'plugin')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-q', '-b', 'main'])
  const release = (version: string, files: Record<string, string>, extra: object = {}) => {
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
      if (text === '') rmSync(path.join(dir, rel), { force: true })
      else write(dir, rel, text)
    }
    git(dir, ['add', '-A'])
    git(dir, ['commit', '-q', '-m', version])
    git(dir, ['tag', '-a', '-m', version, version])
  }
  release('1.0.0', {
    [`${P}/index.ts`]: 'export {}\n',
    [`${P}/server/merge.ts`]: lines(12),
    [`${P}/server/clash.ts`]: lines(12),
    [`${P}/api/settings.ts`]: 'export const settings = { on: true }\n',
    [`${P}/api/old.ts`]: 'export const old = 1\n',
    'skills/orders/SKILL.md': skill('Step one.\n\nStep two.\n\nStep three.'),
    'docs/upgrades/unreleased.md': '# Unreleased\n\nNothing yet.\n',
  })
  release(
    '1.1.0',
    {
      [`${P}/server/merge.ts`]: lines(12, { 1: 'export const line1 = "release"' }),
      [`${P}/server/clash.ts`]: lines(12, { 6: 'export const line6 = "release"' }),
      [`${P}/api/settings.ts`]: '',
      [`${P}/api/old.ts`]: '',
      'skills/orders/SKILL.md': skill('Step one, from the release.\n\nStep two.\n\nStep three.'),
    },
    { crons: [CRON] }
  )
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

/** A copy on orders 1.0.0 that edited the plugin, recorded in BOTH the manifest and the sidecar. */
function editedCopy(name: string) {
  const host = makeHost(name)
  const plugin = makePlugin(name)
  const added = run(host, ['add', `${plugin}@1.0.0`, '--apply', '--allow-dirty'])
  expect(added.status, added.out).toBe(0)
  // The same surface, recorded in the sidecar too (installed --local once, then committed).
  const committed = JSON.parse(read(host, '.rocketflare.json'))
  const surface = committed.surfaces.find((s: { id: string }) => s.id === 'orders')
  write(host, '.rocketflare.local.json', `${JSON.stringify({ surfaces: [surface] }, null, 2)}\n`)
  // The app's edits.
  write(host, `${P}/server/merge.ts`, lines(12, { 10: 'export const line10 = "app"' }))
  write(host, `${P}/server/clash.ts`, lines(12, { 6: 'export const line6 = "app"' }))
  write(
    host,
    `${P}/server/uses-settings.ts`,
    "import { settings } from '../api/settings'\n\nexport const on = settings.on\n"
  )
  write(
    host,
    '.claude/skills/orders/SKILL.md',
    skill('Step one.\n\nStep two.\n\nStep three, as this app runs it.')
  )
  write(
    host,
    'docs/plugins/orders/upgrades/unreleased.md',
    '# Unreleased\n\nNothing yet.\n\n- local: the settings page reads `on` (ours)\n'
  )
  git(host, ['add', '-A'])
  git(host, ['commit', '-q', '-m', 'local edits'])
  return host
}

const recorded = (host: string, file: string) =>
  JSON.parse(read(host, file)).surfaces.find((s: { id: string }) => s.id === 'orders').source
    .version

describe('plugin upgrade over a copy that edited the plugin', () => {
  // The copy the first case leaves (rejects pending) is the one the second finishes: one install
  // and one apply between them, so each case runs two commands.
  let host = ''

  it('merges, keeps conflicts and still-imported files, and never loses an edit', () => {
    host = editedCopy('apply')
    // A neighbour that fails `plugin check` (its anchor is gone): not this upgrade's failure.
    const manifest = JSON.parse(read(host, '.rocketflare.json'))
    const orders = manifest.surfaces.find((s: { id: string }) => s.id === 'orders')
    manifest.surfaces.push({
      ...orders,
      id: 'ghost',
      label: 'ghost',
      anchor: 'apps/web/src/plugins/ghost/plugin.json',
      paths: ['apps/web/src/plugins/ghost/**'],
    })
    write(host, '.rocketflare.json', `${JSON.stringify(manifest, null, 2)}\n`)
    git(host, ['commit', '-q', '-am', 'a broken neighbour'])

    const plan = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--json'])
    expect(plan.status, plan.out).toBe(0)
    const doc = JSON.parse(plan.stdout)
    // (f) every changed file is counted once.
    const total = Object.values(doc.counts as Record<string, number>).reduce((a, b) => a + b, 0)
    expect(total).toBe(doc.files.length)
    expect(doc.merged).toEqual(
      expect.arrayContaining([`${P}/server/merge.ts`, '.claude/skills/orders/SKILL.md'])
    )
    expect(doc.conflicts).toEqual([`${P}/server/clash.ts`])
    expect(doc.removed).toEqual([`${P}/api/old.ts`])
    expect(doc.removedButImported).toEqual([
      { path: `${P}/api/settings.ts`, importers: [`${P}/server/uses-settings.ts`] },
    ])

    const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply', '--allow-dirty'])
    expect(up.status, up.out).toBe(4)
    // The prose plan the apply prints adds up too.
    const listed = /files\s+(\d+) changed in the release:\n((?:\s+\d+\s+.+\n)+)/.exec(up.out)
    expect(listed, up.out).not.toBeNull()
    const sum = [...(listed?.[2] ?? '').matchAll(/^\s+(\d+)\s/gm)].reduce(
      (a, m) => a + Number(m[1]),
      0
    )
    expect(sum).toBe(Number(listed?.[1]))
    // (b) both changes in the merged file; the conflict keeps the app's line, the release's
    // change is in the reject.
    expect(read(host, `${P}/server/merge.ts`)).toBe(
      lines(12, { 1: 'export const line1 = "release"', 10: 'export const line10 = "app"' })
    )
    expect(read(host, `${P}/server/clash.ts`)).toContain('export const line6 = "app"')
    expect(read(host, `${P}/server/clash.ts.rej`)).toContain('export const line6 = "release"')
    // (c) the skill merged, the app's record of its local changes kept.
    expect(read(host, '.claude/skills/orders/SKILL.md')).toBe(
      skill('Step one, from the release.\n\nStep two.\n\nStep three, as this app runs it.')
    )
    expect(read(host, 'docs/plugins/orders/upgrades/unreleased.md')).toContain(
      '- local: the settings page reads `on` (ours)'
    )
    // (d) the unimported file went; the imported one stayed.
    expect(existsSync(path.join(host, `${P}/api/old.ts`))).toBe(false)
    expect(existsSync(path.join(host, `${P}/api/settings.ts`))).toBe(true)
    expect(recorded(host, '.rocketflare.json')).toBe('1.0.0')
  })

  it('finishes with --continue: both records stamped, the audit the plugin’s own', () => {
    expect(host, 'the first case left a copy').not.toBe('')
    // Resolved by hand, then finished.
    write(host, `${P}/server/clash.ts`, lines(12, { 6: 'export const line6 = "app+release"' }))
    rmSync(path.join(host, `${P}/server/clash.ts.rej`))
    const done = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--continue'])
    // (e) the ghost's failure is reported, not this upgrade's exit status.
    expect(done.status, done.out).toBe(0)
    expect(done.out).toContain('pnpm plugin check orders')
    expect(done.out).toMatch(/Not shown: 1 failure .*ghost/)
    // (a) both records stamped.
    expect(recorded(host, '.rocketflare.json')).toBe('1.1.0')
    expect(recorded(host, '.rocketflare.local.json')).toBe('1.1.0')
    expect(done.out).toContain('.rocketflare.local.json and .rocketflare.json')
    // (g) the writer could not run here: the message names exactly what is missing.
    expect(done.out).toContain(`cron "${CRON}" ([triggers] crons)`)
    expect(done.out).toContain('(`pnpm provision declarations`: ')
    expect(done.out).toContain('That command writes them into both tomls')
  })

  it('a note file the release changes is merged with the app’s own lines, not overwritten', () => {
    const host = editedCopy('notes')
    const plugin = path.join(root, 'notes', 'plugin')
    write(plugin, 'docs/upgrades/unreleased.md', '# Unreleased (orders)\n\nNothing yet.\n')
    write(
      plugin,
      'rocketflare-plugin.json',
      read(plugin, 'rocketflare-plugin.json').replace('1.1.0', '1.2.0')
    )
    git(plugin, ['add', '-A'])
    git(plugin, ['commit', '-q', '-m', '1.2.0'])
    git(plugin, ['tag', '-a', '-m', '1.2.0', '1.2.0'])
    const up = run(host, ['upgrade', 'orders', '--to', '1.2.0', '--apply', '--allow-dirty'])
    expect(up.status, up.out).toBe(4) // clash.ts still conflicts
    const notes = read(host, 'docs/plugins/orders/upgrades/unreleased.md')
    expect(notes).toContain('- local: the settings page reads `on` (ours)')
    expect(notes).toContain('# Unreleased (orders)')
  })
})
