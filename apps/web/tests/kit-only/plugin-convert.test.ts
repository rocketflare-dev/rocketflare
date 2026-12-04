/**
 * `pnpm plugin convert example-feature` end to end, on a scratch copy of this checkout: every file
 * of the tree plugin is placed, no import is left for the author, the package typechecks on its
 * own (its `tsconfig.json`, nothing of the app), its engine imports nothing of the scaffold, and
 * `pnpm plugin check` is clean on the converted tree.
 *
 * The scratch copy is symlinks over this checkout, with real copies of exactly what the conversion
 * writes or deletes (the plan names them; the writer refuses to write through a symlink, so a
 * missed path fails here rather than touching the checkout). The package's own `node_modules` and
 * the host packages' links to it are what `pnpm install` would make. One test, because each step
 * needs the one before; its time is the conversion, one `tsc` over the package and one
 * `plugin check`.
 */
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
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

let scratch: string | null = null
afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

/** A tree of symlinks over the checkout (no `.git`). */
function linkTree(target: string) {
  mkdirSync(target, { recursive: true })
  for (const e of readdirSync(REPO)) {
    if (e !== '.git') symlinkSync(path.join(REPO, e), path.join(target, e))
  }
}

/** Make `rel` real in `target`: its parents real folders of links, itself a real copy. */
function realise(target: string, rel: string) {
  const parts = rel.split('/')
  let cur = ''
  for (let i = 0; i < parts.length; i += 1) {
    cur = cur ? `${cur}/${parts[i]}` : parts[i]
    const abs = path.join(target, cur)
    if (!existsSync(abs) && !isLink(abs)) return
    if (!lstatSync(abs).isSymbolicLink()) continue
    const src = path.join(REPO, cur)
    unlinkSync(abs)
    if (i === parts.length - 1) {
      cpSync(src, abs, { recursive: true, verbatimSymlinks: true })
      return
    }
    mkdirSync(abs)
    for (const e of readdirSync(src)) symlinkSync(path.join(src, e), path.join(abs, e))
  }
}

function isLink(abs: string) {
  try {
    return lstatSync(abs).isSymbolicLink()
  } catch {
    return false
  }
}

/** The package's `node_modules`, as `pnpm install` links it: kit packages and the host's libraries. */
function linkModules(target: string) {
  const pkg = JSON.parse(readFileSync(path.join(target, PKG, 'package.json'), 'utf8'))
  const nm = path.join(target, PKG, 'node_modules')
  const names = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ])
  const missing: string[] = []
  for (const name of names) {
    let src: string | null = null
    if (name.startsWith('@rocketflare/kit-')) {
      src = path.join(REPO, 'packages', name.slice('@rocketflare/'.length))
    } else {
      for (const base of ['apps/web', '.', 'packages/kit-sdk', 'packages/kit-tools']) {
        const candidate = path.join(REPO, base, 'node_modules', name)
        if (existsSync(candidate)) {
          src = realpathSync(candidate)
          break
        }
      }
    }
    if (!src) {
      missing.push(name)
      continue
    }
    mkdirSync(path.dirname(path.join(nm, name)), { recursive: true })
    symlinkSync(src, path.join(nm, name))
  }
  expect(missing, 'dependencies with nothing to link').toEqual([])
  // The host packages that now import the plugin by name.
  for (const host of ['apps/web', 'apps/cli', 'packages/shared']) {
    realise(target, `${host}/node_modules/@rocketflare`)
    const link = path.join(target, host, 'node_modules/@rocketflare', `plugin-${ID}`)
    if (!existsSync(link)) symlinkSync(path.join(target, PKG), link)
  }
}

const run = (cmd: string, args: string[], cwd: string) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } })

describe('pnpm plugin convert example-feature', () => {
  it('places every file, leaves nothing, and the package typechecks alone and checks clean', () => {
    scratch = mkdtempSync(path.join(tmpdir(), 'plugin-convert-'))
    const target = path.join(scratch, 'copy')
    linkTree(target)
    realise(target, 'packages')

    // The plan: what it would write, nothing written.
    const planned = run(process.execPath, [BIN, 'convert', ID, '--json'], target)
    // Refused here (exit 1) only because every path it writes is still a link into the checkout.
    expect(planned.status, planned.stderr).toBe(1)
    const plan = JSON.parse(planned.stdout) as {
      placed: { from: string; to: string | null }[]
      outside: string[]
      left: unknown[]
      writes: string[]
      deletes: string[]
      problems: string[]
    }
    expect(plan.problems.filter(p => !/passes through the symlink/.test(p))).toEqual([])
    expect(plan.outside).toEqual([])
    expect(plan.placed.length).toBeGreaterThan(30)
    expect(plan.left).toEqual([])
    for (const rel of new Set([...plan.writes, ...plan.deletes])) {
      const top = rel.startsWith('.claude/') ? 3 : 5
      realise(target, rel.split('/').slice(0, top).join('/'))
    }
    expect(existsSync(path.join(target, PKG))).toBe(false)

    // The command itself writes it.
    const apply = run(process.execPath, [BIN, 'convert', ID, '--apply', '--allow-dirty'], target)
    expect(apply.status, apply.stdout + apply.stderr).toBe(0)
    expect(apply.stdout).toContain('Nothing left for the author.')
    for (const p of plan.placed) {
      if (p.to) expect(existsSync(path.join(target, p.to)), p.to).toBe(true)
    }

    // The engine imports nothing of the scaffold and nothing of the app: its own files and kit
    // packages only.
    const src = path.join(target, PKG, 'src')
    const engineFiles = (readdirSync(src, { recursive: true }) as string[]).filter(f =>
      /\.tsx?$/.test(f)
    )
    const escapes: string[] = []
    for (const f of engineFiles) {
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

    // Alone: the package's own tsconfig, its own node_modules, nothing of the app.
    linkModules(target)
    const tsc = run(
      path.join(REPO, 'node_modules/.bin/tsc'),
      ['--noEmit', '-p', '.'],
      path.join(target, PKG)
    )
    expect(tsc.stdout + tsc.stderr).toBe('')
    expect(tsc.status).toBe(0)

    // `plugin check` reads what git tracks.
    realise(target, 'packages/kit-tools')
    run('git', ['init', '-q'], target)
    run(
      'git',
      ['add', '--', PKG, 'apps', 'packages/shared', '.claude', '.rocketflare.json'],
      target
    )
    const check = run(process.execPath, [BIN, 'check', ID], target)
    // `plugin check` reports every installed plugin; a host with others installed (the CI job
    // that adds published plugins) prints their warnings too. Only this plugin's lines count.
    const about = (check.stdout + check.stderr)
      .split('\n')
      .filter(line => /^(✖|warn)/.test(line) && (line.includes(ID) || line.includes(PKG)))
    expect(about).toEqual([])
    expect(check.status, check.stdout + check.stderr).toBe(0)
    expect(statSync(path.join(target, PKG, 'plugin.json')).isFile()).toBe(true)
  }, 30_000)
})
