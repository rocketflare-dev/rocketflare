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
import { createHash } from 'node:crypto'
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
  addPlanJson,
  applyCoreEdits,
  appOwnedProblems,
  BARRELS,
  buildPluginSurface,
  classifyPluginFile,
  PLUGIN_MANIFEST_FILE,
  pluginManifestProblems,
  pluginSkillDirs,
  renderAddPlan,
  SKILLS_ROOT,
  skillDirProblem,
  skillFileProblems,
  skillFrontmatter,
  skillTarget,
  surfaceDirectories,
  undeclaredSkillDirs,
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

describe('what a plugin tree may carry under skills/', () => {
  it('copies a DECLARED skill into .claude/skills/, file by file', () => {
    expect(classifyPluginFile('skills/orders/SKILL.md', 'orders', { skills: ['orders'] })).toEqual({
      role: 'copy',
      target: '.claude/skills/orders/SKILL.md',
      root: '.claude/skills/orders/',
      skill: 'orders',
    })
    expect(
      classifyPluginFile('skills/orders/providers/m365.md', 'orders', { skills: ['orders'] }).target
    ).toBe('.claude/skills/orders/providers/m365.md')
  })

  it('refuses an undeclared one — declaring is what lets remove find it again', () => {
    expect(classifyPluginFile('skills/orders/SKILL.md', 'orders').role).toBe('refused')
    expect(
      classifyPluginFile('skills/orders-extra/SKILL.md', 'orders', { skills: ['orders'] }).role
    ).toBe('refused')
    expect(classifyPluginFile('skills/README.md', 'orders', { skills: ['orders'] }).role).toBe(
      'refused'
    )
  })

  it("still treats the plugin repository's own .claude/ as its tooling", () => {
    expect(
      classifyPluginFile('.claude/skills/orders/SKILL.md', 'orders', { skills: ['orders'] }).role
    ).toBe('repo-only')
  })
})

describe('SKILL.md frontmatter', () => {
  it('reads name and description, including a folded description', () => {
    expect(skillFrontmatter(skillMd('orders', 'Manage orders.'))).toEqual({
      name: 'orders',
      description: 'Manage orders.',
    })
    expect(
      skillFrontmatter('---\nname: "orders"\ndescription: >\n  Two\n  lines.\n---\nbody')
    ).toEqual({ name: 'orders', description: 'Two lines.' })
    expect(skillFrontmatter('# no frontmatter')).toBeNull()
  })

  it('must name its own directory and say when it is used', () => {
    expect(skillFileProblems('orders', skillMd('orders'))).toEqual([])
    expect(skillFileProblems('orders', skillMd('orders-admin'))[0]).toMatch(
      /"name" must equal the directory/
    )
    expect(skillFileProblems('orders', '---\nname: orders\n---\n')[0]).toMatch(/no description/)
    expect(skillFileProblems('orders', '---\nname: orders\ndescription:\n---\n')[0]).toMatch(
      /no description/
    )
    expect(skillFileProblems('orders', '# hi')[0]).toMatch(/no frontmatter/)
    expect(skillFileProblems('orders', null)[0]).toMatch(/no SKILL.md/)
  })
})

describe('undeclared skill directories', () => {
  it("are the ones in a plugin's namespace that it does not declare", () => {
    expect(
      undeclaredSkillDirs('orders', ['orders'], ['orders', 'orders-extra', 'rf-plugin', 'other'])
    ).toEqual(['orders-extra'])
  })

  it('belong to the LONGER id when two installed ids share a prefix', () => {
    const host = ['example', 'example-feature', 'example-feature-x', 'example-other']
    const installed = ['example', 'example-feature']
    expect(undeclaredSkillDirs('example', ['example'], host, installed)).toEqual(['example-other'])
    expect(undeclaredSkillDirs('example-feature', ['example-feature'], host, installed)).toEqual([
      'example-feature-x',
    ])
  })
})

