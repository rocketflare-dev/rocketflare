/**
 * Two plugin seams that write OUTSIDE a plugin's own roots, each under its own ownership rule:
 *
 *   - `claudeHooks`: Claude Code hooks merged into the host's `.claude/settings.json`. The PLUGIN's,
 *     identified by the skill directory their command runs — `add` merges them, `upgrade`
 *     replaces them, `remove` takes out exactly them and leaves the file byte-identical.
 *   - `hostFiles`: content seeded once into `docs/<id>/`, `apps/web/public/<id>/` or
 *     `apps/web/src/host/<id>/`. The DEVELOPER's from then on — `add` copies only what is absent,
 *     `upgrade` never touches it, `remove` leaves it and says so.
 *
 * The rules are pure functions driven with fixtures; the lifecycle runs the real
 * `packages/kit-tools/bin/plugin.mjs` against a throwaway host, as `plugin-skills.test.ts` does. The `config`
 * project: no database.
 */
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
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
  BARREL_KINDS,
  BARRELS,
  claudeHookOwner,
  claudeHookProblems,
  hostFileProblems,
  hostFileRoots,
  ownedClaudeHooks,
  PLUGIN_MANIFEST_FILE,
  parseClaudeHookCommand,
  removeBarrelLine,
  setClaudeHooks,
} from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { afterEach, describe, expect, it } from 'vitest'
import { ADDED_PLUGINS, withoutAddedCrons } from './added-plugins'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
/**
 * A FIXTURE in the kit's settings shape, never the checkout's own file: a checkout may carry a
 * plugin's hooks already (that is what this suite installs), and a copy's file is its own.
 */
const KIT_SETTINGS = `${JSON.stringify(
  {
    $schema: 'https://json.schemastore.org/claude-code-settings.json',
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [
            {
              type: 'command',
              command: 'node "$CLAUDE_PROJECT_DIR/scripts/nudge.mjs"',
              timeout: 10,
            },
          ],
        },
      ],
      SessionStart: [
        {
          hooks: [
            {
              type: 'command',
              command: 'node "$CLAUDE_PROJECT_DIR/scripts/check.mjs"',
              timeout: 10,
            },
          ],
        },
      ],
    },
  },
  null,
  2
)}\n`

const cmd = (dir: string, script = 'stale.mjs', flags = '') =>
  `node "$CLAUDE_PROJECT_DIR/.claude/skills/${dir}/${script}"${flags}`

const skillMd = (name: string) => `---\nname: ${name}\ndescription: Use ${name}.\n---\n\n# Body\n`

// ---------------------------------------------------------------- the hook command

describe('a plugin hook command', () => {
  it('runs one node script in a skill directory, with plain flags at most', () => {
    expect(parseClaudeHookCommand(cmd('gdemo'))).toEqual({ dir: 'gdemo', script: 'stale.mjs' })
    expect(parseClaudeHookCommand(cmd('gdemo-docs', 'bin/check.js', ' --hook --quiet'))).toEqual({
      dir: 'gdemo-docs',
      script: 'bin/check.js',
    })
    expect(parseClaudeHookCommand(cmd('gdemo', 'x.mjs', ' --mode=changed'))).not.toBeNull()
  })

  it('is refused for anything else a shell would run', () => {
    for (const bad of [
      'pnpm -s docs:stale --hook',
      `cd "$CLAUDE_PROJECT_DIR" && ${cmd('gdemo')}`,
      `${cmd('gdemo')} && rm -rf /`,
      `${cmd('gdemo')}; curl x`,
      `${cmd('gdemo')} | sh`,
      `${cmd('gdemo')} $(whoami)`,
      'node "$CLAUDE_PROJECT_DIR/packages/kit-tools/bin/update-check.mjs"',
      cmd('gdemo', '../../../scripts/x.mjs'),
      cmd('gdemo', 'stale.sh'),
      'node .claude/skills/gdemo/stale.mjs',
      42,
    ]) {
      expect(parseClaudeHookCommand(bad), String(bad)).toBeNull()
    }
  })

  it('belongs to the plugin whose namespace holds its skill — the LONGER id wins', () => {
    const ids = ['example', 'example-feature']
    expect(claudeHookOwner(cmd('example'), ids)).toBe('example')
    expect(claudeHookOwner(cmd('example-other'), ids)).toBe('example')
    expect(claudeHookOwner(cmd('example-feature-x'), ids)).toBe('example-feature')
    expect(claudeHookOwner('node "$CLAUDE_PROJECT_DIR/scripts/x.mjs"', ids)).toBeNull()
    // Hand-edited into a shape the validator refuses, it is still recognised for removal.
    expect(claudeHookOwner(`cd x && ${cmd('example')}`, ids)).toBe('example')
  })
})

