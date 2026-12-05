/**
 * A plugin's dev wiring is its manifest's `dev` block, read by the kit at start-up
 * (`packages/kit-tools/src/plugins/plugin-dev.mjs`): `vite.config.ts`, the dev supervisor, the tunnel and the build
 * all take it from one reader, and a plugin edits no kit file. `coreEdits` is refused, and the
 * lines an older release wrote come out on `upgrade` / `remove` without taking the kit's own.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tunnelChildren } from '../../src/dev/tunnel-dev.mjs'
import {
  applyCoreEdits,
  coreLineOwner,
  pluginManifestProblems,
  revertCoreEditsKeeping,
} from '../../src/plugins/internal/plugin-lib.mjs'
import {
  devAliases,
  devProcesses,
  devProxyPrefixes,
  pluginDevProblems,
  readPluginDevs,
  siteHostBypass,
  viteDevProxy,
} from '../../src/plugins/plugin-dev.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
/**
 * The kit's own committed copy of a file — never the working tree, where kit CI's `plugins` job
 * has installed a plugin (and, while its pin predates the dev block, written its legacy lines).
 */
const kitFile = (rel: string) =>
  execFileSync('git', ['show', `HEAD:${rel}`], { cwd: REPO_ROOT, encoding: 'utf8' })

/** Today's two users, as their `dev` blocks. */
const ANALYTICS = {
  id: 'analytics',
  version: '4.0.0',
  minKit: '0.50.0',
  apiPrefixes: ['/cubejs-api'],
  dev: { aliases: { '@nivo/heatmap': 'ui/lib/nivo-heatmap.tsx' } },
}
const SITES = {
  id: 'sites',
  version: '1.0.0',
  minKit: '0.50.0',
  apiPrefixes: [],
  dev: {
    proxy: ['/site-assets'],
    siteHosts: true,
    processes: [
      {
        name: 'site',
        color: 'magenta',
        dev: ['vite', 'build', '--watch', '-c', '<pluginDir>/vite.site.config.ts'],
        build: ['vite', 'build', '-c', '<pluginDir>/vite.site.config.ts'],
      },
    ],
  },
}