describe('the manifest field', () => {
  const base = { id: 'orders', version: '1.0.0', repo: 'https://x/y.git', minKit: '0.1.0' }
  const skillProblems = (skills: unknown) =>
    pluginManifestProblems({ ...base, skills }).filter(p => p.field === 'skills')

  it('is an array of namespaced directory names, each once', () => {
    expect(skillProblems(['orders', 'orders-admin'])).toEqual([])
    expect(skillProblems(undefined)).toEqual([])
    expect(skillProblems('orders')[0].problem).toMatch(/array of strings/)
    expect(skillProblems(['rf-plugin'])[0].problem).toMatch(/kit's namespace/)
    expect(skillProblems(['orders', 'orders'])[0].problem).toMatch(/twice/)
  })

  it('puts each skill directory on the surface, so remove deletes it', () => {
    const surface = buildPluginSurface(
      { ...base, skills: ['orders', 'orders-admin'] },
      { repo: base.repo, at: '2026-09-27' }
    )
    expect(surface.paths).toContain('.claude/skills/orders/**')
    expect(surface.paths).toContain('.claude/skills/orders-admin/**')
    expect(surfaceDirectories(surface)).toContain('.claude/skills/orders')
  })

  it('shows the skills in the install plan, as text and as data', () => {
    const plan = {
      manifest: { ...base, skills: ['orders'] },
      source: { repo: base.repo, subdir: '', ref: null, commit: null },
      host: { label: 'the kit itself', kitVersion: '0.13.0', recordsIn: 'x', translated: false },
      vendored: false,
      problems: [] as string[],
      files: [],
      byRoot: {},
      barrels: [],
      verify: null,
    }
    expect(renderAddPlan(plan).join('\n')).toMatch(/Skills .*\n {2}\.claude\/skills\/orders\//)
    expect(addPlanJson(plan).skills).toEqual([{ name: 'orders', target: '.claude/skills/orders/' }])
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
function makeHost({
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
function makePlugin(fixture: PluginFixture = {}): string {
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

const run = (host: string, args: string[], env?: NodeJS.ProcessEnv) => {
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
function tree(root: string, prefix = ''): string[] {
  const out: string[] = []
  for (const e of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (['.git', '.upgrade', 'node_modules'].includes(e.name)) continue
    if (e.isDirectory()) out.push(...tree(root, rel))
    else out.push(rel)
  }
  return out.sort()
}

const sidecar = (host: string) =>
  JSON.parse(readFileSync(path.join(host, '.rocketflare.local.json'), 'utf8')) as {
    surfaces: { id: string; paths: string[] }[]
  }

// A renamed copy's root package.json is the APP's version (the rename restarts it at 0.1.0); the
// kit version it came from is `.rocketflare.json` `kit.version`. `minKit` is checked against that.
describe('pnpm plugin add, the kit version a minKit is checked against', () => {
  it('is kit.version in a copy, never the app version in its package.json', () => {
    const host = makeHost({ appVersion: '0.1.0', kitVersion: '0.17.6' })
    const plugin = makePlugin({ minKit: '0.13.0' })
    const plan = run(host, ['add', plugin, '--local'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain('at kit 0.17.6')
    expect(plan.out).toContain('kit 0.17.6 is at or above minKit 0.13.0')
    const added = run(host, ['add', plugin, '--local', '--apply', '--allow-dirty'])
    expect(added.status, added.out).toBe(0)
    expect(run(host, ['check']).status).toBe(0)
  })

  it('refuses a copy whose kit.version is below minKit, naming the kit version', () => {
    const host = makeHost({ appVersion: '9.9.9', kitVersion: '0.12.0' })
    const refused = run(host, ['add', makePlugin({ minKit: '0.13.0' }), '--local'])
    expect(refused.status, refused.out).toBe(6)
    expect(refused.out).toContain("kit 0.12.0 is older than this plugin's minKit 0.13.0")
    expect(refused.out).not.toContain('9.9.9 is')
  })

  it('stops, naming the file, when a copy records no kit.version', () => {
    const host = makeHost({ appVersion: '0.1.0', kitVersion: null })
    const stopped = run(host, ['add', makePlugin({ minKit: '0.13.0' }), '--local'])
    expect(stopped.status).toBe(1)
    expect(stopped.out).toContain('.rocketflare.json has no kit.version')
  })

  it('is the root package.json version in the kit itself', () => {
    const host = makeHost({ kit: true, appVersion: '0.17.6', kitVersion: '0.1.0' })
    const plan = run(host, ['add', makePlugin({ minKit: '0.13.0' }), '--local'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain('at kit 0.17.6')
    const old = makeHost({ kit: true, appVersion: '0.12.0', kitVersion: '0.17.6' })
    const refused = run(old, ['add', makePlugin({ minKit: '0.13.0' }), '--local'])
    expect(refused.status, refused.out).toBe(6)
    expect(refused.out).toContain("kit 0.12.0 is older than this plugin's minKit 0.13.0")
  })
})

describe('pnpm plugin, with skills, end to end', () => {
  it('adds a skill where Claude Code finds it, checks it, and removes it without a trace', () => {
    const host = makeHost()
    const plugin = makePlugin({
      skills: ['orders', 'orders-admin'],
      files: {
        'skills/orders/SKILL.md': skillMd('orders'),
        'skills/orders/reference.md': '# Reference\n',
        'skills/orders-admin/SKILL.md': skillMd('orders-admin'),
      },
    })
    const before = tree(host)

    const plan = run(host, ['add', plugin, '--local'])
    expect(plan.status).toBe(0)
    expect(plan.out).toContain('.claude/skills/orders/')
    expect(existsSync(path.join(host, '.claude/skills/orders'))).toBe(false)

    const added = run(host, ['add', plugin, '--local', '--apply', '--allow-dirty'])
    expect(added.status, added.out).toBe(0)
    expect(readFileSync(path.join(host, '.claude/skills/orders/SKILL.md'), 'utf8')).toBe(
      skillMd('orders')
    )
    expect(existsSync(path.join(host, '.claude/skills/orders/reference.md'))).toBe(true)
    expect(existsSync(path.join(host, '.claude/skills/orders-admin/SKILL.md'))).toBe(true)
    expect(sidecar(host).surfaces[0].paths).toEqual(
      expect.arrayContaining(['.claude/skills/orders/**', '.claude/skills/orders-admin/**'])
    )
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)

    const removed = run(host, ['remove', 'orders', '--apply', '--allow-dirty'])
    expect(removed.status, removed.out).toBe(0)
    expect(tree(host).filter(f => f !== '.rocketflare.local.json')).toEqual(before)
  })

  it('fails check for a declared skill that is gone, misnamed, or one it never declared', () => {
    const host = makeHost()
    const plugin = makePlugin({ skills: ['orders', 'orders-admin'] })
    expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)

    rmSync(path.join(host, '.claude/skills/orders-admin'), { recursive: true })
    write(host, '.claude/skills/orders/SKILL.md', skillMd('wrong'))
    write(host, '.claude/skills/orders-extra/SKILL.md', skillMd('orders-extra'))
    const checked = run(host, ['check', '--json'])
    expect(checked.status).toBe(1)
    const ids = (JSON.parse(checked.out).failures as { id: string }[]).map(f => f.id)
    expect(ids).toEqual(
      expect.arrayContaining([
        'orders:skill:orders-admin',
        'orders:skill:orders',
        'orders:skill-undeclared:orders-extra',
      ])
    )
    // The kit's own skills are nobody's plugin's.
    expect(ids.some(i => i.includes('rf-plugin'))).toBe(false)
  })

  it('refuses a skill directory that already exists — the kit’s or anyone else’s', () => {
    const host = makeHost()
    // `rf` and `rf-*` are the kit's: a plugin claiming the kit's skill is refused before any write.
    const kitClash = run(host, [
      'add',
      makePlugin({ id: 'rf', skills: ['rf-plugin'] }),
      '--local',
      '--apply',
      '--allow-dirty',
    ])
    expect(kitClash.status).toBe(1)
    expect(kitClash.out).toContain("rf and rf-* are the kit's")
    expect(readFileSync(path.join(host, '.claude/skills/rf-plugin/SKILL.md'), 'utf8')).toBe(
      readFileSync(path.join(REPO_ROOT, '.claude/skills/rf-plugin/SKILL.md'), 'utf8')
    )

    write(host, '.claude/skills/orders/SKILL.md', skillMd('orders'))
    const mine = run(host, ['add', makePlugin(), '--local', '--apply', '--allow-dirty'])
    expect(mine.status).toBe(7)
  })

  it('refuses a plugin whose skills are undeclared, misnamed or undescribed', () => {
    const host = makeHost()
    const undeclared = makePlugin({
      skills: [],
      files: { 'skills/orders/SKILL.md': skillMd('orders') },
    })
    const a = run(host, ['add', undeclared, '--local'])
    expect(a.status).toBe(1)
    expect(a.out).toMatch(/skills\/orders\/SKILL\.md/)

    const misnamed = makePlugin({ files: { 'skills/orders/SKILL.md': skillMd('other') } })
    const b = run(host, ['add', misnamed, '--local'])
    expect(b.status).toBe(1)
    expect(b.out).toMatch(/"name" must equal the directory/)

    const outside = makePlugin({ skills: ['billing'] })
    const c = run(host, ['add', outside, '--local'])
    expect(c.status).toBe(1)
    expect(c.out).toMatch(/not namespaced/)
    expect(existsSync(path.join(host, '.claude/skills/billing'))).toBe(false)
  })

  it('upgrade REPLACES a skill, deletes what the release deleted, and drops an undeclared one', () => {
    const host = makeHost()
    const plugin = makePlugin({
      skills: ['orders', 'orders-admin'],
      files: {
        'skills/orders/SKILL.md': skillMd('orders', 'v1', '# One\n'),
        'skills/orders/reference.md': '# Reference\n',
        'skills/orders-admin/SKILL.md': skillMd('orders-admin'),
      },
    })
    expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'installed'])

    rmSync(path.join(plugin, 'skills/orders/reference.md'))
    rmSync(path.join(plugin, 'skills/orders-admin'), { recursive: true })
    writePluginVersion(plugin, {
      version: '1.1.0',
      skills: ['orders'],
      files: { 'skills/orders/SKILL.md': skillMd('orders', 'v2', '# Two\n') },
    })

    const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply', '--allow-dirty'])
    expect(up.status, up.out).toBe(0)
    expect(readFileSync(path.join(host, '.claude/skills/orders/SKILL.md'), 'utf8')).toBe(
      skillMd('orders', 'v2', '# Two\n')
    )
    expect(existsSync(path.join(host, '.claude/skills/orders/reference.md'))).toBe(false)
    expect(existsSync(path.join(host, '.claude/skills/orders-admin'))).toBe(false)
    const paths = sidecar(host).surfaces[0].paths
    expect(paths).toContain('.claude/skills/orders/**')
    expect(paths).not.toContain('.claude/skills/orders-admin/**')
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
  })

  it('upgrade moves from a lockstep tag to the plugin’s own <id>-vX.Y.Z release (#181)', () => {
    const host = makeHost()
    const plugin = makePlugin()
    const added = run(host, ['add', `${plugin}@1.0.0`, '--apply', '--allow-dirty'])
    expect(added.status, added.out).toBe(0)
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'installed'])
    writePluginVersion(plugin, {
      version: '1.1.0',
      tag: 'orders-v1.1.0',
      files: { 'skills/orders/SKILL.md': skillMd('orders', 'v2', '# Two\n') },
    })
    // Another plugin's newer release is never this one's.
    git(plugin, ['tag', '-a', '-m', 'other', 'other-v9.0.0'])

    // A bare version names the plugin's own tag; no --to takes the newest release of either form.
    const plan = run(host, ['upgrade', 'orders', '--to', '1.1.0'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain('orders  1.0.0 → 1.1.0')
    const up = run(host, ['upgrade', 'orders', '--apply'])
    expect(up.status, up.out).toBe(0)
    expect(readFileSync(path.join(host, '.claude/skills/orders/SKILL.md'), 'utf8')).toBe(
      skillMd('orders', 'v2', '# Two\n')
    )
    const recorded = JSON.parse(readFileSync(path.join(host, '.rocketflare.json'), 'utf8'))
    expect(recorded.surfaces.find((s: { id: string }) => s.id === 'orders')?.source).toMatchObject({
      version: '1.1.0',
    })
    expect(run(host, ['upgrade', 'orders']).out).toMatch(/already at orders-v1\.1\.0/)
  })

  it('upgrade merges the plugin’s edited files in the kit repository itself, which has no app names', () => {
    // There used to be a `deriveNames('rocketflare')` stand-in here, which throws ("the kit's own
    // name"): every patched file became a warning and the anchor stayed at the old version.
    // A file the kit edited after install is the one that is patched (an unedited one is replaced
    // whole, and the anchor is written from the target's manifest).
    const host = makeHost({ kit: true })
    const P = 'apps/web/src/plugins/orders'
    const lines = (first: string, last: string) =>
      [first, ...Array.from({ length: 8 }, (_, i) => `// ${i}`), last, ''].join('\n')
    const files = (last: string) => ({
      'skills/orders/SKILL.md': skillMd('orders'),
      [`${P}/notes.ts`]: lines('// one', last),
    })
    const plugin = makePlugin({ manifest: { paths: [`${P}/**`] }, files: files('// one') })
    const added = run(host, ['add', plugin, '--local', '--apply', '--allow-dirty'])
    expect(added.status, added.out).toBe(0)
    write(host, `${P}/notes.ts`, lines('// the kit’s own', '// one'))
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'installed'])
    writePluginVersion(plugin, {
      version: '1.1.0',
      manifest: { paths: [`${P}/**`] },
      files: files('// two'),
    })

    const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply', '--allow-dirty'])
    expect(up.status, up.out).toBe(0)
    expect(up.out).not.toContain("kit's own name")
    expect(up.out).toContain('1 merged')
    expect(readFileSync(path.join(host, `${P}/notes.ts`), 'utf8')).toBe(
      lines('// the kit’s own', '// two')
    )
    const anchor = JSON.parse(
      readFileSync(path.join(host, 'apps/web/src/plugins/orders/plugin.json'), 'utf8')
    )
    expect(anchor.version).toBe('1.1.0')
  })

  describe('the anchor after an upgrade', () => {
    const toml =
      'name = "x"\n[assets]\nnot_found_handling = "single-page-application"\nrun_worker_first = [\n  "/api/*",\n]\n'

    it('is rewritten from the target manifest, so remove restores what the release changed', () => {
      const host = makeHost()
      for (const f of ['wrangler.toml', 'wrangler.staging.toml']) write(host, `apps/web/${f}`, toml)
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'tomls'])
      const plugin = makePlugin({ skills: [], files: {} })
      expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'installed'])

      writePluginVersion(plugin, {
        version: '1.1.0',
        skills: [],
        files: {},
        manifest: {
          publicSites: { hostsVar: 'ORDERS_HOSTS' },
          vars: [{ key: 'ORDERS_HOSTS', example: 'www.example.test' }],
        },
      })
      const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply', '--allow-dirty'])
      expect([0, 8], up.out).toContain(up.status)
      const anchor = JSON.parse(
        readFileSync(path.join(host, 'apps/web/src/plugins/orders/plugin.json'), 'utf8')
      )
      expect(anchor.publicSites).toEqual({ hostsVar: 'ORDERS_HOSTS' })
      expect(readFileSync(path.join(host, 'apps/web/wrangler.toml'), 'utf8')).toContain(
        'not_found_handling = "none"'
      )

      const gone = run(host, ['remove', 'orders', '--apply', '--allow-dirty'])
      expect(gone.status, gone.out).toBe(0)
      expect(readFileSync(path.join(host, 'apps/web/wrangler.toml'), 'utf8')).toBe(toml)
      expect(readFileSync(path.join(host, 'apps/web/wrangler.staging.toml'), 'utf8')).toBe(toml)
    })
  })

  // `coreEdits` is refused since 0.50; a host can still hold the lines an OLDER release wrote.
  // `upgrade` and `remove` take them out from that release's manifest — but never the kit's own
  // copy of a line (a copy's dev server once lost its `/mcp` proxy this way).
  describe('core edits an older release wrote', () => {
    const vite = (extra?: string) =>
      [
        'export default {',
        '  proxy: {',
        "    '/api': proxyTo(),",
        "    '/ws': proxyTo(),",
        "    '/mcp': proxyTo(),",
        ...(extra ? [extra] : []),
        '  },',
        '}',
        '',
      ].join('\n')
    const edit = (lines: string[]) => ({
      coreEdits: [{ file: 'apps/web/vite.config.ts', after: "'/ws': proxyTo(", lines }],
    })
    // What a host on an older kit holds: the release's manifest, `coreEdits` and all, as its anchor,
    // the lines that kit's `add` wrote, and the release's commit recorded. Today's `add` refuses
    // such a manifest, so the host is installed from the same release without `coreEdits` and then
    // given what the old kit left.
    function installed(manifest: Record<string, unknown>, hostVite = vite()) {
      const host = makeHost()
      write(host, 'apps/web/vite.config.ts', hostVite)
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'vite'])
      const { coreEdits, ...plain } = manifest
      const plugin = makePlugin({ skills: [], files: {}, manifest: plain, tag: 'plain' })
      const added = run(host, ['add', plugin, '--local', '--apply', '--allow-dirty'])
      expect(added.status, added.out).toBe(0)
      writePluginVersion(plugin, { skills: [], files: {}, manifest })
      const anchor = 'apps/web/src/plugins/orders/plugin.json'
      write(host, anchor, readFileSync(path.join(plugin, anchor), 'utf8'))
      const viteFile = path.join(host, 'apps/web/vite.config.ts')
      writeFileSync(
        viteFile,
        applyCoreEdits(
          readFileSync(viteFile, 'utf8'),
          coreEdits as Parameters<typeof applyCoreEdits>[1]
        )
      )
      const file = path.join(host, '.rocketflare.local.json')
      const record = JSON.parse(readFileSync(file, 'utf8'))
      const commit = git(plugin, ['rev-parse', 'HEAD']).trim()
      for (const sfc of record.surfaces) if (sfc.source) sfc.source.commit = commit
      writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`)
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'installed'])
      return { host, plugin }
    }
    const count = (text: string, needle: string) => text.split(needle).length - 1
    const readVite = (host: string) =>
      readFileSync(path.join(host, 'apps/web/vite.config.ts'), 'utf8')

    it('add refuses a manifest declaring coreEdits, naming the dev block', () => {
      const host = makeHost()
      write(host, 'apps/web/vite.config.ts', vite())
      const plugin = makePlugin({
        skills: [],
        files: {},
        manifest: edit(["'/orders-api': proxyTo(),"]),
      })
      const added = run(host, ['add', plugin, '--local', '--apply', '--allow-dirty'])
      expect(added.status, added.out).toBe(6)
      expect(added.out).toMatch(/coreEdits: declares coreEdits, which this kit refuses/)
      expect(added.out).toContain('"dev" block')
      expect(readVite(host)).toBe(vite())
      expect(existsSync(path.join(host, 'apps/web/src/plugins/orders'))).toBe(false)
    })

    it('upgrade refuses a release that still declares coreEdits, before writing', () => {
      const { host, plugin } = installed(edit(["'/orders-api': proxyTo(),"]))
      const before = readVite(host)
      writePluginVersion(plugin, {
        version: '1.1.0',
        skills: [],
        files: {},
        manifest: edit(["'/orders-api': proxyTo(),", "'/orders-two': proxyTo(),"]),
      })
      const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'])
      expect(up.status, up.out).not.toBe(0)
      expect(up.out).toContain('coreEdits')
      expect(readVite(host)).toBe(before)
    })

    it("upgrade to a dev-block release leaves the kit's real vite.config.ts as the kit wrote it", () => {
      // The analytics case: an old release declared `/cubejs-api`, a stale `/mcp` (which the kit
      // now carries itself, under its own comment) and the `@nivo/heatmap` alias.
      // The committed copy: kit CI's `plugins` job has a plugin installed in the working tree.
      const kitVite = execFileSync('git', ['show', 'HEAD:apps/web/vite.config.ts'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      })
      const old = {
        apiPrefixes: ['/orders-api'],
        coreEdits: [
          {
            file: 'apps/web/vite.config.ts',
            after: "'/ws': proxyTo(",
            lines: ["'/orders-api': proxyTo(),", "'/mcp': proxyTo(),"],
          },
          {
            file: 'apps/web/vite.config.ts',
            after: "'@': path.resolve(",
            lines: [
              "'@nivo/heatmap': path.resolve(import.meta.dirname, './src/plugins/orders/ui/lib/nivo-heatmap.tsx'),",
            ],
          },
        ],
      }
      // Written on a kit without `/mcp`, which a later kit:upgrade added: two identical lines,
      // the plugin's straight after `'/ws'`, the kit's under its comment.
      const stale = kitVite
        .replace(
          /^(\s*)('\/ws': proxyTo\(.*\n)/m,
          "$1$2$1'/mcp': proxyTo(),\n$1'/orders-api': proxyTo(),\n"
        )
        .replace(/^(\s*)('@': path\.resolve\(.*\n)/m, `$1$2$1${old.coreEdits[1]?.lines[0]}\n`)
      expect(stale).not.toBe(kitVite)
      const { host, plugin } = installed(old, stale)
      const written = readVite(host)
      expect(written).toBe(stale)
      expect(count(written, "'/mcp': proxyTo(),")).toBe(2)
      expect(written).toContain("'@nivo/heatmap'")

      writePluginVersion(plugin, {
        version: '1.1.0',
        skills: [],
        files: {},
        manifest: {
          apiPrefixes: ['/orders-api'],
          dev: { aliases: { '@nivo/heatmap': 'ui/lib/nivo-heatmap.tsx' } },
        },
      })
      const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'])
      expect(up.status, up.out).toBe(0)
      expect(readVite(host)).toBe(kitVite)
      expect(up.out).toContain('kept (the kit or another plugin owns it): apps/web/vite.config.ts')
      expect(run(host, ['check']).out).not.toContain('coreEdits')
    })

    it("upgrade and remove keep a line the kit's own release carries, read from the kit mirror", () => {
      // The host's kit release (`.rocketflare.json` kit.version) ships `/reports` itself.
      const kitVite = vite("    '/reports': proxyTo(),")
      const { host, plugin } = installed(
        edit(["'/orders-api': proxyTo(),", "'/reports': proxyTo(),"]),
        kitVite
      )
      const kitSrc = mkdtempSync(path.join(tmpdir(), 'rf-kit-src-'))
      sandboxes.push(kitSrc)
      git(kitSrc, ['init', '-q'])
      write(kitSrc, 'apps/web/vite.config.ts', kitVite)
      git(kitSrc, ['add', '-A'])
      git(kitSrc, ['commit', '-qm', 'kit'])
      const { version } = JSON.parse(readFileSync(path.join(host, '.rocketflare.json'), 'utf8')).kit
      git(kitSrc, ['tag', version])
      git(host, ['clone', '-q', '--bare', kitSrc, path.join(host, '.upgrade/kit.git')])

      writePluginVersion(plugin, {
        version: '1.1.0',
        skills: [],
        files: {},
        manifest: { dev: { proxy: ['/orders-api'] } },
      })
      const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'])
      expect(up.status, up.out).toBe(0)
      expect(readVite(host)).toBe(kitVite)
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'upgraded'])

      const gone = run(host, ['remove', 'orders', '--apply'])
      expect(gone.status, gone.out).toBe(0)
      expect(readVite(host)).toBe(kitVite)
    })

    it('remove keeps a reserved proxy line and reverts the rest', () => {
      const stale = vite().replace(
        "    '/ws': proxyTo(),\n",
        "    '/ws': proxyTo(),\n    '/orders-api': proxyTo(),\n    '/mcp': proxyTo(),\n"
      )
      const { host } = installed(edit(["'/orders-api': proxyTo(),", "'/mcp': proxyTo(),"]), stale)
      expect(count(readVite(host), "'/mcp'")).toBe(2)
      const gone = run(host, ['remove', 'orders', '--apply'])
      expect(gone.status, gone.out).toBe(0)
      expect(readVite(host)).toBe(vite())
    })
  })

  describe('an app-owned plugin with no reachable source', () => {
    it('upgrade stops at once, saying the plugin lives only in this app', () => {
      const host = makeHost()
      const plugin = makePlugin({ skills: [], files: {} })
      expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)
      // What an app records for a plugin it wrote itself: a repo URL that leads nowhere.
      const nowhere = path.join(tmpdir(), `rf-no-such-repo-${process.pid}-${Date.now()}.git`)
      const file = path.join(host, '.rocketflare.local.json')
      const record = JSON.parse(readFileSync(file, 'utf8'))
      for (const s of record.surfaces) if (s.source) s.source.repo = nowhere
      writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`)

      const up = run(host, ['upgrade', 'orders'])
      expect(up.status, up.out).toBe(3)
      expect(up.out).toContain(`orders has no reachable source (repo ${nowhere})`)
      expect(up.out).toContain('lives only in this app')
      expect(up.out).not.toMatch(/cannot clone/)
      // `check` and `list` still read it from the tree.
      expect(run(host, ['check']).status).toBe(0)
      expect(run(host, ['list']).status).toBe(0)
    })
  })

  describe('appOwned paths', () => {
    const owned = 'apps/web/src/plugins/orders/app'
    const manifest = { appOwned: [owned] }

    /** A plugin at 1.0.0 with one owned file, one ordinary one, installed and committed. */
    function installed() {
      const host = makeHost()
      const plugin = makePlugin({
        skills: [],
        manifest,
        files: {
          [`${owned}/page.ts`]: 'export const page = 1\n',
          'apps/web/src/plugins/orders/server.ts': 'export const server = 1\n',
        },
      })
      const added = run(host, ['add', plugin, '--local', '--apply', '--allow-dirty'])
      expect(added.status, added.out).toBe(0)
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'installed'])
      return { host, plugin }
    }

    it('upgrade leaves them alone: no patch, no .rej, no new upstream file', () => {
      const { host, plugin } = installed()
      write(host, `${owned}/page.ts`, 'export const page = "mine"\n')
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'edited'])

      writePluginVersion(plugin, {
        version: '1.1.0',
        skills: [],
        manifest,
        files: {
          [`${owned}/page.ts`]: 'export const page = 2\n',
          [`${owned}/new.ts`]: 'export const fresh = true\n',
          'apps/web/src/plugins/orders/server.ts': 'export const server = 2\n',
        },
      })
      const plan = run(host, ['upgrade', 'orders', '--to', '1.1.0'])
      expect(plan.out).toContain(`${owned}/page.ts`)
      expect(plan.out).toContain('Left alone')

      const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'])
      expect(up.status, up.out).toBe(0)
      expect(readFileSync(path.join(host, `${owned}/page.ts`), 'utf8')).toBe(
        'export const page = "mine"\n'
      )
      expect(existsSync(path.join(host, `${owned}/page.ts.rej`))).toBe(false)
      expect(existsSync(path.join(host, `${owned}/new.ts`))).toBe(false)
      expect(readFileSync(path.join(host, 'apps/web/src/plugins/orders/server.ts'), 'utf8')).toBe(
        'export const server = 2\n'
      )
    })

    it('remove lists a changed or added file, refuses without the flag and deletes with it', () => {
      const { host } = installed()
      write(host, `${owned}/page.ts`, 'export const page = "mine"\n')
      write(host, `${owned}/extra.ts`, 'export const extra = 1\n')
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'edited'])

      const plan = run(host, ['remove', 'orders'])
      expect(plan.status, plan.out).toBe(0)
      expect(plan.out).toMatch(/changed\s+apps\/web\/src\/plugins\/orders\/app\/page\.ts/)
      expect(plan.out).toMatch(/added\s+apps\/web\/src\/plugins\/orders\/app\/extra\.ts/)
      expect(plan.out).toContain('--force-app-owned')

      const refused = run(host, ['remove', 'orders', '--apply'])
      expect(refused.status, refused.out).toBe(6)
      expect(refused.out).toContain('--force-app-owned')
      expect(readFileSync(path.join(host, `${owned}/page.ts`), 'utf8')).toContain('mine')

      const forced = run(host, ['remove', 'orders', '--apply', '--force-app-owned'])
      expect(forced.status, forced.out).toBe(0)
      expect(existsSync(path.join(host, owned))).toBe(false)
    })

    it('an untouched owned tree is removed with no flag', () => {
      const { host } = installed()
      const plan = run(host, ['remove', 'orders'])
      expect(plan.out).not.toContain('--force-app-owned')
      const gone = run(host, ['remove', 'orders', '--apply'])
      expect(gone.status, gone.out).toBe(0)
      expect(existsSync(path.join(host, owned))).toBe(false)
    })

    it('a plugin without the field upgrades and removes as before', () => {
      const host = makeHost()
      const plugin = makePlugin({
        skills: [],
        files: { [`${owned}/page.ts`]: 'export const page = 1\n' },
      })
      expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'installed'])
      writePluginVersion(plugin, {
        version: '1.1.0',
        skills: [],
        files: { [`${owned}/new.ts`]: 'export const fresh = true\n' },
      })
      const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'])
      expect(up.status, up.out).toBe(0)
      expect(existsSync(path.join(host, `${owned}/new.ts`))).toBe(true)
      write(host, `${owned}/new.ts`, 'export const fresh = false\n')
      git(host, ['add', '-A'])
      git(host, ['commit', '-qm', 'edited'])
      const gone = run(host, ['remove', 'orders', '--apply'])
      expect(gone.status, gone.out).toBe(0)
      expect(existsSync(path.join(host, owned))).toBe(false)
    })

    it('are validated against the manifest', () => {
      const base = { id: 'orders', paths: ['apps/web/src/plugins/orders/**'] }
      expect(appOwnedProblems(base)).toEqual([])
      expect(appOwnedProblems({ ...base, appOwned: [owned] })).toEqual([])
      expect(appOwnedProblems({ ...base, appOwned: 'x' })[0]).toMatch(/array/)
      expect(appOwnedProblems({ ...base, appOwned: ['apps/web/src/api'] })[0]).toMatch(/outside/)
      expect(appOwnedProblems({ ...base, appOwned: [`${owned}/**`] })[0]).toMatch(/glob/)
      expect(appOwnedProblems({ ...base, appOwned: ['apps/web/src/plugins/orders'] })[0]).toMatch(
        /anchor/
      )
    })
  })

  it('exports a skill back to skills/<dir>/, never .claude/', () => {
    const host = makeHost()
    const plugin = makePlugin()
    expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)
    const out = mkdtempSync(path.join(tmpdir(), 'rf-skills-export-'))
    sandboxes.push(out)
    const exported = run(host, ['export', 'orders', out])
    expect(exported.status, exported.out).toBe(0)
    expect(readFileSync(path.join(out, 'skills/orders/SKILL.md'), 'utf8')).toBe(skillMd('orders'))
    expect(existsSync(path.join(out, '.claude'))).toBe(false)
    const manifest = JSON.parse(readFileSync(path.join(out, PLUGIN_MANIFEST_FILE), 'utf8'))
    expect(manifest.skills).toEqual(['orders'])
    expect(manifest.paths.some((p: string) => p.startsWith('.claude/'))).toBe(false)
  })

  it('exports neither the host’s copy of the release notes nor the paths the host added', () => {
    const host = makeHost()
    const declared = ['apps/web/src/plugins/orders/**']
    const plugin = makePlugin({
      manifest: { paths: declared },
      files: {
        'skills/orders/SKILL.md': skillMd('orders'),
        'docs/upgrades/1.0.0.md': '# orders 1.0.0\n',
        'docs/plugins/orders/guide.md': '# the plugin’s own doc\n',
      },
    })
    expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)
    expect(existsSync(path.join(host, 'docs/plugins/orders/upgrades/1.0.0.md'))).toBe(true)
    const out = mkdtempSync(path.join(tmpdir(), 'rf-notes-export-'))
    sandboxes.push(out)
    expect(run(host, ['export', 'orders', out]).status).toBe(0)
    expect(existsSync(path.join(out, 'docs/plugins/orders/upgrades'))).toBe(false)
    expect(readFileSync(path.join(out, 'docs/plugins/orders/guide.md'), 'utf8')).toContain(
      'own doc'
    )
    const manifest = JSON.parse(readFileSync(path.join(out, PLUGIN_MANIFEST_FILE), 'utf8'))
    expect(manifest.paths).toEqual(declared)
  })
})