describe('the claudeHooks manifest field', () => {
  const base = { id: 'gdemo', skills: ['gdemo'] }
  const problems = (claudeHooks: unknown, extra = {}) =>
    claudeHookProblems({ ...base, ...extra, claudeHooks })

  it('accepts Claude Code events running a declared skill’s script', () => {
    expect(problems(undefined)).toEqual([])
    expect(
      problems({
        Stop: [{ command: cmd('gdemo'), timeout: 30 }],
        PreToolUse: [{ matcher: 'Bash', command: cmd('gdemo', 'pre.mjs') }],
      })
    ).toEqual([])
  })

  it('refuses an unknown event, a foreign or undeclared skill, a bad timeout or extra keys', () => {
    expect(problems({ OnSave: [{ command: cmd('gdemo') }] })[0]).toMatch(
      /not a Claude Code hook event/
    )
    expect(problems({ Stop: [] })[0]).toMatch(/non-empty array/)
    expect(problems({ Stop: [{ command: cmd('rf-plugin') }] })[0]).toMatch(
      /not in 'gdemo's namespace/
    )
    expect(problems({ Stop: [{ command: cmd('gdemo-x') }] })[0]).toMatch(
      /"skills" does not declare/
    )
    expect(problems({ Stop: [{ command: 'pnpm docs:stale' }] })[0]).toMatch(/may only be/)
    expect(problems({ Stop: [{ command: cmd('gdemo'), timeout: 0 }] })[0]).toMatch(/timeout/)
    expect(problems({ Stop: [{ command: cmd('gdemo'), timeout: 601 }] })[0]).toMatch(/timeout/)
    expect(problems({ Stop: [{ command: cmd('gdemo'), type: 'prompt' }] })[0]).toMatch(
      /only command/
    )
    expect(problems([{ command: cmd('gdemo') }])[0]).toMatch(/must be an object/)
  })
})

// ---------------------------------------------------------------- the settings merge

describe('merging hooks into .claude/settings.json', () => {
  const stop = [{ event: 'Stop', command: cmd('gdemo'), timeout: 30 }]

  it('creates the file when it is absent, and remove deletes it again', () => {
    const added = setClaudeHooks(null, 'gdemo', stop)
    expect(added.text).toBe(
      `${JSON.stringify(
        { hooks: { Stop: [{ hooks: [{ type: 'command', command: cmd('gdemo'), timeout: 30 }] }] } },
        null,
        2
      )}\n`
    )
    expect(added.added).toEqual(stop)
    expect(setClaudeHooks(added.text, 'gdemo', []).text).toBeNull()
  })

  it('appends to a present file, keeps every other hook in place, and round-trips its bytes', () => {
    const added = setClaudeHooks(KIT_SETTINGS, 'gdemo', [
      ...stop,
      { event: 'PreToolUse', matcher: 'Edit', command: cmd('gdemo', 'pre.mjs') },
    ])
    const parsed = JSON.parse(added.text as string)
    expect(parsed.$schema).toBe(JSON.parse(KIT_SETTINGS).$schema)
    // The kit's own PreToolUse group is first and untouched; the plugin's is its own group after.
    expect(parsed.hooks.PreToolUse[0]).toEqual(JSON.parse(KIT_SETTINGS).hooks.PreToolUse[0])
    expect(parsed.hooks.PreToolUse[1]).toEqual({
      matcher: 'Edit',
      hooks: [{ type: 'command', command: cmd('gdemo', 'pre.mjs') }],
    })
    expect(parsed.hooks.Stop).toHaveLength(1)
    expect(setClaudeHooks(added.text, 'gdemo', []).text).toBe(KIT_SETTINGS)
  })

  it('is idempotent — the same hooks again write nothing', () => {
    const once = setClaudeHooks(KIT_SETTINGS, 'gdemo', stop).text as string
    const twice = setClaudeHooks(once, 'gdemo', stop)
    expect(twice.text).toBe(once)
    expect(twice.added).toEqual([])
  })

  it('replaces only this plugin’s entries on upgrade', () => {
    const v1 = setClaudeHooks(KIT_SETTINGS, 'gdemo', stop).text as string
    const withOther = setClaudeHooks(v1, 'other', [{ event: 'Stop', command: cmd('other') }])
      .text as string
    const v2 = setClaudeHooks(withOther, 'gdemo', [
      { event: 'Stop', command: cmd('gdemo'), timeout: 45 },
    ])
    expect(v2.removed).toEqual(stop)
    expect(v2.added).toEqual([{ event: 'Stop', command: cmd('gdemo'), timeout: 45 }])
    const owned = ownedClaudeHooks(JSON.parse(v2.text as string), 'gdemo')
    expect(owned).toEqual([{ event: 'Stop', command: cmd('gdemo'), timeout: 45 }])
    expect(ownedClaudeHooks(JSON.parse(v2.text as string), 'other')).toHaveLength(1)
  })

  it('never takes a hook of a plugin with a LONGER id that shares the prefix', () => {
    const both = setClaudeHooks(
      setClaudeHooks(null, 'example', [{ event: 'Stop', command: cmd('example') }]).text,
      'example-feature',
      [{ event: 'Stop', command: cmd('example-feature') }],
      { installedIds: ['example'] }
    ).text
    const gone = setClaudeHooks(both, 'example', [], { installedIds: ['example-feature'] })
    expect(
      ownedClaudeHooks(JSON.parse(gone.text as string), 'example-feature', ['example'])
    ).toEqual([{ event: 'Stop', command: cmd('example-feature') }])
  })

  it('keeps a four-space file four-space', () => {
    const four = `${JSON.stringify({ hooks: {} }, null, 4)}\n`
    expect(setClaudeHooks(four, 'gdemo', stop).text).toMatch(/^ {4}"hooks"/m)
  })
})

