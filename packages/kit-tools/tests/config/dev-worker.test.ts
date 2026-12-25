/**
 * `packages/kit-tools/src/setup/dev-worker.mjs` — what `apps/web/vite.config.ts` hands
 * `@cloudflare/vite-plugin`, and the two small Vite plugins beside it. One dev process: the Worker
 * runs in workerd inside Vite; `vite build` writes the client to `dist/ui` and the Worker with its
 * deployable config to `dist/api`. Over temp directories, never the checkout: the check of this
 * checkout's own configs is kit-only, `apps/web/tests/kit-only/kit-tools/dev-worker.test.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BUILD_ID_DEFINE,
  BUILD_ID_META,
  BUILT_WORKER_CONFIG,
  buildId,
  buildIdentity,
  hostPublicFile,
  hostPublicPathAllowed,
  pluginBuildDirs,
  pluginBuildFile,
  serveHostPublic,
  servePluginBuilds,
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

describe('the host public folder, apps/web/public/', () => {
  // Vite's own defaults for server.fs.deny, as apps/web/vite.config.ts writes them out.
  const DENY = ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '**/.git/**', '.dev.vars']
  type Middleware = (
    req: { method: string; url: string },
    res: { setHeader: (k: string, v: string) => void; end: (body?: Buffer) => void },
    next: () => void
  ) => void
  type Hooks = {
    configResolved: (c: unknown) => void
    configureServer: (s: unknown) => void
    generateBundle: (this: unknown) => void
  }

  function app() {
    const dir = web()
    mkdirSync(path.join(dir, 'public/guide/images'), { recursive: true })
    mkdirSync(path.join(dir, 'src/ui/public'), { recursive: true })
    writeFileSync(path.join(dir, 'public/guide/images/a.png'), 'PNG')
    writeFileSync(path.join(dir, 'public/guide/notes.txt'), 'notes')
    return dir
  }
  function plugin(dir: string) {
    const p = serveHostPublic({ webDir: dir }) as unknown as Hooks
    p.configResolved({ server: { fs: { deny: DENY } }, publicDir: path.join(dir, 'src/ui/public') })
    return p
  }
  function get(dir: string, url: string, method = 'GET') {
    let handler: Middleware | undefined
    plugin(dir).configureServer({ middlewares: { use: (h: Middleware) => (handler = h) } })
    const headers: Record<string, string> = {}
    let body: string | undefined
    let fellThrough = false
    handler?.(
      { method, url },
      { setHeader: (k, v) => (headers[k] = v), end: b => (body = b?.toString()) },
      () => (fellThrough = true)
    )
    return { headers, body, fellThrough }
  }
  function build(dir: string, consumer = 'client') {
    const emitted: Record<string, string> = {}
    const warnings: string[] = []
    const ctx = {
      environment: { config: { consumer } },
      emitFile: (f: { fileName: string; source: Buffer }) =>
        (emitted[f.fileName] = f.source.toString()),
      warn: (m: string) => warnings.push(m),
      error: (m: string) => {
        throw new Error(m)
      },
    }
    plugin(dir).generateBundle.call(ctx)
    return { emitted, warnings }
  }

  it('answers a file there in dev with its content type, and HEAD without a body', () => {
    const dir = app()
    const png = get(dir, '/guide/images/a.png?v=2')
    expect(png).toEqual({
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' },
      body: 'PNG',
      fellThrough: false,
    })
    expect(get(dir, '/guide/notes.txt').headers['Content-Type']).toBe('text/plain')
    expect(get(dir, '/guide/notes.txt', 'HEAD').body).toBeUndefined()
  })

  it('falls through for anything else: a missing file, a folder, a POST, no folder at all', () => {
    const dir = app()
    expect(get(dir, '/guide/images/none.png').fellThrough).toBe(true)
    expect(get(dir, '/guide/images').fellThrough).toBe(true)
    expect(get(dir, '/').fellThrough).toBe(true)
    expect(get(dir, '/guide/notes.txt', 'POST').fellThrough).toBe(true)
    expect(get(web(), '/guide/notes.txt').fellThrough).toBe(true)
  })

  it('refuses dot-segments, dotfiles, denied names and symbolic links', () => {
    const dir = app()
    writeFileSync(path.join(dir, 'public/guide/.env'), 'SECRET=1')
    writeFileSync(path.join(dir, 'public/guide/key.pem'), 'KEY')
    writeFileSync(path.join(dir, 'secret.txt'), 'outside')
    symlinkSync(path.join(dir, 'secret.txt'), path.join(dir, 'public/guide/link.txt'))
    symlinkSync(path.join(dir, 'src'), path.join(dir, 'public/linked'))
    const pub = path.join(dir, 'public')
    for (const url of [
      '/guide/../../secret.txt',
      '/guide/%2e%2e/%2e%2e/secret.txt',
      '/guide/./notes.txt',
      '/guide//notes.txt',
      '/guide/.env',
      '/guide/key.pem',
      '/guide/link.txt',
      '/linked/ui/public/x',
      '/guide\\notes.txt',
      '/%E0%A4%A',
    ]) {
      expect(hostPublicFile(pub, url, DENY), url).toBeNull()
      expect(get(dir, url).fellThrough, url).toBe(true)
    }
    expect(hostPublicPathAllowed('a/.git/b', DENY)).toBe(false)
    expect(hostPublicPathAllowed('guide/images/a.png', DENY)).toBe(true)
  })

  it('emits every file there into the client build at the same path, never the Worker build', () => {
    const dir = app()
    writeFileSync(path.join(dir, 'public/guide/.DS_Store'), 'x')
    const { emitted, warnings } = build(dir)
    expect(emitted).toEqual({ 'guide/images/a.png': 'PNG', 'guide/notes.txt': 'notes' })
    expect(warnings.join('\n')).toContain('guide/.DS_Store')
    expect(build(dir, 'server').emitted).toEqual({})
    expect(build(web()).emitted).toEqual({})
  })

  it("fails the build on a path Vite's public dir holds too, and on a symbolic link", () => {
    const dir = app()
    mkdirSync(path.join(dir, 'src/ui/public/guide'), { recursive: true })
    writeFileSync(path.join(dir, 'src/ui/public/guide/notes.txt'), 'other')
    expect(() => build(dir)).toThrow(/both hold: guide\/notes\.txt/)
    const linked = app()
    symlinkSync(path.join(linked, 'wrangler.toml'), path.join(linked, 'public/guide/w.toml'))
    expect(() => build(linked)).toThrow(/symbolic link.*guide\/w\.toml/)
  })

  it("keeps servePluginBuilds from answering a copy of the folder's directories in dist/ui", () => {
    expect(pluginBuildDirs(['assets', 'guide', 'site-assets'], ['robots.txt', 'guide'])).toEqual([
      'site-assets',
    ])
  })
})

describe('site-assets, which a plugin’s build and the app’s own folders share', () => {
  /** What dev answers: the host's folder first, then the plugins' builds, as vite.config.ts lists them. */
  function answer(dir: string, url: string) {
    type Handler = (req: object, res: object, next: () => void) => void
    const handlers: Handler[] = []
    const server = { middlewares: { use: (h: Handler) => handlers.push(h) } }
    for (const p of [serveHostPublic({ webDir: dir }), servePluginBuilds({ webDir: dir })]) {
      ;(p as unknown as { configureServer: (s: object) => void }).configureServer(server)
    }
    for (const handler of handlers) {
      let body: string | undefined
      let next = false
      const res = { setHeader: () => {}, end: (b?: Buffer) => (body = b?.toString()) }
      handler({ method: 'GET', url }, res, () => (next = true))
      if (!next) return body
    }
    return 'vite'
  }
  function put(dir: string, file: string, text: string) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), text)
  }

  it('serves both in dev, and the app’s source over a built copy of it', () => {
    const dir = web()
    put(dir, 'dist/ui/site-assets/site.js', 'built')
    put(dir, 'public/site-assets/fonts/brand.woff2', 'font')
    put(dir, 'dist/ui/site-assets/fonts/brand.woff2', 'stale')
    put(dir, 'src/ui/public/site-assets/mark.svg', 'mark')
    put(dir, 'dist/ui/site-assets/mark.svg', 'stale')
    expect(answer(dir, '/site-assets/site.js')).toBe('built')
    expect(answer(dir, '/site-assets/fonts/brand.woff2')).toBe('font')
    expect(answer(dir, '/site-assets/mark.svg')).toBe('vite')
    expect(answer(dir, '/site-assets/none.js')).toBe('vite')
  })
})

