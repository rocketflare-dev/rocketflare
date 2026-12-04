/**
 * `pnpm plugin check` re-derives a plugin's `uses` from its source instead of trusting the record,
 * fails a deep import the record cannot show, and compares recorded `hashes` with the kit's plugin
 * ledger — end to end, through the script, on a throwaway host and plugin. Kit tooling, so
 * kit-only.
 *
 * The gap this closes: `plugin check` used to read only the `uses` a plugin recorded at export, so
 * an import past the declared entries added in the plugin's repository after publishing passed
 * every check the host ran at install.
 */
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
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
import {
  BARREL_KINDS,
  BARRELS,
  PLUGIN_MANIFEST_FILE,
  removeBarrelLine,
} from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { PLUGIN_LEDGER_FILE } from '@rocketflare/kit-tools/plugins/internal/surface'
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

/** A fixture plugin ledger: `requestCtx` reaches `RequestCtx`, which reaches `Database`. */
const LEDGER_ROWS = {
  '@/plugins/api#Database': { kind: 'type', hash: 'dddddddddddd', refs: [] },
  '@/plugins/api#RequestCtx': { kind: 'interface', hash: 'bbbbbbbbbbbb', refs: ['Database'] },
  '@/plugins/api#createRouter': { kind: 'function', hash: 'eeeeeeeeeeee', refs: [] },
  '@/plugins/api#requestCtx': { kind: 'function', hash: 'aaaaaaaaaaaa', refs: ['RequestCtx'] },
}

/**
 * A host the script can run in: this checkout's `scripts/` and surface, stub plugin API files (so
 * an import of `@/plugins/api/http` RESOLVES — the refusal under test is the rule, not a missing
 * module), and, unless `ledger: false` (a copy), a plugin ledger.
 */