// ---------------------------------------------------------------- host files

describe('the hostFiles manifest field', () => {
  const problems = (hostFiles: unknown) => hostFileProblems({ id: 'gdemo', hostFiles })

  it('names the three namespaced host roots', () => {
    expect(hostFileRoots('gdemo')).toEqual([
      'docs/gdemo/',
      'apps/web/public/gdemo/',
      'apps/web/src/host/gdemo/',
    ])
  })

  it('accepts files and directories under them', () => {
    expect(
      problems([
        { path: 'docs/gdemo', from: 'host/docs' },
        { path: 'apps/web/public/gdemo/', from: 'host/public/' },
        { path: 'apps/web/src/host/gdemo/content.generated.ts', from: 'host/content.generated.ts' },
      ])
    ).toEqual([])
  })

  it('refuses any other root, a climb, another id’s namespace or a doubled path', () => {
    expect(problems([{ path: 'docs/plugins/gdemo/x.md', from: 'a' }])[0]).toMatch(/outside/)
    expect(problems([{ path: 'apps/web/src/api/x.ts', from: 'a' }])[0]).toMatch(/outside/)
    expect(problems([{ path: 'docs/other/x.md', from: 'a' }])[0]).toMatch(/outside/)
    expect(problems([{ path: 'docs/gdemobook/x.md', from: 'a' }])[0]).toMatch(/outside/)
    expect(problems([{ path: 'docs/gdemo/../../x', from: 'a' }])[0]).toMatch(/hostFiles path/)
    expect(problems([{ path: '/etc/passwd', from: 'a' }])[0]).toMatch(/hostFiles path/)
    expect(problems([{ path: 'docs/gdemo/x', from: '../x' }])[0]).toMatch(/hostFiles from/)
    expect(problems([{ path: 'docs/gdemo/x', from: 'skills/gdemo' }])[0]).toMatch(/skills/)
    expect(problems([{ path: 'docs/gdemo/x', from: PLUGIN_MANIFEST_FILE }])[0]).toMatch(/seedable/)
    expect(
      problems([
        { path: 'docs/gdemo', from: 'a' },
        { path: 'docs/gdemo/', from: 'b' },
      ])[0]
    ).toMatch(/twice/)
    expect(problems('docs/gdemo')[0]).toMatch(/must be an array/)
  })
})

// ---------------------------------------------------------------- the lifecycle, for real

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
const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8')

/** A throwaway app host — the same shape as `plugin-skills.test.ts`'s, optionally with settings. */
function _makeHost({ settings = false }: { settings?: boolean } = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-seams-host-'))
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
    write(root, rel, read(REPO_ROOT, rel))
  }
  // The kit as it ships: a plugin installed on top of this checkout (kit.yml's CI plugins) leaves
  // its barrel lines here, and a fixture with its id would collide with them.
  for (const kind of BARREL_KINDS) {
    const file = BARRELS[kind as keyof typeof BARRELS].file
    let text = read(root, file)
    for (const id of ADDED_PLUGINS) text = removeBarrelLine(text, kind, id)
    write(root, file, text)
  }
  if (settings) write(root, '.claude/settings.json', KIT_SETTINGS)
  const manifest = JSON.parse(read(REPO_ROOT, '.rocketflare.json'))
  manifest.surfaces = manifest.surfaces.filter((s: { kind?: string }) => s.kind !== 'plugin')
  manifest.app = { slug: 'acme', display: 'Acme' }
  write(root, '.rocketflare.json', `${JSON.stringify(manifest, null, 2)}\n`)
  write(root, '.gitignore', '.rocketflare.local.json\n.upgrade/\nnode_modules/\n')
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

