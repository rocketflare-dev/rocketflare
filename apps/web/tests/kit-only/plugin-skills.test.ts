/**
 * The plugin skills slot: a plugin ships agent skills at `skills/<dir>/`, declares
 * them in `"skills"`, and `pnpm plugin` installs them at `.claude/skills/<dir>/`.
 *
 * Two halves. The RULES are pure functions over strings and are driven with fixtures. The
 * LIFECYCLE — add, check, upgrade, remove — runs the real `packages/kit-tools/bin/plugin.mjs` against a throwaway
 * host: a temp git repository holding a copy of `scripts/` and the handful of files the script
 * reads, so an install can really be applied and undone without touching this checkout. The
 * same harness, with a fake `pnpm` on PATH, drives `upgrade`'s dependency half at the end. The
 * `config` project: no database.
 */
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  BARRELS,
  PLUGIN_MANIFEST_FILE,
  pluginSkillDirs,
  SKILLS_ROOT,
  skillDirProblem,
  skillTarget,
} from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { afterEach, describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

const skillMd = (name: string, description = `Use the ${name} skill.`, body = '# Body\n') =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`

// ---------------------------------------------------------------- the rules

describe('skill directories', () => {
  it('are namespaced by the plugin id, exactly like its tables and jobs', () => {
    expect(skillDirProblem('orders', 'orders')).toBeNull()
    expect(skillDirProblem('orders', 'orders-admin')).toBeNull()
    expect(skillDirProblem('orders', 'order')).toMatch(/not namespaced/)
    expect(skillDirProblem('orders', 'ordersx')).toMatch(/not namespaced/)
    expect(skillDirProblem('orders', 'rf-plugin')).toMatch(/kit's namespace/)
    expect(skillDirProblem('orders', 'Orders')).toMatch(/must be a directory name/)
    expect(skillDirProblem('orders', 42)).toMatch(/must be a directory name/)
  })

  it('land under .claude/skills/', () => {
    expect(SKILLS_ROOT).toBe('.claude/skills/')
    expect(skillTarget('orders')).toBe('.claude/skills/orders/')
    expect(pluginSkillDirs({ skills: ['orders', 7, 'orders-x'] })).toEqual(['orders', 'orders-x'])
    expect(pluginSkillDirs({})).toEqual([])
    expect(pluginSkillDirs(null)).toEqual([])
  })
})

// ---------------------------------------------------------------- the lifecycle, for real

const sandboxes: string[] = []
afterEach(() => {
  for (const dir of sandboxes.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Whatever the developer's global git config says about identity, signing or tags. */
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

/**
 * A host the script can write to: this checkout's `scripts/`, its ledger, its barrels, the kit's
 * own `rf-plugin` skill (so a collision with a kit skill is real), and a `.rocketflare.json` for an
 * app called Acme with no plugin surfaces — a vendored plugin's files are not copied, so recording
 * it would make every `check` fail on its missing anchor.
 */
function _makeHost({
  kit = false,
  appVersion,
  kitVersion,
}: {
  kit?: boolean
  /** The root `package.json` `version` — a renamed copy's is its own, `0.1.0`. */
  appVersion?: string
  /** `.rocketflare.json` `kit.version` — where a copy records the kit it came from. */
  kitVersion?: string | null
} = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-skills-host-'))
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
    '.claude/skills/rf-plugin/SKILL.md',
    ...Object.values(BARRELS).map(b => b.file),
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
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))
  manifest.surfaces = manifest.surfaces.filter((s: { kind?: string }) => s.kind !== 'plugin')
  // An APP, which is where a plugin is installed — and `upgrade` translates what it patches into
  // the app's names, which the kit itself (no `app`) has none of.
  // `kit: true` keeps `app: null` — the kit's own repository, which translates nothing.
  manifest.app = kit ? null : { slug: 'acme', display: 'Acme' }
  if (kitVersion !== undefined) manifest.kit.version = kitVersion
  if (appVersion !== undefined) {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
    pkg.version = appVersion
    write(root, 'package.json', `${JSON.stringify(pkg, null, 2)}\n`)
  }
  write(root, '.rocketflare.json', `${JSON.stringify(manifest, null, 2)}\n`)
  write(root, '.gitignore', '.rocketflare.local.json\n.upgrade/\nnode_modules/\n')
  // `pnpm exec biome` resolves this before anything on PATH. Formatting is not what is under test,
  // and a host with no `biome.json` would reformat the anchor with Biome's defaults — after which
  // an upgrade's patch no longer matches it.
  write(root, 'node_modules/.bin/biome', '#!/bin/sh\nexit 0\n')
  chmodSync(path.join(root, 'node_modules/.bin/biome'), 0o755)
  // `plugin check` parses (typescript6, oxc-parser) and fails a host with no node_modules: a copy always
  // has both, so the throwaway host borrows the kit's parser.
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

interface PluginFixture {
  id?: string
  version?: string
  minKit?: string
  skills?: string[]
  files?: Record<string, string>
  dependencies?: Record<string, Record<string, string>>
  /** Merged into the manifest as written, for fields only some cases care about. */
  manifest?: Record<string, unknown>
  /** The release tag (default: the bare version, a lockstep tag); `<id>-vX.Y.Z` is per-plugin. */
  tag?: string
}

/** A plugin repository with nothing but skills — the smallest thing the slot applies to. */
function _makePlugin(fixture: PluginFixture = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-skills-plugin-'))
  sandboxes.push(root)
  git(root, ['init', '-q'])
  writePluginVersion(root, fixture)
  return root
}

function writePluginVersion(root: string, fixture: PluginFixture) {
  const id = fixture.id ?? 'orders'
  const version = fixture.version ?? '1.0.0'
  const skills = fixture.skills ?? [id]
  const manifest = `${JSON.stringify(
    {
      id,
      label: id,
      version,
      repo: root,
      subdir: '',
      minKit: fixture.minKit ?? '0.1.0',
      uses: {},
      skills,
      ...(fixture.dependencies ? { dependencies: fixture.dependencies } : {}),
      ...fixture.manifest,
    },
    null,
    2
  )}\n`
  // Both copies, as a real plugin ships them: the release manifest, and the ANCHOR a host keeps —
  // which is the copy `upgrade` patches forward.
  write(root, PLUGIN_MANIFEST_FILE, manifest)
  write(root, `apps/web/src/plugins/${id}/plugin.json`, manifest)
  const files =
    fixture.files ?? Object.fromEntries(skills.map(s => [`skills/${s}/SKILL.md`, skillMd(s)]))
  for (const [rel, text] of Object.entries(files)) write(root, rel, text)
  git(root, ['add', '-A'])
  git(root, ['commit', '-qm', version])
  const tag = fixture.tag ?? version
  git(root, ['tag', '-a', '-m', tag, tag])
}

const _run = (host: string, args: string[], env?: NodeJS.ProcessEnv) => {
  try {
    return {
      status: 0,
      out: execFileSync('node', [path.join(host, 'packages/kit-tools/bin/plugin.mjs'), ...args], {
        cwd: host,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(env ? { env } : {}),
      }),
    }
  } catch (err) {
    const e = err as { status: number; stdout?: string; stderr?: string }
    return { status: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

/** Every file in the host, minus git's and the script's own scratch space. */
function _tree(root: string, prefix = ''): string[] {
  const out: string[] = []
  for (const e of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (['.git', '.upgrade', 'node_modules'].includes(e.name)) continue
    if (e.isDirectory()) out.push(..._tree(root, rel))
    else out.push(rel)
  }
  return out.sort()
}

const _sidecar = (host: string) =>
  JSON.parse(readFileSync(path.join(host, '.rocketflare.local.json'), 'utf8')) as {
    surfaces: { id: string; paths: string[] }[]
  }

// ---------------------------------------------------------------- upgrade and dependencies

/**
 * A `pnpm` on PATH that records every call and does what `add` does to a `package.json` — saving
 * a resolved-NEWER `^99.0.0` rather than the range asked for, as pnpm 10 really does — so the
 * dependency half of `upgrade` runs for real without a registry. `install` and `exec` succeed.
 */
function _fakePnpm(): { env: NodeJS.ProcessEnv; calls: () => string[] } {
  const dir = mkdtempSync(path.join(tmpdir(), 'rf-fake-pnpm-'))
  sandboxes.push(dir)
  const log = path.join(dir, 'calls.log')
  write(
    dir,
    'pnpm',
    `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const argv = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, argv.join(' ') + '\\n')
let dir = '.'
if (argv[0] === '--dir') dir = argv.splice(0, 2)[1]
if (argv[0] === 'add') {
  const file = path.join(process.cwd(), dir, 'package.json')
  const json = JSON.parse(fs.readFileSync(file, 'utf8'))
  json.dependencies = json.dependencies ?? {}
  for (const spec of argv.slice(1)) json.dependencies[spec.slice(0, spec.lastIndexOf('@'))] = '^99.0.0'
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\\n')
}
`
  )
  chmodSync(path.join(dir, 'pnpm'), 0o755)
  return {
    env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .filter(l => l && !l.startsWith('exec '))
        : [],
  }
}

const _webDeps = (host: string) =>
  (JSON.parse(readFileSync(path.join(host, 'apps/web/package.json'), 'utf8')).dependencies ??
    {}) as Record<string, string>