// ---------------------------------------------------------------- upgrade and dependencies

/**
 * A `pnpm` on PATH that records every call and does what `add` does to a `package.json` — saving
 * a resolved-NEWER `^99.0.0` rather than the range asked for, as pnpm 10 really does — so the
 * dependency half of `upgrade` runs for real without a registry. `install` and `exec` succeed.
 */
function fakePnpm(): { env: NodeJS.ProcessEnv; calls: () => string[] } {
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

const webDeps = (host: string) =>
  (JSON.parse(readFileSync(path.join(host, 'apps/web/package.json'), 'utf8')).dependencies ??
    {}) as Record<string, string>

describe('pnpm plugin upgrade, with dependencies, end to end', () => {
  const v1 = {
    'left-pad': '^1.0.0',
    'is-odd': '^2.0.0',
    'rf-shared': '^1.0.0',
    'rf-pinned': '^1.0.0',
  }

  /** orders@1.0.0 and billing@1.0.0 installed and committed; billing also declares rf-shared. */
  function installed(pnpm: ReturnType<typeof fakePnpm>) {
    const host = makeHost()
    const orders = makePlugin({ dependencies: { 'apps/web': v1 } })
    const billing = makePlugin({
      id: 'billing',
      dependencies: { 'apps/web': { 'rf-shared': '^1.0.0' } },
    })
    for (const p of [orders, billing]) {
      const r = run(host, ['add', p, '--local', '--apply', '--allow-dirty'], pnpm.env)
      expect(r.status, r.out).toBe(0)
    }
    // The declared ranges, not the fake's ^99.0.0 — and an operator then narrows one themselves.
    expect(webDeps(host)).toMatchObject(v1)
    const file = path.join(host, 'apps/web/package.json')
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('"rf-pinned": "^1.0.0"', '"rf-pinned": "1.0.5"')
    )
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'installed'])
    return { host, orders }
  }

  it('adds, re-ranges and removes what the release changed, keeps what is not its, and re-runs to nothing', () => {
    const pnpm = fakePnpm()
    const { host, orders } = installed(pnpm)
    // 1.1.0 raises left-pad, adds new-dep, and stops declaring the other three.
    writePluginVersion(orders, {
      version: '1.1.0',
      dependencies: { 'apps/web': { 'left-pad': '^2.0.0', 'new-dep': '^0.3.0' } },
    })
    const before = readFileSync(path.join(host, 'apps/web/package.json'), 'utf8')
    const callsBefore = pnpm.calls().length

    const plan = run(host, ['upgrade', 'orders', '--to', '1.1.0'], pnpm.env)
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toContain('~ apps/web  left-pad ^1.0.0 → ^2.0.0  — install')
    expect(plan.out).toContain('+ apps/web  new-dep ^0.3.0  — install')
    expect(plan.out).toContain('- apps/web  is-odd ^2.0.0  — remove')
    expect(plan.out).toMatch(
      /- apps\/web {2}rf-shared \^1\.0\.0 {2}— keep \(also declared by the 'billing' plugin\)/
    )
    expect(plan.out).toMatch(/- apps\/web {2}rf-pinned \^1\.0\.0 {2}— keep \(.*pins 1\.0\.5/)
    const json = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--json'], pnpm.env)
    expect(json.status, json.out).toBe(0)
    const doc = JSON.parse(json.out) as { dependencies: { name: string; action: string }[] }
    expect(Object.fromEntries(doc.dependencies.map(d => [d.name, d.action]))).toEqual({
      'is-odd': 'remove',
      'left-pad': 'install',
      'new-dep': 'install',
      'rf-pinned': 'keep',
      'rf-shared': 'keep',
    })
    // A plan is a plan.
    expect(readFileSync(path.join(host, 'apps/web/package.json'), 'utf8')).toBe(before)
    expect(pnpm.calls().length).toBe(callsBefore)

    const up = run(
      host,
      ['upgrade', 'orders', '--to', '1.1.0', '--apply', '--allow-dirty'],
      pnpm.env
    )
    expect(up.status, up.out).toBe(0)
    const deps = webDeps(host)
    expect(deps).toMatchObject({
      'left-pad': '^2.0.0',
      'new-dep': '^0.3.0',
      'rf-shared': '^1.0.0',
      'rf-pinned': '1.0.5',
    })
    expect(deps).not.toHaveProperty('is-odd')
    expect(pnpm.calls().slice(callsBefore)).toEqual([
      '--dir apps/web add left-pad@^2.0.0 new-dep@^0.3.0',
      'install --no-frozen-lockfile',
    ])
    expect(up.out).toContain("kept apps/web rf-shared — also declared by the 'billing' plugin")

    // The same version again writes nothing and runs nothing.
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'upgraded'])
    const after = readFileSync(path.join(host, 'apps/web/package.json'), 'utf8')
    const callsAfter = pnpm.calls().length
    const again = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'], pnpm.env)
    expect(again.status, again.out).toBe(0)
    expect(readFileSync(path.join(host, 'apps/web/package.json'), 'utf8')).toBe(after)
    expect(pnpm.calls().length).toBe(callsAfter)
    expect(git(host, ['status', '--porcelain'])).toBe('')
  })

  it('records what add brought in, and never removes a package the host declared first', () => {
    const pnpm = fakePnpm()
    const host = makeHost()
    // A package the host (the kit) already declares, at exactly the range the plugin declares too.
    const [kitDep, kitRange] = Object.entries(webDeps(host))[0] as [string, string]
    const orders = makePlugin({
      dependencies: { 'apps/web': { [kitDep]: kitRange, 'left-pad': '^1.0.0' } },
    })
    const added = run(host, ['add', orders, '--local', '--apply', '--allow-dirty'], pnpm.env)
    expect(added.status, added.out).toBe(0)
    const surface = () =>
      (
        sidecar(host).surfaces as unknown as {
          id: string
          addedDependencies?: Record<string, string[]>
        }[]
      ).find(x => x.id === 'orders')
    // Only what the host did not declare at all.
    expect(surface()?.addedDependencies).toEqual({ 'apps/web': ['left-pad'] })
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'installed'])

    writePluginVersion(orders, { version: '1.1.0', dependencies: { 'apps/web': {} } })
    const up = run(
      host,
      ['upgrade', 'orders', '--to', '1.1.0', '--apply', '--allow-dirty'],
      pnpm.env
    )
    expect(up.status, up.out).toBe(0)
    expect(up.out).toContain(
      `- apps/web  ${kitDep} ${kitRange}  — keep (apps/web/package.json declared it before a plugin did`
    )
    expect(up.out).toContain('- apps/web  left-pad ^1.0.0  — remove')
    expect(webDeps(host)[kitDep]).toBe(kitRange)
    expect(webDeps(host)).not.toHaveProperty('left-pad')
    expect(surface()?.addedDependencies).toEqual({})
  })

  it('refuses, before writing anything, a range another installed plugin cannot use', () => {
    const pnpm = fakePnpm()
    const { host, orders } = installed(pnpm)
    writePluginVersion(orders, {
      version: '1.1.0',
      dependencies: { 'apps/web': { ...v1, 'rf-shared': '^2.0.0' } },
      files: { 'skills/orders/SKILL.md': skillMd('orders', 'v2') },
    })
    const callsBefore = pnpm.calls().length
    const up = run(
      host,
      ['upgrade', 'orders', '--to', '1.1.0', '--apply', '--allow-dirty'],
      pnpm.env
    )
    expect(up.status).toBe(6)
    expect(up.out).toContain(
      "apps/web: rf-shared — this plugin wants ^2.0.0, the 'billing' plugin has ^1.0.0"
    )
    expect(git(host, ['status', '--porcelain'])).toBe('')
    expect(pnpm.calls().length).toBe(callsBefore)
  })
})