function makeHost({ ledger = true }: { ledger?: boolean } = {}): string {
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
  if (ledger) {
    write(root, PLUGIN_LEDGER_FILE, `${JSON.stringify({ rows: LEDGER_ROWS }, null, 2)}\n`)
  }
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

describe('recorded hashes against the plugin ledger', () => {
  const hashes = (over: Record<string, string> = {}) => ({
    '@/plugins/api#Database': 'dddddddddddd',
    '@/plugins/api#RequestCtx': 'bbbbbbbbbbbb',
    '@/plugins/api#requestCtx': 'aaaaaaaaaaaa',
    ...over,
  })

  it('passes when every recorded hash matches', () => {
    const host = makeHost()
    installThenEdit(host, makePlugin({ hashes: hashes() }))
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).not.toMatch(/hash|changed/)
  })

  it('warns, naming what changed, when a used row or a type it reaches moved', () => {
    const host = makeHost()
    const plugin = makePlugin({ hashes: hashes({ '@/plugins/api#Database': '000000000000' }) })
    const plan = run(host, ['add', plugin, '--local'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain(
      '⚠ @/plugins/api :: requestCtx changed since the plugin was exported (@/plugins/api#Database)'
    )
    installThenEdit(host, plugin)
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(
      /warn: .*uses requestCtx from @\/plugins\/api, whose shape changed since the plugin was exported: @\/plugins\/api#Database, which it reaches/
    )
  })

  it('fails when a used row with a recorded hash is gone from the ledger', () => {
    const host = makeHost()
    const source =
      "import { createRouter, requestCtx } from '@/plugins/api'\nexport const o = { createRouter, requestCtx }\n"
    const plugin = makePlugin(
      {
        uses: { '@/plugins/api': ['createRouter', 'requestCtx'] },
        hashes: hashes({ '@/plugins/api#createRouter': 'eeeeeeeeeeee' }),
      },
      source
    )
    installThenEdit(host, plugin)
    const ledger = JSON.parse(readFileSync(path.join(host, PLUGIN_LEDGER_FILE), 'utf8'))
    delete ledger.rows['@/plugins/api#createRouter']
    write(host, PLUGIN_LEDGER_FILE, JSON.stringify(ledger))

    // At install, before any file is copied: exit 6, a requirement unmet.
    const fresh = makeHost()
    write(fresh, PLUGIN_LEDGER_FILE, JSON.stringify(ledger))
    const plan = run(fresh, ['add', plugin, '--local'])
    expect(plan.status, plan.out).toBe(6)
    expect(plan.out).toContain("@/plugins/api :: createRouter has no row in this kit's ledger")

    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(1)
    expect(checked.out).toContain(
      'was built against createRouter from @/plugins/api, which has no row in this kit'
    )
  })

  /** The host's ledger with `requestCtx` deprecated in favour of `requestCtxAs`. */
  const deprecateRequestCtx = (host: string) => {
    const ledger = JSON.parse(readFileSync(path.join(host, PLUGIN_LEDGER_FILE), 'utf8'))
    ledger.rows['@/plugins/api#requestCtx'].deprecated = { since: null, use: 'requestCtxAs' }
    write(host, PLUGIN_LEDGER_FILE, JSON.stringify(ledger))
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

  it('warns on a member the app writes, naming its kit-package form, in a copy with no ledger', () => {
    const host = makeHost({ ledger: false })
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

  it('says it once, as app-written, where the ledger also deprecates the member', () => {
    const host = makeHost()
    write(
      host,
      'apps/web/src/plugins/api/index.ts',
      'export const requestCtx = 1\nexport const toolCtx = 1\n'
    )
    const ledger = JSON.parse(readFileSync(path.join(host, PLUGIN_LEDGER_FILE), 'utf8'))
    ledger.rows['@/plugins/api#toolCtx'] = {
      kind: 'function',
      hash: 'ffffffffffff',
      refs: [],
      deprecated: { use: 'toolCtx' },
    }
    write(host, PLUGIN_LEDGER_FILE, JSON.stringify(ledger))
    git(host, ['commit', '-qam', 'toolCtx'])
    installThenEdit(host, makePlugin({}, APP_WRITTEN_SOURCE))
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(APP_WRITTEN)
    expect(checked.out).not.toMatch(/toolCtx from @\/plugins\/api, which is deprecated/)
  })

  it('compares names only in a copy, which has no plugin ledger', () => {
    const host = makeHost({ ledger: false })
    installThenEdit(
      host,
      makePlugin({ hashes: hashes({ '@/plugins/api#Database': '000000000000' }) })
    )
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toContain('so its uses are compared by name only')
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

  it('writes no hashes into a manifest that had none, even in a checkout with the ledger', () => {
    const host = makeHost()
    installThenEdit(host, makePlugin())
    const exported = exportTo(host)
    expect(exported.status, exported.out).toBe(0)
    expect(exported.root().hashes).toBeUndefined()
    expect(exported.out).toContain('hashes: none recorded')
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

  it('records hashes when asked, refreshes them where they were, and drops them when asked', () => {
    const host = makeHost()
    installThenEdit(host, makePlugin())
    const asked = exportTo(host, ['--hashes'])
    expect(asked.status, asked.out).toBe(0)
    expect(asked.root().hashes).toEqual(HASHED.hashes)
    expect(asked.anchor().hashes).toEqual(HASHED.hashes)

    const hashed = makeHost()
    installThenEdit(hashed, makePlugin(HASHED))
    expect(exportTo(hashed).root().hashes).toEqual(HASHED.hashes)
    const dropped = exportTo(hashed, ['--no-hashes'])
    expect(dropped.status, dropped.out).toBe(0)
    expect(dropped.root().hashes).toBeUndefined()
    expect(dropped.anchor().hashes).toBeUndefined()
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

  it('refuses --hashes in a checkout with no ledger (a copy)', () => {
    const host = makeHost({ ledger: false })
    installThenEdit(host, makePlugin())
    const refused = exportTo(host, ['--hashes'])
    expect(refused.status).toBe(1)
    expect(refused.out).toContain("--hashes needs this checkout's plugin ledger")
  })
})