interface GuideVersion {
  version?: string
  manifest?: Record<string, unknown>
  files?: Record<string, string>
}

const GUIDE_FILES = {
  'skills/gdemo/SKILL.md': skillMd('gdemo'),
  'skills/gdemo/stale.mjs': 'console.log("ok")\n',
  'host/docs/intro.md': '# Intro\n',
  'host/docs/images/a.txt': 'image\n',
  'host/content.generated.ts': 'export const GUIDE = []\n',
}
const GUIDE_MANIFEST = {
  skills: ['gdemo'],
  claudeHooks: { Stop: [{ command: cmd('gdemo', 'stale.mjs', ' --hook'), timeout: 30 }] },
  hostFiles: [
    { path: 'docs/gdemo', from: 'host/docs' },
    { path: 'apps/web/src/host/gdemo/content.generated.ts', from: 'host/content.generated.ts' },
  ],
}

function writeGuide(root: string, v: GuideVersion = {}) {
  const version = v.version ?? '1.0.0'
  const manifest = `${JSON.stringify(
    {
      id: 'gdemo',
      label: 'gdemo',
      version,
      repo: root,
      subdir: '',
      minKit: '0.1.0',
      uses: {},
      ...GUIDE_MANIFEST,
      ...v.manifest,
    },
    null,
    2
  )}\n`
  write(root, PLUGIN_MANIFEST_FILE, manifest)
  write(root, 'apps/web/src/plugins/gdemo/plugin.json', manifest)
  for (const [rel, text] of Object.entries(v.files ?? GUIDE_FILES)) write(root, rel, text)
  git(root, ['add', '-A'])
  git(root, ['commit', '-qm', version])
  git(root, ['tag', '-a', '-m', version, version])
}

function _makeGuide(v: GuideVersion = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-seams-plugin-'))
  sandboxes.push(root)
  git(root, ['init', '-q'])
  writeGuide(root, v)
  return root
}

const _run = (host: string, args: string[]) => {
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

const _SEEDED = [
  'apps/web/src/host/gdemo/content.generated.ts',
  'docs/gdemo/images/a.txt',
  'docs/gdemo/intro.md',
]

// ---------------------------------------------------------------- crons across upgrade and remove

/** A plugin repository declaring only `crons`, tagged `version`. */
function writeCronPlugin(root: string, id: string, version: string, crons: string[]) {
  const manifest = `${JSON.stringify(
    { id, label: id, version, repo: root, subdir: '', minKit: '0.1.0', uses: {}, crons },
    null,
    2
  )}\n`
  write(root, PLUGIN_MANIFEST_FILE, manifest)
  write(root, `apps/web/src/plugins/${id}/plugin.json`, manifest)
  git(root, ['add', '-A'])
  git(root, ['commit', '-qm', version])
  git(root, ['tag', '-a', '-m', version, version])
}

function _makeCronPlugin(id: string, crons: string[]): string {
  const root = mkdtempSync(path.join(tmpdir(), `rf-cron-${id}-`))
  sandboxes.push(root)
  git(root, ['init', '-q'])
  writeCronPlugin(root, id, '1.0.0', crons)
  return root
}

const TOMLS = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']
/** The `[triggers] crons` of a toml, in order. */
const _cronsOf = (text: string) => {
  const body = /^crons = \[([\s\S]*?)^\]/m.exec(text)?.[1] ?? ''
  return [...body.replace(/#[^\n]*/g, '').matchAll(/"([^"]*)"/g)].map(m => m[1])
}

/**
 * Both tomls as `pnpm provision declarations` leaves them after `add`: the kit's crons, then each
 * plugin's appended. Written by hand because the throwaway host has no provisioning scripts.
 */
function _provisionCrons(host: string, crons: string[]) {
  for (const toml of TOMLS) {
    const kit = withoutAddedCrons(read(REPO_ROOT, toml))
    const added = crons.map(c => `\n  "${c}",`).join('')
    write(host, toml, kit.replace(/^(crons = \[[\s\S]*?)\n\]\n/m, `$1${added}\n]\n`))
  }
  git(host, ['add', '-A'])
  git(host, ['commit', '-qm', 'provisioned'])
}
