/**
 * A plugin's dev wiring is its manifest's `dev` block, read by the kit at start-up
 * (`packages/kit-tools/src/plugins/plugin-dev.mjs`): `vite.config.ts`, the dev supervisor and the
 * build all take it from one reader, and a plugin edits no kit file. Since the Worker runs inside
 * Vite there is nothing to proxy: `proxy` and `siteHosts` are retired, read past with a warning.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  devAliases,
  devProcesses,
  pluginDevProblems,
  pluginDevWarnings,
  readPluginDevs,
  withoutRetiredDevFields,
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

/** A release from before 1.0: the same block with the two retired fields. */
const SITES_BEFORE_1_0 = {
  ...SITES,
  dev: { proxy: ['/site-assets'], siteHosts: true, ...SITES.dev },
}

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
    const dir = webDir({ ...ANALYTICS, dev: { aliases: { x: '../../x' }, processes: [] } })
    expect(readPluginDevs({ webDir: dir })[0]?.dev).toEqual({})
  })

  it('reads a release from before 1.0 without its retired fields, keeping the rest', () => {
    const dir = webDir(SITES_BEFORE_1_0)
    expect(readPluginDevs({ webDir: dir })[0]?.dev).toEqual(SITES.dev)
  })
})

describe('vite: aliases from the manifests', () => {
  it('aliases onto files inside the plugin', () => {
    const d = webDir(SITES, ANALYTICS)
    expect(devAliases(readPluginDevs({ webDir: d }), { webDir: d })).toEqual({
      '@nivo/heatmap': path.join(d, 'src/plugins/analytics/ui/lib/nivo-heatmap.tsx'),
    })
  })

  it("the kit's vite.config.ts takes them from the reader, and proxies nothing", () => {
    const text = kitFile('apps/web/vite.config.ts')
    expect(text).toContain('...devAliases(plugins, { webDir })')
    expect(text).toContain('cloudflare(workerPluginOptions({ webDir, command }))')
    expect(text).not.toMatch(/\bproxy\s*:/)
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

  it('pnpm build ends with the plugin build steps, so the gate and deploy run them', () => {
    const scripts = JSON.parse(kitFile('apps/web/package.json')).scripts as Record<string, string>
    expect(scripts.build).toMatch(
      /^vite build && .*node \.\.\/\.\.\/packages\/kit-tools\/bin\/plugin-builds\.mjs/
    )
    // The upload goes through wrangler-deploy.mjs, which reads its startup figure.
    const upload =
      'node ../../packages/kit-tools/bin/wrangler-deploy.mjs -c dist/api/wrangler.json '
    expect(scripts.deploy?.startsWith(`pnpm build && ${upload}`)).toBe(true)
    expect(scripts['deploy:staging']?.startsWith(`pnpm build:staging && ${upload}`)).toBe(true)
  })
})

describe('plugin check: the dev block', () => {
  const fields = (dev: unknown) => pluginDevProblems(dev).map(p => `${p.field}: ${p.problem}`)

  it("accepts today's two users", () => {
    expect(pluginDevProblems(ANALYTICS.dev)).toEqual([])
    expect(pluginDevProblems(SITES.dev)).toEqual([])
    expect(pluginDevProblems(undefined)).toEqual([])
  })

  it('warns on the retired proxy and siteHosts, and never fails on them', () => {
    expect(pluginDevProblems(SITES_BEFORE_1_0.dev)).toEqual([])
    expect(pluginDevWarnings(SITES_BEFORE_1_0.dev).map(w => w.field)).toEqual([
      'dev.proxy',
      'dev.siteHosts',
    ])
    expect(pluginDevWarnings(SITES.dev)).toEqual([])
    expect(pluginDevWarnings(undefined)).toEqual([])
    expect(withoutRetiredDevFields(SITES_BEFORE_1_0.dev)).toEqual(SITES.dev)
  })

  it('refuses an alias that leaves the plugin or takes the kit’s own', () => {
    expect(fields({ aliases: { x: '../other/x.ts' } }).join()).toMatch(/leaves the plugin/)
    expect(fields({ aliases: { x: '/abs/x.ts' } }).join()).toMatch(/not relative/)
    expect(fields({ aliases: { '@': 'x.ts' } }).join()).toMatch(/the kit owns/)
    expect(fields({ aliases: { '@/ui': 'x.ts' } }).join()).toMatch(/the kit owns/)
  })

  it('refuses a process with no usable name, a taken one or a bad command', () => {
    expect(fields({ processes: [{ dev: ['vite'] }] }).join()).toMatch(/no usable name/)
    for (const name of ['ui', 'web', 'api']) {
      expect(fields({ processes: [{ name, dev: ['vite'] }] }).join(), name).toMatch(/taken/)
    }
    expect(fields({ processes: [{ name: 's' }] }).join()).toMatch(/neither a dev nor a build/)
    expect(fields({ processes: [{ name: 's', dev: ['../bin/x'] }] }).join()).toMatch(/\[bin/)
    expect(
      fields({ processes: [{ name: 's', build: ['vite', '<pluginDir>/../x'] }] }).join()
    ).toMatch(/leaves the plugin/)
    expect(fields({ processes: [{ name: 's', dev: ['vite'], color: 'puce' }] }).join()).toMatch(
      /colour/
    )
    expect(fields({ extra: 1 }).join('\n')).toMatch(/dev\.extra: is not a dev field/)
  })
})