describe('pnpm plugin check, a recorded shape exception', () => {
  it('shows the reason as a note in place of the warning, and warns on one that excuses nothing', () => {
    const host = makeHost()
    const words = 'apps/web/src/plugins/orders/services/visibility.ts'
    const clean = 'apps/web/src/plugins/orders/services/clean.ts'
    const plugin = makePlugin({
      manifest: {
        shapeExceptions: [
          { rule: 'role-name', file: words, reason: 'stored row kinds, not roles' },
          { rule: 'role-name', file: clean, reason: 'kept after the code changed' },
        ],
      },
      files: {
        'skills/orders/SKILL.md': skillMd('orders'),
        [words]: "export const isTeam = (row: { role: string }) => row.role === 'member'\n",
        [clean]: 'export const one = 1\n',
      },
    })
    expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)
    const checked = run(host, ['check'])
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toContain(
      `note: orders: shape:role-name in ${words} recorded as not a role use — stored row kinds, not roles`
    )
    expect(checked.out).not.toMatch(/warn: .*role-name.*visibility/)
    expect(checked.out).toMatch(/warn: .*records a role-name exception for .*clean\.ts/)
  })
})

describe('pnpm plugin upgrade, files the new release no longer ships', () => {
  const P = 'apps/web/src/plugins/orders'
  const v1 = {
    'skills/orders/SKILL.md': skillMd('orders'),
    [`${P}/index.ts`]: 'export const orders = 1\n',
    [`${P}/api/routes.ts`]: 'export const routes = 1\n',
    [`${P}/legacy/old.ts`]: 'export const old = 1\n',
    [`${P}/legacy/tuned.ts`]: 'export const tuned = 1\n',
  }
  const v2 = {
    'skills/orders/SKILL.md': skillMd('orders'),
    [`${P}/index.ts`]: 'export const orders = 2\n',
    // Moved: `api/routes.ts` → `scaffold/routes.ts`, its bytes unchanged.
    [`${P}/scaffold/routes.ts`]: 'export const routes = 1\n',
  }
  const manifest = { paths: [`${P}/**`] }

  /** v1 installed and committed, the app's edit to `legacy/tuned.ts` committed, v2 tagged. */
  function installedThenReleased() {
    const host = makeHost()
    const plugin = makePlugin({ manifest, files: v1 })
    expect(run(host, ['add', plugin, '--local', '--apply', '--allow-dirty']).status).toBe(0)
    write(host, `${P}/legacy/tuned.ts`, 'export const tuned = 42 // the app’s own tuning\n')
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'installed, then tuned'])
    for (const rel of [`${P}/api`, `${P}/legacy`]) {
      rmSync(path.join(plugin, rel), { recursive: true })
    }
    writePluginVersion(plugin, { version: '1.1.0', manifest, files: v2 })
    return { host, plugin }
  }

  it('lists what it removes and what it leaves in the plan, and writes nothing', () => {
    const { host } = installedThenReleased()
    const plan = run(host, ['upgrade', 'orders', '--to', '1.1.0'])
    expect(plan.status, plan.out).toBe(0)
    expect(plan.out).toMatch(/^ +2 {2}removed$/m)
    expect(plan.out).toMatch(/^ +1 {2}no longer shipped, but edited here \(left\)$/m)
    expect(plan.out).toMatch(
      /Removed \(this release no longer ships them.*\n {2}apps\/web\/src\/plugins\/orders\/api\/routes\.ts\n {2}apps\/web\/src\/plugins\/orders\/legacy\/old\.ts\n/
    )
    expect(plan.out).toMatch(
      /Left in place .*\n.*\n {2}apps\/web\/src\/plugins\/orders\/legacy\/tuned\.ts/
    )
    expect(existsSync(path.join(host, `${P}/api/routes.ts`))).toBe(true)
    const json = JSON.parse(run(host, ['upgrade', 'orders', '--to', '1.1.0', '--json']).out)
    expect(json.removed).toEqual([`${P}/api/routes.ts`, `${P}/legacy/old.ts`])
    expect(json.removedButEdited).toEqual([`${P}/legacy/tuned.ts`])
  })

  it('removes the unchanged ones on --apply, keeps the edited one, and matches a fresh install', () => {
    const { host, plugin } = installedThenReleased()
    const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'])
    expect(up.status, up.out).toBe(0)
    expect(up.out).toContain('2 removed')
    expect(up.out).toContain(`left in place, because you changed them:\n    ${P}/legacy/tuned.ts`)
    expect(existsSync(path.join(host, `${P}/api`))).toBe(false)
    expect(readFileSync(path.join(host, `${P}/legacy/tuned.ts`), 'utf8')).toContain('42')

    const fresh = makeHost()
    expect(run(fresh, ['add', `${plugin}@1.1.0`, '--apply', '--allow-dirty']).status).toBe(0)
    const ours = (root: string) =>
      tree(root).filter(f => f.startsWith(`${P}/`) && f !== `${P}/plugin.json`)
    expect(ours(host).filter(f => f !== `${P}/legacy/tuned.ts`)).toEqual(ours(fresh))
    for (const f of ours(fresh)) {
      expect(readFileSync(path.join(host, f), 'utf8')).toBe(
        readFileSync(path.join(fresh, f), 'utf8')
      )
    }
  })
})

