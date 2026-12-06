/**
 * `packages/kit-tools/src/setup/dev-worker.mjs` — what `apps/web/vite.config.ts` hands
 * `@cloudflare/vite-plugin`, and the two small Vite plugins beside it. One dev process: the Worker
 * runs in workerd inside Vite; `vite build` writes the client to `dist/ui` and the Worker with its
 * deployable config to `dist/api`. Over temp directories, never the checkout, except the last
 * block, which reads this checkout's own configs.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BUILT_WORKER_CONFIG,
  pluginBuildDirs,
  pluginBuildFile,
  stripBuiltDevVars,
  WORKER_ENVIRONMENT,
  workerBuildOptions,
  workerPluginOptions,
  wranglerConfigPath,
} from '../../src/setup/dev-worker.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function web() {
  const dir = mkdtempSync(path.join(tmpdir(), 'rf-dev-worker-'))
  dirs.push(dir)
  writeFileSync(path.join(dir, 'wrangler.toml'), 'name = "app"\nmain = "src/worker.ts"\n')
  writeFileSync(
    path.join(dir, 'wrangler.staging.toml'),
    'name = "app-staging"\nmain = "src/worker.ts"\n'
  )
  return dir
}

describe('workerPluginOptions', () => {
  it('reads wrangler.toml by default, the staging toml when the plugin variable names it', () => {
    const dir = web()
    expect(wranglerConfigPath({ webDir: dir, env: {} })).toBe(path.join(dir, 'wrangler.toml'))
    const staging = { CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH: 'wrangler.staging.toml' }
    expect(workerPluginOptions({ webDir: dir, command: 'build', env: staging }).configPath).toBe(
      path.join(dir, 'wrangler.staging.toml')
    )
  })

  it('names one Worker environment and keeps local state where wrangler dev kept it', () => {
    const o = workerPluginOptions({ webDir: '/w', command: 'serve', env: {}, devVars: {} })
    expect(o.viteEnvironment).toEqual({ name: WORKER_ENVIRONMENT })
    expect(o.persistState).toEqual({ path: path.join('/w', '.wrangler/state') })
  })

  it('opens remote bindings in dev only, and never with Workers AI off', () => {
    const at = (command: 'serve' | 'build', devVars: Record<string, string>) =>
      workerPluginOptions({ webDir: '/w', command, env: {}, devVars })
    expect(at('serve', {}).remoteBindings).toBe(true)
    expect(at('build', {}).remoteBindings).toBe(false)
    expect(at('serve', { DEV_WORKERS_AI: 'off' }).remoteBindings).toBe(false)
  })

  it('drops [ai] in dev with Workers AI off, and never in a build', () => {
    const off = workerPluginOptions({
      webDir: '/w',
      command: 'serve',
      env: {},
      devVars: { DEV_WORKERS_AI: 'off' },
    })
    const config: { ai?: unknown; name: string } = { ai: { binding: 'AI' }, name: 'app' }
    off.config?.(config)
    expect(config).toEqual({ name: 'app' })
    const build = workerPluginOptions({
      webDir: '/w',
      command: 'build',
      env: { DEV_WORKERS_AI: 'off' },
      devVars: {},
    })
    expect(build.config).toBeUndefined()
  })
})

describe('the Worker build', () => {
  it('writes to dist/api, its entry named after the toml main', () => {
    const dir = web()
    const o = workerBuildOptions({ webDir: dir, env: {} })
    expect(o.outDir).toBe(path.join(dir, 'dist/api'))
    expect(o.rolldownOptions.output.entryFileNames).toBe('worker.js')
    expect(BUILT_WORKER_CONFIG).toBe('dist/api/wrangler.json')
  })

  it('keeps the local secrets the Vite plugin copies for preview out of the output', () => {
    const plugin = stripBuiltDevVars() as unknown as {
      apply: string
      generateBundle: (o: unknown, b: Record<string, unknown>) => void
    }
    expect(plugin.apply).toBe('build')
    const bundle: Record<string, unknown> = {
      'worker.js': {},
      'wrangler.json': {},
      '.dev.vars': {},
      '.dev.vars.staging': {},
    }
    plugin.generateBundle({}, bundle)
    expect(Object.keys(bundle)).toEqual(['worker.js', 'wrangler.json'])
  })
})

describe('serving what a plugin build wrote under dist/ui', () => {
  it("takes every directory but Vite's own output and the public dir's copies", () => {
    expect(
      pluginBuildDirs(['assets', 'site-assets', 'fonts', 'x'], ['fonts', 'robots.txt'])
    ).toEqual(['site-assets', 'x'])
  })

  it('maps a request into one of them, never out of it', () => {
    const dir = web()
    const dist = path.join(dir, 'dist/ui')
    mkdirSync(path.join(dist, 'site-assets'), { recursive: true })
    const dirs = ['site-assets']
    expect(pluginBuildFile(dist, dirs, '/site-assets/app.js?v=1')).toBe(
      path.join(dist, 'site-assets/app.js')
    )
    expect(pluginBuildFile(dist, dirs, '/assets/index.js')).toBeNull()
    expect(pluginBuildFile(dist, dirs, '/site-assets/../index.html')).toBeNull()
    expect(pluginBuildFile(dist, dirs, '/site-assets/%2e%2e/index.html')).toBeNull()
    expect(pluginBuildFile(dist, dirs, '/site-assets')).toBeNull()
    expect(pluginBuildFile(dist, dirs, '/%E0%A4%A')).toBeNull()
  })
})

describe("this checkout's configs", () => {
  const REPO = path.resolve(import.meta.dirname, '../../../..')
  const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')

  it('the Node test projects never load the Worker plugin', () => {
    for (const rel of ['apps/web/vitest.config.ts']) {
      const text = read(rel)
      expect(text, rel).not.toContain('@cloudflare/vite-plugin')
      expect(text, rel).not.toMatch(/from ['"]\.\/vite\.config/)
    }
  })
})