describe('buildIdentity: one id per build, in the Worker and in index.html', () => {
  const memo = Symbol.for('rocketflare.buildId')
  const g = globalThis as Record<symbol, unknown>
  afterEach(() => {
    delete g[memo]
  })
  type Hooks = {
    config: (c: object, e: { command: 'build' | 'serve' }) => void
    configEnvironment: (name: string) => { define: Record<string, string> } | undefined
    transformIndexHtml: () => { tag: string; attrs: Record<string, string> }[]
  }

  it('names a build by its time and commit, or by RF_BUILD_ID', () => {
    const now = new Date('2026-12-16T10:15:00.123Z')
    expect(buildId({ webDir: web(), env: {}, now })).toMatch(/^20261216T101500Z(-[0-9a-f]+)?$/)
    expect(buildId({ webDir: web(), env: { RF_BUILD_ID: ' ci-42 ' }, now })).toBe('ci-42')
  })

  it('defines the id for the Worker only, and writes it into index.html', () => {
    const plugin = buildIdentity({ webDir: web(), env: { RF_BUILD_ID: 'b-1' } }) as unknown as Hooks
    plugin.config({}, { command: 'build' })
    expect(plugin.configEnvironment('client')).toBeUndefined()
    expect(plugin.configEnvironment(WORKER_ENVIRONMENT)).toEqual({
      define: { [BUILD_ID_DEFINE]: '"b-1"' },
    })
    expect(plugin.transformIndexHtml()).toEqual([
      expect.objectContaining({ tag: 'meta', attrs: { name: BUILD_ID_META, content: 'b-1' } }),
    ])
  })

  it('keeps the first id for the whole build process, however often the config resolves', () => {
    const first = buildIdentity({ webDir: web(), env: { RF_BUILD_ID: 'one' } }) as unknown as Hooks
    first.config({}, { command: 'build' })
    const second = buildIdentity({ webDir: web(), env: { RF_BUILD_ID: 'two' } }) as unknown as Hooks
    second.config({}, { command: 'build' })
    expect(second.transformIndexHtml()[0].attrs.content).toBe('one')
  })

  it('says dev under the dev server', () => {
    const plugin = buildIdentity({ webDir: web(), env: { RF_BUILD_ID: 'x' } }) as unknown as Hooks
    plugin.config({}, { command: 'serve' })
    expect(plugin.transformIndexHtml()[0].attrs.content).toBe('dev')
    expect(plugin.configEnvironment(WORKER_ENVIRONMENT)?.define[BUILD_ID_DEFINE]).toBe('"dev"')
  })
})
