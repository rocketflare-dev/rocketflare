/**
 * `dev.browserPlugins`: Vite plugins that an installed plugin adds to the browser's build and dev server
 * (`../../src/plugins/plugin-dev.mjs`). Over real builds: it reaches the browser's files, never the
 * Worker's, and one that cannot be kept to them is refused.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createBuilder, createServer, type InlineConfig } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BROWSER_PLUGIN_HOOKS,
  browserPluginModule,
  browserPlugins,
  missingBrowserPlugins,
  pluginDevProblems,
  readPluginDevs,
} from '../../src/plugins/plugin-dev.mjs'

const sandboxes: string[] = []
afterEach(() => {
  for (const d of sandboxes.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Rewrites one word, in every environment it is given. */
const SWAP =
  "export const swap = () => ({ name: 'swap', transform: code => code.replaceAll('SECRET', 'STUB') })\n"

/** An app with one plugin package whose `./build` is `build`, naming `names`. Its `apps/web`. */
function app(build: string | null, names: unknown = ['swap'], exported = './src/build.mjs') {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-browser-plugins-'))
  sandboxes.push(root)
  const pkg = path.join(root, 'packages/plugin-orders')
  const web = path.join(root, 'apps/web')
  mkdirSync(path.join(pkg, 'src'), { recursive: true })
  mkdirSync(web, { recursive: true })
  const manifest = { id: 'orders', dev: names === null ? {} : { browserPlugins: names } }
  writeFileSync(path.join(pkg, 'plugin.json'), JSON.stringify(manifest))
  writeFileSync(
    path.join(pkg, 'package.json'),
    JSON.stringify({ name: '@a/plugin-orders', type: 'module', exports: { './build': exported } })
  )
  if (build !== null) writeFileSync(path.join(pkg, 'src/build.mjs'), build)
  writeFileSync(path.join(web, 'main.js'), "console.log('SECRET')\n")
  return web
}
const load = (webDir: string) => browserPlugins(readPluginDevs({ webDir }), { webDir })
const config = (webDir: string): InlineConfig => ({
  configFile: false,
  envFile: false,
  root: webDir,
  logLevel: 'silent',
  plugins: [load(webDir)],
})

/** What a build with a browser and a Worker environment wrote, by environment. */
async function built(webDir: string) {
  const environment = (name: string) => ({
    build: {
      outDir: path.join(webDir, 'dist', name),
      rollupOptions: { input: path.join(webDir, 'main.js') },
    },
  })
  const builder = await createBuilder({
    ...config(webDir),
    environments: {
      client: environment('client'),
      worker: { consumer: 'server', ...environment('worker') },
    },
  })
  for (const one of Object.values(builder.environments)) {
    if (one.name === 'client' || one.name === 'worker') await builder.build(one)
  }
  const text = (name: string) => {
    const dir = path.join(webDir, 'dist', name)
    return readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter(file => /\.m?js$/.test(file))
      .map(file => readFileSync(path.join(dir, file), 'utf8'))
      .join('')
  }
  return { client: text('client'), worker: text('worker') }
}

describe('a plugin’s browser plugins', () => {
  it('change what the browser gets and nothing the Worker does', async () => {
    const { client, worker } = await built(app(SWAP))
    expect(client).toContain('STUB')
    expect(client).not.toContain('SECRET')
    expect(worker).toContain('SECRET')
    expect(worker).not.toContain('STUB')
  })

  it('stay with the browser when they ask for every environment', async () => {
    const greedy = SWAP.replace("name: 'swap',", "name: 'swap', applyToEnvironment: () => true,")
    expect((await built(app(greedy))).worker).toContain('SECRET')
    const none = SWAP.replace("name: 'swap',", "name: 'swap', applyToEnvironment: () => false,")
    expect((await built(app(none))).client).toContain('SECRET')
  })

  it('do in dev what they do in a build', async () => {
    const server = await createServer({
      ...config(app(SWAP)),
      server: { middlewareMode: true, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true },
      appType: 'custom',
    })
    try {
      const code = async (name: 'client' | 'ssr') =>
        (await server.environments[name].transformRequest('/main.js'))?.code
      expect(await code('client')).toContain('STUB')
      expect(await code('ssr')).toContain('SECRET')
    } finally {
      await server.close()
    }
  })

  it('are none for an app whose plugins name none, or that has no plugin', async () => {
    expect(await load(app(null, null))).toEqual([])
    const empty = mkdtempSync(path.join(tmpdir(), 'rf-browser-plugins-'))
    sandboxes.push(empty)
    expect(await load(empty)).toEqual([])
  })

  it('get the app’s folder', async () => {
    const web = app('export const swap = ({ webDir }) => ({ name: webDir })\n')
    expect((await load(web)).map(plugin => plugin.name)).toEqual([web])
  })
})

describe('what stops the build, by name', () => {
  it.each([
    ['no such export', "export const other = () => ({ name: 'x' })\n", 'does not export'],
    ['not a function', "export const swap = { name: 'x' }\n", 'does not export as a function'],
    ['no plugin', 'export const swap = () => 1\n', 'does not return a Vite plugin'],
    ['no name', 'export const swap = () => ({})\n', 'does not return a Vite plugin'],
    ['a missing file', null, 'does not exist'],
  ])('%s', async (_, build, says) => {
    await expect(load(app(build))).rejects.toThrow(says)
  })

  it.each([
    'config',
    'configResolved',
    'configEnvironment',
    'configureServer',
    'buildApp',
    'options',
  ])('a hook that would reach the Worker: %s', async hook => {
    const build = `export const swap = () => ({ name: 'x', ${hook}() {} })\n`
    await expect(load(app(build))).rejects.toThrow(`which has ${hook}.`)
    expect(BROWSER_PLUGIN_HOOKS).not.toContain(hook)
  })

  it('a plugin that hands over another one through applyToEnvironment', async () => {
    const build =
      "export const swap = () => ({ name: 'x', applyToEnvironment: () => ({ name: 'y', config() {} }) })\n"
    const web = app(build)
    await expect(built(web)).rejects.toThrow('something else than true or false')
  })

  it('a "./build" that is not src/build.ts, or a plugin that is no package', async () => {
    await expect(load(app(SWAP, ['swap'], './src/tool.mjs'))).rejects.toThrow('not ./src/build.ts')
    const tree = mkdtempSync(path.join(tmpdir(), 'rf-browser-plugins-'))
    sandboxes.push(tree)
    expect(browserPluginModule(tree).problem).toContain('only a package')
  })
})

describe('plugin check', () => {
  it('refuses a list that is no list of export names', () => {
    const fields = (browser: unknown) =>
      pluginDevProblems({ browserPlugins: browser }).map(p => p.field)
    expect(fields(['swap'])).toEqual([])
    for (const wrong of ['swap', [1], ['./src/build.ts'], ['a', 'a']]) {
      expect(fields(wrong), JSON.stringify(wrong)).toEqual(['dev.browserPlugins'])
    }
  })

  it('finds a name the source does not export, without running it', () => {
    const source =
      "import x from 'not-installed'\nexport function one() {}\nexport const two = 1\nexport { a as three, four } from './x'\nconst five = 1\n"
    expect(missingBrowserPlugins(source, ['one', 'two', 'three', 'four'])).toEqual([])
    expect(missingBrowserPlugins(source, ['on', 'a', 'five'])).toEqual(['on', 'a', 'five'])
  })
})