describe('pnpm plugin upgrade, a release whose bytes are not what add left on disk', () => {
  // `add` formats what it copies and writes the anchor from `rocketflare-plugin.json`. A release
  // whose files are not Biome-formatted, or whose tree copy of the anchor carries stale `uses`,
  // differs from the installed bytes although the app changed nothing: patched, that was a reject.
  const P = 'apps/web/src/plugins/orders'
  const ANCHOR = `${P}/plugin.json`
  // Not formatted: double quotes, no spaces, semicolons. Biome rewrites every line.
  const unformatted = (n: number) =>
    `export const routes = {"list":${n}};\nexport const label = "orders";\n`
  // Formatted already, and long enough that two edits far apart are separate hunks.
  const formatted = (first: string, last: string) =>
    [`export const first = '${first}'`, ...range(8), `export const last = '${last}'`, ''].join('\n')
  function range(n: number) {
    return Array.from({ length: n }, (_, i) => `export const line${i} = ${i}`)
  }
  // The anchor copy in the plugin's TREE: stale `uses`, and expanded the way an export wrote it.
  const staleAnchor = (version: string) =>
    `${JSON.stringify({ id: 'orders', label: 'orders', version, repo: 'x', subdir: '', minKit: '0.1.0', uses: { '@/plugins/api': ['requestCtx'] }, skills: [], paths: [`${P}/**`] }, null, 2)}\n`
  const release = (n: number, last: string, version: string) => ({
    version,
    skills: [],
    manifest: { paths: [`${P}/**`] },
    files: {
      [`${P}/routes.ts`]: unformatted(n),
      [`${P}/kept.ts`]: formatted('one', last),
      [ANCHOR]: staleAnchor(version),
      // The unversioned notes, which `add` copies too and which change with each release.
      'docs/upgrades/README.md': `# Releases of orders, as of ${version}\n`,
      'docs/upgrades/unreleased.md': `---\nprevious: ${version}\n---\n`,
    },
  })

  /** A host running THIS checkout's Biome with its `biome.json`, as a copy does. */
  function formattingHost() {
    const host = makeHost()
    write(
      host,
      'node_modules/.bin/biome',
      `#!/bin/sh\nexec "${path.join(REPO_ROOT, 'node_modules/.bin/biome')}" "$@"\n`
    )
    chmodSync(path.join(host, 'node_modules/.bin/biome'), 0o755)
    write(host, 'biome.json', readFileSync(path.join(REPO_ROOT, 'biome.json'), 'utf8'))
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'biome'])
    return host
  }
  function installedThenReleased(edit?: (host: string) => void) {
    const host = formattingHost()
    const plugin = makePlugin(release(1, 'one', '1.0.0'))
    const added = run(host, ['add', `${plugin}@1.0.0`, '--apply', '--allow-dirty'])
    expect(added.status, added.out).toBe(0)
    // What add left is NOT the release's bytes: the premise of the case.
    expect(readFileSync(path.join(host, `${P}/routes.ts`), 'utf8')).not.toBe(unformatted(1))
    expect(readFileSync(path.join(host, ANCHOR), 'utf8')).not.toContain('requestCtx')
    edit?.(host)
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'installed'])
    writePluginVersion(plugin, release(2, 'two', '1.1.0'))
    return { host, plugin }
  }
  const ours = (root: string) =>
    tree(root).filter(f => f.startsWith(`${P}/`) || f.startsWith('docs/plugins/orders/'))
  const rejects = (root: string) => tree(root).filter(f => f.endsWith('.rej'))

  it('upgrades an unedited copy with no reject, to what a fresh install of the target leaves', () => {
    const { host, plugin } = installedThenReleased()
    const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'])
    expect(up.status, up.out).toBe(0)
    expect(up.out).toContain('2 replaced')
    expect(rejects(host)).toEqual([])

    const fresh = formattingHost()
    expect(run(fresh, ['add', `${plugin}@1.1.0`, '--apply', '--allow-dirty']).status).toBe(0)
    expect(ours(host)).toEqual(ours(fresh))
    for (const f of ours(fresh)) {
      expect(readFileSync(path.join(host, f), 'utf8'), f).toBe(
        readFileSync(path.join(fresh, f), 'utf8')
      )
    }
  })

  it('still patches a file the app edited: a conflicting edit rejects, a separate one merges', () => {
    const { host } = installedThenReleased(h => {
      // routes.ts: the very line the release changes. kept.ts: its first line, far from the last.
      write(
        h,
        `${P}/routes.ts`,
        "export const routes = { list: 99 }\nexport const label = 'orders'\n"
      )
      write(h, `${P}/kept.ts`, formatted('mine', 'one'))
    })
    const up = run(host, ['upgrade', 'orders', '--to', '1.1.0', '--apply'])
    expect(up.status, up.out).toBe(4)
    expect(up.out).toContain('0 replaced')
    expect(rejects(host)).toEqual([`${P}/routes.ts.rej`])
    expect(readFileSync(path.join(host, `${P}/kept.ts`), 'utf8')).toBe(formatted('mine', 'two'))
    // The anchor is the target's manifest whatever was rejected: never patched, never a reject.
    expect(JSON.parse(readFileSync(path.join(host, ANCHOR), 'utf8')).version).toBe('1.1.0')
  })
})