const sandboxes: string[] = []
afterEach(() => {
  for (const d of sandboxes.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** An `apps/web` with these plugins installed (their manifests at `src/plugins/<id>/plugin.json`). */
function webDir(...manifests: Array<Record<string, unknown> | string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rf-plugin-dev-'))
  sandboxes.push(dir)
  manifests.forEach((m, i) => {
    const id = typeof m === 'string' ? `broken-${i}` : String(m.id)
    mkdirSync(path.join(dir, 'src/plugins', id), { recursive: true })
    writeFileSync(
      path.join(dir, 'src/plugins', id, 'plugin.json'),
      typeof m === 'string' ? m : JSON.stringify(m)
    )
  })
  // A barrel file beside them is not a plugin.
  writeFileSync(path.join(dir, 'src/plugins/ui.ts'), 'export {}\n')
  return dir
}

const proxyTo = (target = 'http://localhost:3001', extra: Record<string, unknown> = {}) => ({
  target,
  ...extra,
})

describe('the dev reader', () => {
  it('reads every installed manifest, by id, and skips one that does not parse', () => {
    const dir = webDir(SITES, ANALYTICS, '{ not json')
    const plugins = readPluginDevs({ webDir: dir })
    expect(plugins.map(p => p.id)).toEqual(['analytics', 'sites'])
    expect(plugins[0]).toMatchObject({ dir: 'src/plugins/analytics', apiPrefixes: ['/cubejs-api'] })
  })

  it('reads a plugin package beside the trees, its dir relative to apps/web', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rf-plugin-dev-'))
    sandboxes.push(root)
    const web = path.join(root, 'apps/web')
    mkdirSync(path.join(web, 'src/plugins/sites'), { recursive: true })
    writeFileSync(path.join(web, 'src/plugins/sites/plugin.json'), JSON.stringify(SITES))
    mkdirSync(path.join(root, 'packages/plugin-analytics'), { recursive: true })
    writeFileSync(
      path.join(root, 'packages/plugin-analytics/plugin.json'),
      JSON.stringify(ANALYTICS)
    )
    // A kit package is not a plugin, manifest or not.
    mkdirSync(path.join(root, 'packages/kit-core'), { recursive: true })
    const plugins = readPluginDevs({ webDir: web })
    expect(plugins.map(p => [p.id, p.dir])).toEqual([
      ['analytics', '../../packages/plugin-analytics'],
      ['sites', 'src/plugins/sites'],
    ])
    expect(devAliases(plugins, { webDir: web })).toEqual({
      '@nivo/heatmap': path.join(root, 'packages/plugin-analytics/ui/lib/nivo-heatmap.tsx'),
    })
  })

  it('ignores a dev block that fails validation rather than wiring half of it', () => {
    const dir = webDir({ ...ANALYTICS, dev: { proxy: ['/api/x'], aliases: { x: '../../x' } } })
    expect(readPluginDevs({ webDir: dir })[0]?.dev).toEqual({})
  })
})

describe('vite: proxies and aliases from the manifests', () => {
  const dir = () => webDir(SITES, ANALYTICS)

  it('proxies apiPrefixes and dev.proxy, then the site-host catch-all LAST', () => {
    const plugins = readPluginDevs({ webDir: dir() })
    const proxy = viteDevProxy(plugins, { proxyTo, api: 'http://localhost:3001' })
    expect(Object.keys(proxy)).toEqual(['/cubejs-api', '/site-assets', '^/'])
    expect(proxy['^/']).toEqual({
      target: 'http://localhost:3001',
      changeOrigin: false,
      bypass: siteHostBypass,
    })
    // Spread after the kit's own, as vite.config.ts does: the catch-all is still the last key.
    const all = { '/api': proxyTo(), '/ws': proxyTo(), ...proxy }
    expect(Object.keys(all).at(-1)).toBe('^/')
  })

  it('aliases onto files inside the plugin', () => {
    const d = dir()
    expect(devAliases(readPluginDevs({ webDir: d }), { webDir: d })).toEqual({
      '@nivo/heatmap': path.join(d, 'src/plugins/analytics/ui/lib/nivo-heatmap.tsx'),
    })
  })

  it('sends a *.localhost site host to wrangler with its Host, and lets anything else fall through', () => {
    expect(siteHostBypass({ headers: { host: 'acme.localhost:3000' }, url: '/' })).toBeUndefined()
    expect(siteHostBypass({ headers: { host: 'acme.localhost' }, url: '/' })).toBeUndefined()
    expect(siteHostBypass({ headers: { host: 'localhost:3000' }, url: '/home' })).toBe('/home')
    expect(siteHostBypass({ headers: {}, url: '/x' })).toBe('/x')
  })

  it('never proxies a prefix the kit already covers, and says each prefix once', () => {
    const plugins = [
      { id: 'a', dir: 'src/plugins/a', apiPrefixes: ['/x', '/api/a'], dev: { proxy: ['/x'] } },
    ]
    expect(devProxyPrefixes(plugins)).toEqual(['/x'])
  })

  it("the kit's vite.config.ts takes them from the reader, not from edited lines", () => {
    const text = kitFile('apps/web/vite.config.ts')
    expect(text).toContain('...viteDevProxy(plugins, { proxyTo, api: API })')
    expect(text).toContain('...devAliases(plugins, { webDir: import.meta.dirname })')
    expect(text).not.toContain("'^/'")
  })
})

describe('dev processes and build steps', () => {
  it('resolves <pluginDir> to the plugin directory relative to apps/web', () => {
    const plugins = readPluginDevs({ webDir: webDir(SITES, ANALYTICS) })
    expect(devProcesses(plugins, 'dev')).toEqual([
      {
        id: 'sites',
        name: 'site',
        color: '\u001b[35m',
        bin: 'vite',
        args: ['build', '--watch', '-c', 'src/plugins/sites/vite.site.config.ts'],
      },
    ])
    expect(devProcesses(plugins, 'build')[0]?.args).toEqual([
      'build',
      '-c',
      'src/plugins/sites/vite.site.config.ts',
    ])
  })

  it('the tunnel runs each dev process beside the API and the UI, through pnpm exec', () => {
    const procs = devProcesses(readPluginDevs({ webDir: webDir(SITES) }), 'dev')
    const children = tunnelChildren('https://dev.example.test', procs)
    expect(children).toHaveLength(3)
    expect(children[2]).toEqual([
      'pnpm',
      ['exec', 'vite', 'build', '--watch', '-c', 'src/plugins/sites/vite.site.config.ts'],
    ])
  })

  it('build:ui ends with the plugin build steps, so the gate and deploy run them', () => {
    const scripts = JSON.parse(kitFile('apps/web/package.json')).scripts as Record<string, string>
    expect(scripts['build:ui']).toMatch(
      /node \.\.\/\.\.\/packages\/kit-tools\/bin\/plugin-builds\.mjs$/
    )
    expect(scripts.build).toContain('pnpm build:ui')
    expect(scripts.deploy).toContain('pnpm build:ui')
  })
})

describe('plugin check: the dev block', () => {
  const fields = (dev: unknown) => pluginDevProblems(dev).map(p => `${p.field}: ${p.problem}`)

  it("accepts today's two users", () => {
    expect(pluginDevProblems(ANALYTICS.dev)).toEqual([])
    expect(pluginDevProblems(SITES.dev)).toEqual([])
    expect(pluginDevProblems(undefined)).toEqual([])
  })

  it('refuses a proxy path that is not a prefix or shadows a kit path', () => {
    for (const p of [
      '/api',
      '/api/x',
      '/auth',
      '/ws',
      '/mcp',
      '/oauth/x',
      '/.well-known/x',
      '/a',
    ]) {
      expect(fields({ proxy: [p] }).join(), p).toMatch(/overlaps a path the kit proxies/)
    }
    for (const p of ['cubejs', '^/', '/']) {
      expect(fields({ proxy: [p] }).join(), p).toMatch(/not a path prefix/)
    }
  })

  it('refuses an alias that leaves the plugin or takes the kit’s own', () => {
    expect(fields({ aliases: { x: '../other/x.ts' } }).join()).toMatch(/leaves the plugin/)
    expect(fields({ aliases: { x: '/abs/x.ts' } }).join()).toMatch(/not relative/)
    expect(fields({ aliases: { '@': 'x.ts' } }).join()).toMatch(/the kit owns/)
    expect(fields({ aliases: { '@/ui': 'x.ts' } }).join()).toMatch(/the kit owns/)
  })

  it('refuses a process with no usable name, a taken one or a bad command', () => {
    expect(fields({ processes: [{ dev: ['vite'] }] }).join()).toMatch(/no usable name/)
    expect(fields({ processes: [{ name: 'ui', dev: ['vite'] }] }).join()).toMatch(/taken/)
    expect(fields({ processes: [{ name: 's' }] }).join()).toMatch(/neither a dev nor a build/)
    expect(fields({ processes: [{ name: 's', dev: ['../bin/x'] }] }).join()).toMatch(/\[bin/)
    expect(
      fields({ processes: [{ name: 's', build: ['vite', '<pluginDir>/../x'] }] }).join()
    ).toMatch(/leaves the plugin/)
    expect(fields({ processes: [{ name: 's', dev: ['vite'], color: 'puce' }] }).join()).toMatch(
      /colour/
    )
    const odd = fields({ siteHosts: 'yes', extra: 1 }).join('\n')
    expect(odd).toMatch(/dev\.siteHosts: declares siteHosts as other than a boolean/)
    expect(odd).toMatch(/dev\.extra: is not a dev field/)
  })

  it('pluginManifestProblems carries them', () => {
    expect(
      pluginManifestProblems({ ...SITES, dev: { proxy: ['/api'] } }).map(p => p.field)
    ).toEqual(['dev.proxy'])
  })
})

describe('plugin check: coreEdits', () => {
  const edits = [{ file: 'apps/web/vite.config.ts', after: "'/ws': proxyTo(", lines: ['x'] }]

  it('refuses a non-empty coreEdits by name, pointing at the dev block', () => {
    const [p] = pluginManifestProblems({ ...ANALYTICS, coreEdits: edits })
    expect(p?.field).toBe('coreEdits')
    expect(p?.problem).toMatch(/refuses/)
    expect(p?.fix).toContain('"dev" block')
    expect(p?.fix).toContain('plugin upgrade')
  })

  it('passes an empty one', () => {
    expect(pluginManifestProblems({ ...ANALYTICS, coreEdits: [] })).toEqual([])
  })
})

describe('reverting what an older release wrote', () => {
  const kitVite = kitFile('apps/web/vite.config.ts')
  const old = [
    {
      file: 'apps/web/vite.config.ts',
      after: "'/ws': proxyTo(",
      lines: ["'/cubejs-api': proxyTo(),", "'/mcp': proxyTo(),"],
    },
    {
      file: 'apps/web/vite.config.ts',
      after: "'@': path.resolve(",
      lines: [
        "'@nivo/heatmap': path.resolve(import.meta.dirname, './src/plugins/analytics/ui/lib/nivo-heatmap.tsx'),",
      ],
    },
  ]
  /** An old analytics on a kit without `/mcp`, which a later kit upgrade then added. */
  const stale = kitVite
    .replace(
      /^(\s*)('\/ws': proxyTo\(.*\n)/m,
      "$1$2$1'/mcp': proxyTo(),\n$1'/cubejs-api': proxyTo(),\n"
    )
    .replace(/^(\s*)('@': path\.resolve\(.*\n)/m, `$1$2$1${old[1]?.lines[0]}\n`)

  it('removes the duplicate /mcp, the plugin’s copy, and leaves the kit’s under its comment', () => {
    expect(stale.split("'/mcp': proxyTo(),").length - 1).toBe(2)
    for (const kitText of [kitVite, null]) {
      const owner = coreLineOwner('apps/web/vite.config.ts', { kitText })
      const r = revertCoreEditsKeeping(stale, old, owner)
      expect(r.text).toBe(kitVite)
      expect(r.kept).toEqual(["'/mcp': proxyTo(),"])
    }
  })

  it('leaves the single kit line alone when the old release never duplicated it', () => {
    const applied = applyCoreEdits(kitVite, old)
    expect(applied.split("'/mcp': proxyTo(),").length - 1).toBe(1)
    const owner = coreLineOwner('apps/web/vite.config.ts', { kitText: kitVite })
    expect(revertCoreEditsKeeping(applied, old, owner).text).toBe(kitVite)
  })
})
