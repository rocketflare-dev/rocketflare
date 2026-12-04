/**
 * `pnpm plugin check` re-derives a plugin's `uses` from its source instead of trusting the record,
 * fails a deep import the record cannot show, and compares recorded `hashes` with the kit's API
 * table (`packages/kit-tools/api.json`) — end to end, through the script, on a throwaway host and
 * plugin. The host is an APP: it has no `docs/ledger`, only the table its kit-tools ships, which is
 * the whole point (an app sees a break by hash). Kit tooling, so kit-only.
 *
 * The gap this closes: `plugin check` used to read only the `uses` a plugin recorded at export, so
 * an import past the declared entries added in the plugin's repository after publishing passed
 * every check the host ran at install.
 */
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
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
import { API_TABLE_FILE } from '@rocketflare/kit-tools/plugins/internal/api-table'
import {
  BARREL_KINDS,
  BARRELS,
  PLUGIN_MANIFEST_FILE,
  removeBarrelLine,
} from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { afterEach, describe, expect, it } from 'vitest'
import { ADDED_PLUGINS } from './added-plugins'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const sandboxes: string[] = []
afterEach(() => {
  for (const dir of sandboxes.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const GIT_ISOLATION = [
  '-c',
  'user.name=t',
  '-c',
  'user.email=t@t',
  '-c',
  'commit.gpgSign=false',
  '-c',
  'tag.gpgSign=false',
]
const git = (cwd: string, args: string[]) =>
  execFileSync('git', [...GIT_ISOLATION, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
const write = (root: string, rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

/** A fixture API table: `requestCtx` reaches `RequestCtx`, which reaches `Database`. */
type Members = Record<string, Record<string, unknown>>
const TABLE: Members = {
  '@/plugins/api': {
    Database: 'dddddddddddd',
    RequestCtx: { hash: 'bbbbbbbbbbbb', refs: ['Database'] },
    createRouter: 'eeeeeeeeeeee',
    requestCtx: { hash: 'aaaaaaaaaaaa', refs: ['RequestCtx'] },
  },
}
/** The host's API table: `members` (by entry) and `removed` (by key). */
const writeTable = (root: string, members: Members, removed: Record<string, unknown> = {}) =>
  write(root, API_TABLE_FILE, `${JSON.stringify({ format: 1, members, through: {}, removed })}\n`)
const readMembers = (root: string): Members =>
  JSON.parse(readFileSync(path.join(root, API_TABLE_FILE), 'utf8')).members
/** The kit release the host's table belongs to (its `release.json`). */
const KIT_VERSION: string = JSON.parse(
  readFileSync(path.join(REPO_ROOT, 'packages/kit-tools/release.json'), 'utf8')
).kit.version

/**
 * A host the script can run in: this checkout's `scripts/` and surface, stub plugin API files (so
 * an import of `@/plugins/api/http` RESOLVES — the refusal under test is the rule, not a missing
 * module), no `docs/ledger` (an app has none), and, unless `table: false` (a kit before 1.0), a
 * fixture API table in place of the one kit-tools ships.
 */
function makeHost({ table = true }: { table?: boolean } = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-uses-host-'))
  sandboxes.push(root)
  cpSync(path.join(REPO_ROOT, 'scripts'), path.join(root, 'scripts'), {
    recursive: true,
    filter: src => !src.includes(`${path.sep}.upgrade`),
  })
  // The tooling a copy runs: kit-tools' commands and their sources (no node_modules: the host's
  // own, at its root, resolve what they import).
  cpSync(path.join(REPO_ROOT, 'packages/kit-tools'), path.join(root, 'packages/kit-tools'), {
    recursive: true,
    filter: src => !src.includes(`${path.sep}node_modules`),
  })
  for (const rel of [
    'package.json',
    'docs/plugin-api.md',
    'docs/plugin-surface.json',
    'tsconfig.base.json',
    'apps/web/tsconfig.json',
    'apps/cli/tsconfig.json',
    'packages/shared/tsconfig.json',
    'apps/web/package.json',
    'apps/cli/package.json',
    'packages/shared/package.json',
  ]) {
    write(root, rel, readFileSync(path.join(REPO_ROOT, rel), 'utf8'))
  }
  // The barrels as the kit ships them: a plugin added to this checkout (kit.yml's plugins job) is
  // not the throwaway host's, and its lines would name files the host does not have.
  for (const kind of BARREL_KINDS) {
    const { file } = BARRELS[kind]
    let text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
    for (const id of ADDED_PLUGINS) text = removeBarrelLine(text, kind, id)
    write(root, file, text)
  }
  write(root, 'apps/web/src/plugins/api/index.ts', 'export const requestCtx = 1\n')
  write(root, 'apps/web/src/plugins/api/http.ts', 'export const createRouter = 1\n')
  write(root, 'apps/web/src/plugins/api/ai.ts', 'export type AgentContext = { x: 1 }\n')
  if (table) writeTable(root, TABLE)
  else rmSync(path.join(root, API_TABLE_FILE))
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))
  manifest.surfaces = manifest.surfaces.filter((s: { kind?: string }) => s.kind !== 'plugin')
  manifest.app = { slug: 'acme', display: 'Acme' }
  write(root, '.rocketflare.json', `${JSON.stringify(manifest, null, 2)}\n`)
  write(root, '.gitignore', '.rocketflare.local.json\n.upgrade/\nnode_modules/\n')
  write(root, 'node_modules/.bin/biome', '#!/bin/sh\nexit 0\n')
  chmodSync(path.join(root, 'node_modules/.bin/biome'), 0o755)
  for (const parser of ['typescript6', 'oxc-parser']) {
    symlinkSync(
      realpathSync(path.join(REPO_ROOT, 'node_modules', parser)),
      path.join(root, 'node_modules', parser)
    )
  }
  git(root, ['init', '-q'])
  git(root, ['add', '-A'])
  git(root, ['commit', '-qm', 'host'])
  return root
}

const SOURCE =
  "import { requestCtx } from '@/plugins/api'\nexport const ordersServer = { requestCtx }\n"

/** A plugin repository at one release whose recorded `uses` matches its source. */
function makePlugin(manifest: Record<string, unknown> = {}, source = SOURCE): string {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-uses-plugin-'))
  sandboxes.push(root)
  git(root, ['init', '-q'])
  const id = String(manifest.id ?? 'orders')
  const version = String(manifest.version ?? '1.0.0')
  const text = `${JSON.stringify(
    {
      id,
      label: id,
      version: '1.0.0',
      repo: root,
      subdir: '',
      minKit: '0.1.0',
      uses: { '@/plugins/api': ['requestCtx'] },
      ...manifest,
    },
    null,
    2
  )}\n`
  write(root, PLUGIN_MANIFEST_FILE, text)
  write(root, `apps/web/src/plugins/${id}/plugin.json`, text)
  write(root, `apps/web/src/plugins/${id}/index.ts`, source)
  git(root, ['add', '-A'])
  git(root, ['commit', '-qm', version])
  git(root, ['tag', '-a', '-m', version, version])
  return root
}

const run = (host: string, args: string[]) => {
  try {
    return {
      status: 0,
      out: execFileSync('node', [path.join(host, 'packages/kit-tools/bin/plugin.mjs'), ...args], {
        cwd: host,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    }
  } catch (err) {
    const e = err as { status: number; stdout?: string; stderr?: string }
    return { status: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

/** Install `plugin` into `host`, then edit its installed server entry to `source`. */
function installThenEdit(host: string, plugin: string, source?: string) {
  const added = run(host, ['add', plugin, '--local', '--apply', '--allow-dirty'])
  expect(added.status, added.out).toBe(0)
  if (source !== undefined) write(host, 'apps/web/src/plugins/orders/index.ts', source)
}

describe('pnpm plugin check re-derives uses from the plugin source', () => {
  it('refuses a deep import added after the uses were recorded', () => {
    const host = makeHost()
    installThenEdit(host, makePlugin())
    expect(run(host, ['check']).status).toBe(0)

    // The plugin's repository gains an import of an SDK file behind the barrel. Its recorded
    // `uses` is unchanged — `usesOf` does not record undeclared modules at all — so a check that
    // trusts the record has nothing to see.
    write(
      host,
      'apps/web/src/plugins/orders/index.ts',
      `${SOURCE}import { createRouter } from '@/plugins/api/http'\nexport const r = createRouter\n`
    )
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(1)
    expect(checked.out).toMatch(
      /apps\/web\/src\/plugins\/orders\/index\.ts:3 .*imports '@\/plugins\/api\/http', past the declared entries/
    )
    // A type-level import is a crossing too, and a relative climb into the app's scripts.
    write(
      host,
      'apps/web/src/plugins/orders/index.ts',
      `${SOURCE}export type Db = typeof import('@/db/client')\nimport { migrate } from '../../../scripts/migrate'\nexport const m = migrate\n`
    )
    const typed = run(host, ['check'])
    expect(typed.status, typed.out).toBe(1)
    expect(typed.out).toContain("imports '@/db/client', past the declared entries")
    expect(typed.out).toContain("imports '../../../scripts/migrate', past the declared entries")
  })

  it('warns on a stale record from a release without hashes, and fails one exported with them', () => {
    const edited = `import { createRouter, requestCtx } from '@/plugins/api'\nexport const ordersServer = { requestCtx, createRouter }\n`
    const legacy = makeHost()
    installThenEdit(legacy, makePlugin(), edited)
    const warned = run(legacy, ['check'])
    expect(warned.status, warned.out).toBe(0)
    expect(warned.out).toMatch(/warn: .*does not record createRouter from @\/plugins\/api/)

    const current = makeHost()
    installThenEdit(
      current,
      makePlugin({
        hashes: {
          '@/plugins/api#Database': 'dddddddddddd',
          '@/plugins/api#RequestCtx': 'bbbbbbbbbbbb',
          '@/plugins/api#requestCtx': 'aaaaaaaaaaaa',
        },
      }),
      edited
    )
    const failed = run(current, ['check'])
    expect(failed.status, failed.out).toBe(1)
    expect(failed.out).toMatch(/✖ .*does not record createRouter from @\/plugins\/api/)
    expect(failed.out).toContain('pnpm plugin export orders')
  })

  it('reports a crossing recorded for a published release, and holds the next release to the rule', () => {
    // The recorded crossings belong to one published plugin; its id and versions are the record's.
    const source = `${SOURCE}import type { AgentContext } from '@/plugins/api/ai'\nexport type A = AgentContext\n`
    const published = makeHost()
    installThenEdit(published, makePlugin({ id: 'sites', version: '0.13.1' }, source))
    const reported = run(published, ['check'])
    expect(reported.status, reported.out).toBe(0)
    expect(reported.out).toMatch(/warn: .*index\.ts:3 .*imports '@\/plugins\/api\/ai'/)

    const next = makeHost()
    // `add --apply` ends with `plugin check`: 8 is "applied, but the tree fails plugin check".
    const refused = run(next, [
      'add',
      makePlugin({ id: 'sites', version: '0.13.2' }, source),
      '--local',
      '--apply',
      '--allow-dirty',
    ])
    expect(refused.status, refused.out).toBe(8)
    expect(refused.out).toContain("imports '@/plugins/api/ai', past the declared entries")
  })

  it('warns on a symbol recorded and no longer used', () => {
    const host = makeHost()
    installThenEdit(host, makePlugin({ uses: { '@/plugins/api': ['RequestCtx', 'requestCtx'] } }))
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(
      /warn: .*records RequestCtx from @\/plugins\/api, which the plugin's source no longer imports/
    )
  })
})

describe('recorded hashes against the API table, in an app with no docs/ledger', () => {
  const hashes = (over: Record<string, string> = {}) => ({
    '@/plugins/api#Database': 'dddddddddddd',
    '@/plugins/api#RequestCtx': 'bbbbbbbbbbbb',
    '@/plugins/api#requestCtx': 'aaaaaaaaaaaa',
    ...over,
  })

  it('has no ledger to fall back on', () => {
    expect(existsSync(path.join(makeHost(), 'docs/ledger'))).toBe(false)
  })

  it('passes when every recorded hash matches', () => {
    const host = makeHost()
    const plugin = makePlugin({ hashes: hashes(), hashesFrom: KIT_VERSION })
    const plan = run(host, ['add', plugin, '--local'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain(`· api: 3 recorded hash(es) compared with ${API_TABLE_FILE}`)
    installThenEdit(host, plugin)
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).not.toMatch(/hash|changed|compared by name/)
    expect(run(host, ['list']).out).toMatch(/orders .*api fits/)
  })

  it('compares a plugin that records no hashes by name, as before, and says how to record them', () => {
    const host = makeHost()
    const plugin = makePlugin()
    const plan = run(host, ['add', plugin, '--local'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain(
      '· api: orders records no hashes, so its uses are compared by name only — its author records them with `pnpm plugin export orders`'
    )
    installThenEdit(host, plugin)
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toContain(
      'orders: records no hashes, so its uses are compared by name only — record them with `pnpm plugin export orders`'
    )
    expect(checked.out).not.toMatch(/✖|signature changed|does not have|removed \(/)
    expect(run(host, ['list']).out).toMatch(/orders .*api by name/)
  })

  it('refuses a changed signature at add unless accepted, and warns on it at check', () => {
    const host = makeHost()
    const plugin = makePlugin({ hashes: hashes({ '@/plugins/api#requestCtx': '000000000000' }) })
    const plan = run(host, ['add', plugin, '--local'])
    expect(plan.status, plan.out).toBe(6)
    expect(plan.out).toContain(
      "✖ orders 1.0.0 uses `@/plugins/api#requestCtx`, whose signature changed since the plugin was exported: its own signature; used in apps/web/src/plugins/orders/index.ts:1. To go on: upgrade the plugin to a release built for this kit (`pnpm plugin upgrade orders`). If the kit's release notes call the change compatible, re-run with `--accept-changed`"
    )
    const accepted = run(host, ['add', plugin, '--local', '--accept-changed'])
    expect(accepted.status, accepted.out).toBe(0)
    expect(accepted.out).toContain('— accepted (--accept-changed)')
    const added = run(host, [
      'add',
      plugin,
      '--local',
      '--apply',
      '--allow-dirty',
      '--accept-changed',
    ])
    expect(added.status, added.out).toBe(0)
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(
      /warn: .*orders 1\.0\.0 uses `@\/plugins\/api#requestCtx`, whose signature changed since the plugin was exported: its own signature/
    )
    expect(run(host, ['list']).out).toMatch(/orders .*api: 1 changed/)
  })

  it('warns, and installs, when only a type a used member reaches changed', () => {
    const host = makeHost()
    const plugin = makePlugin({ hashes: hashes({ '@/plugins/api#Database': '000000000000' }) })
    const plan = run(host, ['add', plugin, '--local'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain(
      '⚠ orders 1.0.0 uses `@/plugins/api#requestCtx`, which reaches types that changed since the plugin was exported: `@/plugins/api#Database`, which it reaches'
    )
    installThenEdit(host, plugin)
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(/warn: .*which reaches types that changed/)
    expect(run(host, ['list']).out).toMatch(/orders .*api fits/)
  })

  it('fails a plugin whose recorded hash names a member the kit removed, at add and at check', () => {
    const source =
      "import { createRouter, requestCtx } from '@/plugins/api'\nexport const o = { createRouter, requestCtx }\n"
    const plugin = makePlugin(
      {
        uses: { '@/plugins/api': ['createRouter', 'requestCtx'] },
        hashes: hashes({ '@/plugins/api#createRouter': 'eeeeeeeeeeee' }),
        hashesFrom: '0.1.0',
      },
      source
    )
    const host = makeHost()
    installThenEdit(host, plugin)
    // The kit's next table: createRouter gone, its removal recorded with the replacement.
    const members = readMembers(host)
    delete members['@/plugins/api'].createRouter
    const removed = { '@/plugins/api#createRouter': { in: null, use: 'defineRouter' } }
    writeTable(host, members, removed)

    // At install, before any file is copied: exit 6, a requirement unmet, nothing to accept.
    const fresh = makeHost()
    writeTable(fresh, members, removed)
    git(fresh, ['commit', '-qam', 'the next kit'])
    for (const extra of [[], ['--accept-changed']]) {
      const plan = run(fresh, ['add', plugin, '--local', ...extra])
      expect(plan.status, plan.out).toBe(6)
      expect(plan.out).toContain(
        `✖ orders 1.0.0 uses \`@/plugins/api#createRouter\`, which kit ${KIT_VERSION} removed (use \`defineRouter\`); used in apps/web/src/plugins/orders/index.ts:1. To go on: upgrade the plugin to a release built for this kit (\`pnpm plugin upgrade orders\`), or remove it (\`pnpm plugin remove orders\`). There is no way to install it as it is`
      )
      expect(plan.out).toContain('nothing written')
    }
    expect(existsSync(path.join(fresh, 'apps/web/src/plugins/orders'))).toBe(false)

    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(1)
    expect(checked.out).toContain(
      `✖ apps/web/src/plugins/orders/index.ts:1 orders 1.0.0 uses \`@/plugins/api#createRouter\`, which kit ${KIT_VERSION} removed (use \`defineRouter\`) — upgrade the plugin to a release built for this kit`
    )
    expect(run(host, ['list']).out).toMatch(/orders .*api: 1 removed/)

    // With no record of the removal it is "missing": the plugin may need a newer kit.
    writeTable(host, members)
    const missing = run(host, ['check'])
    expect(missing.status, missing.out).toBe(1)
    expect(missing.out).toContain(
      `orders 1.0.0 uses \`@/plugins/api#createRouter\`, which kit ${KIT_VERSION} does not have (the plugin was exported against kit 0.1.0)`
    )
  })

  /** The host's table with `requestCtx` deprecated in favour of `requestCtxAs`. */
  const deprecateRequestCtx = (host: string) => {
    const members = readMembers(host)
    members['@/plugins/api'].requestCtx = {
      hash: 'aaaaaaaaaaaa',
      refs: ['RequestCtx'],
      deprecated: { since: null, use: 'requestCtxAs' },
    }
    writeTable(host, members)
  }
  const DEPRECATION =
    /warn: .*uses requestCtx from @\/plugins\/api, which is deprecated[\s\S]*use requestCtxAs instead/

  it('warns, never fails, on a deprecated form a release WITHOUT hashes uses, naming its replacement', () => {
    const host = makeHost()
    deprecateRequestCtx(host)
    const plugin = makePlugin()
    const plan = run(host, ['add', plugin, '--local'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain('@/plugins/api :: requestCtx is deprecated — use requestCtxAs')
    installThenEdit(host, plugin)
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(DEPRECATION)
  })

  it('warns once on a deprecated form a release WITH hashes uses', () => {
    const host = makeHost()
    deprecateRequestCtx(host)
    installThenEdit(host, makePlugin({ hashes: hashes() }))
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out.match(/which is deprecated/g)).toHaveLength(1)
  })

  const APP_WRITTEN_SOURCE =
    "import { requestCtx, toolCtx } from '@/plugins/api'\nexport const ordersServer = { requestCtx, toolCtx }\n"
  const APP_WRITTEN =
    /warn: .*uses toolCtx from @\/plugins\/api, which the app writes: a plugin package cannot import it[\s\S]*use `toolCtx\(ctx\)` from `@rocketflare\/kit-sdk\/ai`/

  it('warns on a member the app writes, naming its kit-package form, in a kit with no table', () => {
    const host = makeHost({ table: false })
    write(
      host,
      'apps/web/src/plugins/api/index.ts',
      'export const requestCtx = 1\nexport const toolCtx = 1\n'
    )
    git(host, ['commit', '-qam', 'toolCtx'])
    installThenEdit(host, makePlugin({}, APP_WRITTEN_SOURCE))
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(APP_WRITTEN)
  })

  it('says it once, as app-written, where the table also deprecates the member', () => {
    const host = makeHost()
    write(
      host,
      'apps/web/src/plugins/api/index.ts',
      'export const requestCtx = 1\nexport const toolCtx = 1\n'
    )
    const members = readMembers(host)
    members['@/plugins/api'].toolCtx = { hash: 'ffffffffffff', deprecated: { use: 'toolCtx' } }
    writeTable(host, members)
    git(host, ['commit', '-qam', 'toolCtx'])
    installThenEdit(host, makePlugin({}, APP_WRITTEN_SOURCE))
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(APP_WRITTEN)
    expect(checked.out).not.toMatch(/toolCtx from @\/plugins\/api, which is deprecated/)
  })

  it('compares names only in a kit that ships no API table', () => {
    const host = makeHost({ table: false })
    installThenEdit(
      host,
      makePlugin({ hashes: hashes({ '@/plugins/api#requestCtx': '000000000000' }) })
    )
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toContain('so they are compared by name only')
    expect(checked.out).not.toMatch(/changed since/)
  })
})

describe('pnpm plugin export, hashes and the anchor copy', () => {
  const exportTo = (host: string, extra: string[] = []) => {
    const out = mkdtempSync(path.join(tmpdir(), 'rf-uses-export-'))
    sandboxes.push(out)
    const r = run(host, ['export', 'orders', out, ...extra])
    const read = (rel: string) => JSON.parse(readFileSync(path.join(out, rel), 'utf8'))
    return {
      ...r,
      root: () => read(PLUGIN_MANIFEST_FILE),
      anchor: () => read('apps/web/src/plugins/orders/plugin.json'),
    }
  }
  const HASHED = {
    hashes: {
      '@/plugins/api#Database': 'dddddddddddd',
      '@/plugins/api#RequestCtx': 'bbbbbbbbbbbb',
      '@/plugins/api#requestCtx': 'aaaaaaaaaaaa',
    },
  }

  it('records hashes and hashesFrom from the API table, in an app with no ledger', () => {
    const host = makeHost()
    installThenEdit(host, makePlugin())
    const exported = exportTo(host)
    expect(exported.status, exported.out).toBe(0)
    expect(exported.root().hashes).toEqual(HASHED.hashes)
    expect(exported.root().hashesFrom).toBe(KIT_VERSION)
    expect(exported.anchor()).toEqual(exported.root())
    expect(exported.out).toContain(`hashes: 3 recorded from ${API_TABLE_FILE} (kit ${KIT_VERSION})`)
    // `hashesFrom` sits beside `hashes`, after `uses`, and the plugin then checks clean by hash.
    const keys = Object.keys(exported.root())
    expect(keys.indexOf('hashesFrom')).toBe(keys.indexOf('hashes') + 1)
  })

  it('writes the same manifest to the anchor copy, so the repository’s two never disagree', () => {
    const host = makeHost()
    // The plugin's source gains a name after it was installed: the anchor still records the old.
    installThenEdit(
      host,
      makePlugin(),
      "import { createRouter, requestCtx } from '@/plugins/api'\nexport const ordersServer = { requestCtx, createRouter }\n"
    )
    const exported = exportTo(host)
    expect(exported.status, exported.out).toBe(0)
    expect(exported.root().uses).toEqual({ '@/plugins/api': ['createRouter', 'requestCtx'] })
    expect(exported.anchor()).toEqual(exported.root())
  })

  it('refreshes hashes where they were, and drops them (and hashesFrom) when asked', () => {
    const hashed = makeHost()
    // Recorded by an older export: the used member alone, not what it reaches.
    installThenEdit(hashed, makePlugin({ hashes: { '@/plugins/api#requestCtx': 'aaaaaaaaaaaa' } }))
    expect(exportTo(hashed).root().hashes).toEqual(HASHED.hashes)
    const dropped = exportTo(hashed, ['--no-hashes'])
    expect(dropped.status, dropped.out).toBe(0)
    expect(dropped.root().hashes).toBeUndefined()
    expect(dropped.root().hashesFrom).toBeUndefined()
    expect(dropped.anchor().hashes).toBeUndefined()
    expect(dropped.out).toContain('hashes: dropped (--no-hashes)')
  })

  it('writes the two copies as the same bytes, formatted, and a second export rewrites nothing', () => {
    const host = makeHost()
    // This checkout's Biome and config, as a copy has them.
    write(
      host,
      'node_modules/.bin/biome',
      `#!/bin/sh\nexec "${path.join(REPO_ROOT, 'node_modules/.bin/biome')}" "$@"\n`
    )
    write(host, 'biome.json', readFileSync(path.join(REPO_ROOT, 'biome.json'), 'utf8'))
    installThenEdit(host, makePlugin({ paths: ['apps/web/src/plugins/orders/**'] }))
    const bytes = (dir: string) => ({
      root: readFileSync(path.join(dir, PLUGIN_MANIFEST_FILE), 'utf8'),
      anchor: readFileSync(path.join(dir, 'apps/web/src/plugins/orders/plugin.json'), 'utf8'),
    })
    const first = mkdtempSync(path.join(tmpdir(), 'rf-uses-export-'))
    const second = mkdtempSync(path.join(tmpdir(), 'rf-uses-export-'))
    sandboxes.push(first, second)
    expect(run(host, ['export', 'orders', first]).status).toBe(0)
    const once = bytes(first)
    expect(once.root).toBe(once.anchor)
    // Formatted: the short array on one line, as Biome writes it (JSON.stringify never does).
    expect(once.root).toContain('"paths": ["apps/web/src/plugins/orders/**"]')
    expect(run(host, ['export', 'orders', second]).status).toBe(0)
    expect(bytes(second)).toEqual(once)
  })

  it('records none in a kit with no API table, and --hashes refuses there', () => {
    const host = makeHost({ table: false })
    installThenEdit(host, makePlugin())
    const plain = exportTo(host)
    expect(plain.status, plain.out).toBe(0)
    expect(plain.root().hashes).toBeUndefined()
    expect(plain.out).toContain('hashes: none recorded — this kit ships no API table')
    const refused = exportTo(host, ['--hashes'])
    expect(refused.status).toBe(1)
    expect(refused.out).toContain("--hashes needs this kit's API table")
  })
})