describe('pnpm plugin upgrade, which commit a ref names', () => {
  const version = (root: string, v: string, opts: Partial<PluginFixture> = {}) =>
    writePluginVersion(root, {
      version: v,
      files: { 'skills/orders/SKILL.md': skillMd('orders', `v${v}`) },
      ...opts,
    })
  const installedAt100 = () => {
    const host = makeHost()
    const plugin = makePlugin()
    expect(run(host, ['add', `${plugin}@1.0.0`, '--apply', '--allow-dirty']).status).toBe(0)
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'installed'])
    return { host, plugin }
  }
  const skill = (host: string) =>
    readFileSync(path.join(host, '.claude/skills/orders/SKILL.md'), 'utf8')
  const head = (repo: string) => git(repo, ['rev-parse', 'HEAD']).trim()
  const recorded = (host: string) =>
    JSON.parse(readFileSync(path.join(host, '.rocketflare.json'), 'utf8')).surfaces.find(
      (s: { id: string }) => s.id === 'orders'
    )

  it('reads a branch where it is NOW, not where it was when the mirror was made', () => {
    const { host, plugin } = installedAt100()
    version(plugin, '1.1.0', { tag: 'v-ignored-1' })
    git(plugin, ['branch', '-f', 'next'])
    const first = run(host, ['upgrade', 'orders', '--to', 'next', '--apply'])
    expect(first.status, first.out).toBe(0)
    expect(skill(host)).toContain('v1.1.0')
    // A branch names no version: the one recorded is the target manifest's, beside its commit.
    expect(recorded(host).source).toMatchObject({ version: '1.1.0', commit: head(plugin) })
    expect(first.out).toContain(`stamped at 1.1.0, ${head(plugin).slice(0, 12)}`)
    git(host, ['add', '-A'])
    git(host, ['commit', '-qm', 'next, once'])

    // The branch moves on; the mirror already exists.
    version(plugin, '1.2.0', { tag: 'v-ignored-2' })
    git(plugin, ['branch', '-f', 'next'])
    const second = run(host, ['upgrade', 'orders', '--to', 'next', '--apply'])
    expect(second.status, second.out).toBe(0)
    expect(second.out).not.toContain('nothing to do')
    expect(skill(host)).toContain('v1.2.0')
    expect(recorded(host).source).toMatchObject({ version: '1.2.0', commit: head(plugin) })
  })

  it('refuses a ref that names a tag and a branch at different commits', () => {
    const { host, plugin } = installedAt100()
    version(plugin, '1.1.0', { tag: 'next' })
    git(plugin, ['branch', 'next', '1.0.0'])
    const up = run(host, ['upgrade', 'orders', '--to', 'next'])
    expect(up.status).toBe(1)
    expect(up.out).toMatch(
      /'next' names both a tag and a branch .* pass refs\/tags\/next or refs\/heads\/next/
    )
    expect(run(host, ['upgrade', 'orders', '--to', 'refs/tags/next']).status).toBe(0)
  })

  it('rehearses from another repository only when told to, and keeps the recorded repo', () => {
    const { host, plugin } = installedAt100()
    // An unpushed branch, in a clone the recorded repo never sees.
    const fork = mkdtempSync(path.join(tmpdir(), 'rf-skills-fork-'))
    sandboxes.push(fork)
    git(tmpdir(), ['clone', '-q', plugin, fork])
    git(fork, ['checkout', '-qb', 'prep/orders'])
    version(fork, '1.1.0', { tag: 'fork-only' })

    const plain = run(host, ['upgrade', 'orders', '--to', 'prep/orders'])
    expect(plain.status).toBe(1)
    expect(plain.out).toContain(`'prep/orders' is not in ${plugin}`)

    const up = run(host, [
      'upgrade',
      'orders',
      '--rehearse',
      fork,
      '--to',
      'prep/orders',
      '--apply',
    ])
    expect(up.status, up.out).toBe(0)
    expect(up.out).toContain(`  source    ${fork} (rehearsal)`)
    expect(skill(host)).toContain('v1.1.0')
    const entry = recorded(host)
    expect(entry.source.repo).toBe(plugin)
    expect(entry.history.at(-1)).toMatchObject({ rehearsal: fork })
    // The published mirror still points at the recorded repo.
    const mirrorDir = path.join(host, '.upgrade/plugins', `${path.basename(plugin)}.git`)
    expect(git(mirrorDir, ['remote', 'get-url', 'origin']).trim()).toBe(plugin)
    // Only upgrade takes it.
    expect(run(host, ['add', plugin, '--rehearse', fork]).status).toBe(2)
  })
})

