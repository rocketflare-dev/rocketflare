/**
 * The kit's example plugin as `pnpm plugin convert example-feature` left it, a committed plugin
 * package (`packages/plugin-example-feature/`): its engine imports nothing of the scaffold or the
 * app, `pnpm plugin check` is clean for it, and the surface the conversion recorded is the one
 * `pnpm plugin add` records for the same plugin's release, so a converted plugin and an installed
 * one are told apart by nothing.
 *
 * The conversion itself is the library's, tested on fixtures in
 * `packages/kit-tools/tests/config/plugin-convert.test.ts`; there is no tree plugin left here to
 * convert end to end.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const REPO = path.resolve(import.meta.dirname, '../../../..')
const ID = 'example-feature'
const PKG = `packages/plugin-${ID}`
const BIN = 'packages/kit-tools/bin/plugin.mjs'
/** Every module specifier: `from '…'`, `import('…')`, `import '…'`, `vi.mock('…')`. */
const SPECIFIER =
  /(?:\bfrom\s+|\bimport\s*\(\s*|^import\s+|\bvi\.\w*[mM]ock\(\s*)['"]([^'"]+)['"]/gm

const scratch: string[] = []
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

const run = (args: string[]) =>
  spawnSync(process.execPath, [BIN, ...args], {
    cwd: REPO,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  })

type Surface = {
  id: string
  anchor: string
  package?: string
  paths: string[]
  registries: string[]
}

describe('the example plugin, converted to a package', () => {
  it('has an engine that imports nothing of the scaffold and nothing of the app', () => {
    const src = path.join(REPO, PKG, 'src')
    const files = (readdirSync(src, { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f))
    expect(files.length).toBeGreaterThan(15)
    const escapes: string[] = []
    for (const f of files) {
      const file = path.join(src, f)
      for (const [, s] of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
        if (s.startsWith('.')) {
          const resolved = path.resolve(path.dirname(file), s)
          if (!resolved.startsWith(`${src}${path.sep}`) && resolved !== src)
            escapes.push(`${f}: ${s}`)
        } else if (/^(@\/|@testkit\/|@rocketflare\/shared|@rocketflare\/plugin-)/.test(s)) {
          escapes.push(`${f}: ${s}`)
        }
      }
    }
    expect(escapes).toEqual([])
  })

  /**
   * `plugin check <id>` shows only that plugin's findings (and its collisions), and its exit code
   * is that plugin's, so it holds in a host with other plugins too (the CI job that installs them).
   */
  it('checks clean', () => {
    const check = run(['check', ID])
    const all = check.stdout + check.stderr
    expect(all.split('\n').filter(l => /✖|^\s*warn/.test(l))).toEqual([])
    expect(check.status, all).toBe(0)
    expect(all).toContain(`✔ ${ID} checks out`)
    expect(all).toContain(`(scoped to ${ID}; every plugin was read for collisions.`)
  })

  /**
   * The command over a copy of the tracked files: the rules on a plugin that keeps a service's key itself
   * (`packages/kit-tools/src/plugins/integration-rules.mjs`) read the package and its scaffold in the app.
   */
  it('fails once its package or its scaffold seals an API key', { timeout: 120_000 }, () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'rf-check-')))
    scratch.push(root)
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8' })
    for (const file of tracked.split('\0').filter(f => f && existsSync(path.join(REPO, f))))
      cpSync(path.join(REPO, file), path.join(root, file))
    for (const at of ['node_modules', 'packages/kit-tools/node_modules'])
      symlinkSync(path.join(REPO, at), path.join(root, at))
    for (const args of [
      ['init', '-q'],
      ['add', '-A'],
    ])
      execFileSync('git', args, { cwd: root })
    const sealing = [`${PKG}/src/services/key.ts`, `apps/web/src/plugins/${ID}/api/key.ts`]
    for (const file of sealing)
      writeFileSync(path.join(root, file), 'export const k = await sealSecret(cfg, body.apiKey)\n')
    const check = spawnSync(process.execPath, [BIN, 'check', ID, '--no-typecheck', '--json'], {
      cwd: root,
      encoding: 'utf8',
    })
    expect(check.stdout, check.stderr).not.toBe('')
    const { failures } = JSON.parse(check.stdout) as { failures: { id: string }[] }
    expect(failures.map(f => f.id).filter(id => id.includes('vendor-credential'))).toEqual(
      sealing.map(file => `${ID}:vendor-credential:${file}`)
    )
    expect(check.status).toBe(1)
  })

  /**
   * The same plugin, released and planned for install under another id: the surface `add` would
   * record is the converted one with the id changed (the anchor, the package, the paths and the
   * barrels). Planned only: `add` writes nothing without `--apply`.
   */
  it('records the surface `plugin add` records for its release', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rf-convert-twin-'))
    scratch.push(dir)
    cpSync(path.join(REPO, PKG), dir, {
      recursive: true,
      filter: src => path.basename(src) !== 'node_modules',
    })
    const to = 'twin-plugin'
    for (const base of [
      'scaffold/apps/web/src/plugins',
      'scaffold/apps/cli/src/plugins',
      'skills',
    ]) {
      const at = path.join(dir, base, ID)
      if (existsSync(at)) renameSync(at, path.join(dir, base, to))
    }
    const skill = path.join(dir, `skills/${to}/SKILL.md`)
    writeFileSync(skill, readFileSync(skill, 'utf8').replace(/^name: .*$/m, `name: ${to}`))
    // Its own repository (so it is not the kit's vendored plugin) and its own table namespace
    // (`example_` is the kit's examples').
    const manifest = JSON.parse(
      readFileSync(path.join(dir, 'plugin.json'), 'utf8')
        .replaceAll(ID, to)
        .replaceAll('"example_', '"twin_')
    )
    manifest.repo = 'https://github.com/acme/rocketflare-plugin-twin.git'
    writeFileSync(path.join(dir, 'plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
    pkg.name = `@rocketflare/plugin-${to}`
    writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
    const exported = run(['export', dir])
    expect(exported.status, exported.stdout + exported.stderr).toBe(0)

    const planned = run(['add', dir, '--json'])
    expect(planned.status, planned.stdout + planned.stderr).toBe(0)
    const added = (JSON.parse(planned.stdout) as { surface: Surface }).surface

    const converted = (
      JSON.parse(readFileSync(path.join(REPO, '.rocketflare.json'), 'utf8')) as {
        surfaces: Surface[]
      }
    ).surfaces.find(s => s.id === ID) as Surface
    const twin = (v: string) => v.replaceAll(ID, to)
    expect({
      anchor: added.anchor,
      package: added.package,
      paths: added.paths,
      registries: added.registries,
    }).toEqual({
      anchor: twin(converted.anchor),
      package: twin(converted.package as string),
      paths: converted.paths.map(twin),
      registries: converted.registries,
    })
  })
})