describe('pnpm plugin check --source, stale scaffold hashes', () => {
  const P = 'apps/web/src/plugins/orders'
  const files: Record<string, string> = {
    'skills/orders/SKILL.md': skillMd('orders'),
    [`${P}/index.ts`]: 'export const orders = 1\n',
    [`${P}/api/routes.ts`]: 'export const routes = 1\n',
    [`${P}/tests/api/routes/notes.test.ts`]: "it('x', () => 1)\n",
  }
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  const manifest = {
    paths: [`${P}/**`],
    scaffold: {
      files: [`${P}/api/**`],
      tests: [`${P}/tests/api/routes/**`],
      hashes: Object.fromEntries(
        [`${P}/api/routes.ts`, `${P}/tests/api/routes/notes.test.ts`].map(f => [
          f,
          sha(files[f] as string),
        ])
      ),
    },
  }
  const keys = (out: string) =>
    (JSON.parse(out).warnings as { id: string; message: string }[]).filter(w =>
      w.id.endsWith(':scaffold-hashes')
    )

  it('says nothing while the files are as released, and nothing in a plain check', () => {
    const host = makeHost()
    expect(run(host, ['add', makePlugin({ manifest, files }), '--local', '--apply']).status).toBe(0)
    expect(keys(run(host, ['check', '--source', '--json']).out)).toEqual([])

    // The app (or the author) edits a scaffold test and removes a scaffold file.
    write(host, `${P}/tests/api/routes/notes.test.ts`, "it('y', () => 2)\n")
    rmSync(path.join(host, `${P}/api/routes.ts`))
    write(host, `${P}/api/more.ts`, 'export const more = 1\n')
    // A plain check: an app's edit is what the hashes exist to find, never a warning.
    expect(keys(run(host, ['check', '--json']).out)).toEqual([])
    const source = keys(run(host, ['check', '--source', '--json']).out)
    expect(source).toHaveLength(1)
    expect(source[0]?.message).toContain(
      `3 scaffold file(s): ${P}/api/more.ts (new), ${P}/api/routes.ts (gone), ${P}/tests/api/routes/notes.test.ts`
    )
    expect(source[0]?.message).toContain('pnpm plugin export orders')

    // Re-exporting in place refreshes them.
    expect(run(host, ['export', 'orders', '--in-place']).status).toBe(0)
    expect(keys(run(host, ['check', '--source', '--json']).out)).toEqual([])
    expect(run(host, ['list', '--source']).status).toBe(2)
  })
})
