/**
 * Git fixtures for the replant: a kit repository with a 0.51-like release (the old shape: no
 * sealed package) and a 1.0-like release (a sealed `kit-tools` carrying the REAL rename and its
 * modules, stub `examples` and `plugin-api-doc` commands, a real `release.json`), and a copy
 * renamed from the 0.51 release the way that line's rename left one (`oldCopy`, after the
 * upgrader tests' `renamedCopy`, which writes a lock the 0.x line never had). Everything is local: no network, no install. `fakePnpm()` is a `pnpm` on a PATH that
 * "installs" by writing `node_modules/.modules.yaml` and a new lockfile. `replantWorld()` is one
 * test file's kit and copy template; `replant()` runs the command as a person does, with a
 * hermetic git (`ENV`).
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { formatJson } from '../../../../../packages/kit-tools/src/repository/json-format.mjs'
import {
  applyReplacements,
  deriveNames,
  isBinary,
  isExcluded,
} from '../../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import {
  kitOnlyGlobs,
  matchesAny,
} from '../../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import {
  buildReleaseManifest,
  formatReleaseManifest,
  RELEASE_MANIFEST,
} from '../../../../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import {
  type Copy,
  cloneCopy,
  copyAt,
  gitIn,
  type Kit,
} from '../../../../../packages/kit-tools/tests/config/fixtures/upgrade-kit'

export { doctorRelease } from '../../../../../packages/kit-tools/tests/config/fixtures/upgrade-kit'
export type { Copy, Kit }

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..')

/** The real rename and every module it imports: the 1.0 release runs it, as 1.0 does. */
const RENAME_FILES = [
  'packages/kit-tools/bin/rename.mjs',
  'packages/kit-tools/src/gate/test-tiers.mjs',
  'packages/kit-tools/src/repository/source-roots.mjs',
  'packages/kit-tools/src/repository/json-format.mjs',
  'packages/kit-tools/src/repository/kit-repository.mjs',
  'packages/kit-tools/src/repository/internal/kit-lists.mjs',
  'packages/kit-tools/src/upgrade/release-manifest.mjs',
  'packages/kit-tools/src/upgrade/legacy-lock.mjs',
  'packages/kit-tools/src/upgrade/verify-lib.mjs',
  'packages/kit-tools/src/repository/yaml-lite.mjs',
  'packages/kit-tools/src/plugins/convert/places.mjs',
  'packages/kit-tools/src/repository/repo-paths.mjs',
  'packages/kit-tools/src/setup/internal/rename-lib.mjs',
  'packages/kit-tools/src/design/brand.mjs',
  'packages/kit-tools/src/design/internal/contrast.mjs',
  'packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs',
  'packages/kit-tools/src/upgrade/step-conditions.mjs',
  'packages/kit-tools/src/upgrade/tree-lock.mjs',
]

/**
 * `examples remove <ids> --apply`: deletes each surface's paths (a `dir/**` glob is the folder).
 * `examples add <ids> --apply`: copies each surface's `copyFrom` `web/` folder to its anchor's.
 */
const EXAMPLES_STUB = `import { cpSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
const command = process.argv[2]
const ids = process.argv.slice(3).filter(a => !a.startsWith('--'))
const m = JSON.parse(readFileSync('.rocketflare.json', 'utf8'))
for (const id of ids) {
  const s = m.surfaces.find(x => x.id === id)
  if (!s) { console.error('no example ' + id); process.exit(1) }
  if (command === 'add') cpSync(s.copyFrom + '/web', path.dirname(s.anchor), { recursive: true })
  else for (const p of s.paths) rmSync(p.replace(/\\/\\*\\*$/, ''), { recursive: true, force: true })
}
console.log((command === 'add' ? 'added ' : 'removed ') + ids.join(', '))
`
/** The plugin surface, generated from the tree: here, the package names it finds. */
const PLUGIN_API_DOC_STUB = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
mkdirSync('docs', { recursive: true })
writeFileSync('docs/plugin-api.md', '# The plugin surface of ' + pkg.name + '\\n')
`

const OLD_FILES: Record<string, string> = {
  '.gitignore': 'node_modules/\n.upgrade/\n',
  'package.json': `${JSON.stringify({ name: 'rocketflare', version: '0.51.0', private: true, scripts: { gate: 'echo gate' } }, null, 2)}\n`,
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n",
  'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
  'README.md': '# Rocketflare\n\nThe Rocketflare app.\n',
  'apps/web/src/home.ts': "export const title = 'Rocketflare'\n",
  'apps/web/src/widget/index.ts': "export const widget = 'w'\n",
  'apps/web/src/gadget/index.ts': "export const gadget = 'g'\n",
  'apps/web/migrations/0000_init.sql': 'CREATE ROLE rocketflare_app;\nCREATE TABLE t (id int);\n',
  'scripts/release.mjs': '// the kit only\n',
}

function surfaces() {
  return [
    {
      id: 'example-widget',
      kind: 'example',
      anchor: 'apps/web/src/widget/index.ts',
      paths: ['apps/web/src/widget/**'],
    },
    {
      id: 'example-gadget',
      kind: 'example',
      anchor: 'apps/web/src/gadget/index.ts',
      paths: ['apps/web/src/gadget/**'],
    },
    {
      id: 'threat-model',
      kind: 'example',
      anchor: 'docs/THREAT-MODEL.md',
      paths: ['docs/THREAT-MODEL.md'],
      remove: { keep: 'rewrite it rather than delete it' },
    },
  ]
}

function kitManifest(
  repo: string,
  version: string,
  kitOnly: string[] = [],
  extra: readonly object[] = []
) {
  return {
    kit: { name: 'rocketflare', repo, version, commit: null },
    app: null,
    retiredSurfaces: {},
    kitOnly: ['scripts/release.mjs', ...kitOnly],
    surfaces: [...surfaces(), ...extra],
  }
}

/** Files a test adds to the kit's two releases (`null` deletes one), and kit-only globs. */
export interface KitExtras {
  /** Written before 0.51.0 is tagged (and carried into 1.0.0 unless `next` changes them). */
  old?: Record<string, string | Buffer | null>
  /** Written before 1.0.0 is tagged. */
  next?: Record<string, string | Buffer | null>
  kitOnly?: string[]
  /** Surfaces each release's manifest lists besides the examples (a plugin's, say). */
  surfaces?: { old?: object[]; next?: object[] }
}

/**
 * The kit with releases 0.51.0 (old shape) and 1.0.0 (the replant release), each with `extra`'s
 * files. `release(version,
 * files)` tags another (files null delete), regenerating the release manifest.
 */
export function replantKit(extras: KitExtras = {}): Kit {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-rpkit-'))
  const write = (rel: string, text: string | Buffer | null) => {
    const abs = path.join(dir, rel)
    if (text === null) {
      rmSync(abs, { force: true })
      return
    }
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, text)
  }
  gitIn(dir, 'init', '-q')
  const tag = (version: string, manifest: boolean) => {
    const m = JSON.parse(readFileSync(path.join(dir, '.rocketflare.json'), 'utf8'))
    m.kit.version = version
    write('.rocketflare.json', formatJson(m))
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
    pkg.version = version
    write('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
    if (manifest) write(RELEASE_MANIFEST, formatReleaseManifest(buildReleaseManifest(dir)))
    gitIn(dir, 'add', '-A')
    gitIn(dir, 'commit', '-q', '--allow-empty', '-m', `release ${version}`)
    gitIn(dir, 'tag', version)
    return gitIn(dir, 'rev-parse', 'HEAD').trim()
  }
  for (const [rel, text] of Object.entries({ ...OLD_FILES, ...extras.old })) write(rel, text)
  write(
    '.rocketflare.json',
    formatJson(kitManifest(dir, '0.51.0', extras.kitOnly, extras.surfaces?.old))
  )
  tag('0.51.0', false)
  // 0.40.0 for the "pin too old" refusal: the same tree, an older number.
  gitIn(dir, 'tag', '0.40.0', '0.51.0')
  // 1.0.0: the sealed kit-tools with the real rename, the stubs, the link the kit carries.
  for (const rel of RENAME_FILES) write(rel, readFileSync(path.join(REPO_ROOT, rel)))
  write(
    'packages/kit-tools/package.json',
    '{ "name": "@rocketflare/kit-tools", "version": "1.0.0" }\n'
  )
  write('packages/kit-tools/bin/examples.mjs', EXAMPLES_STUB)
  write('packages/kit-tools/bin/plugin-api-doc.mjs', PLUGIN_API_DOC_STUB)
  // What the rename edits as an app owning no package: the typecheck programs and Biome's config
  // (the kit's own, so the plant formats with the kit's rules).
  for (const app of ['web', 'cli', 'evals']) {
    write(`apps/${app}/tsconfig.json`, '{\n  "include": ["src/**/*"]\n}\n')
  }
  write('biome.json', readFileSync(path.join(REPO_ROOT, 'biome.json')))
  write('CLAUDE.md', '# Rocketflare\n\nThe agent guide.\n')
  write('docs/THREAT-MODEL.md', '# Threats to Rocketflare\n')
  execFileSync('ln', ['-s', 'CLAUDE.md', 'AGENTS.md'], { cwd: dir })
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
  pkg.scripts['lint:fix'] = 'echo lint'
  write('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
  for (const [rel, text] of Object.entries(extras.next ?? {})) write(rel, text)
  if (extras.surfaces?.next) {
    const m = JSON.parse(readFileSync(path.join(dir, '.rocketflare.json'), 'utf8'))
    m.surfaces = [...surfaces(), ...extras.surfaces.next]
    write('.rocketflare.json', formatJson(m))
  }
  tag('1.0.0', true)
  return {
    dir,
    write,
    read: rel => readFileSync(path.join(dir, rel), 'utf8'),
    release(version, changes = {}) {
      for (const [rel, text] of Object.entries(changes)) write(rel, text)
      return tag(version, true)
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

/**
 * A 0.x copy renamed from the kit's `version` as that line's rename left one: the kit-only files
 * gone, every text file translated into the app's names, the app and the kit commit recorded, the
 * root version restarted, committed on `main`. No lock: the 0.x line had none.
 */
export function oldCopy(
  kit: Kit,
  version = '0.51.0',
  app = { slug: 'acme-desk', display: 'Acme Desk' }
): Copy {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-rpcopy-'))
  gitIn(root, 'init', '-q')
  const commit = gitIn(kit.dir, 'rev-parse', `${version}^{commit}`).trim()
  const archive = execFileSync('git', ['archive', '--format=tar', commit], {
    cwd: kit.dir,
    maxBuffer: 1 << 28,
  })
  execFileSync('tar', ['-x', '-f', '-'], { cwd: root, input: archive })
  const names = deriveNames(app.slug, app.display)
  const m = JSON.parse(readFileSync(path.join(root, '.rocketflare.json'), 'utf8'))
  const kitOnly = kitOnlyGlobs(m)
  for (const rel of gitIn(kit.dir, 'ls-tree', '-r', '--name-only', commit)
    .split('\n')
    .filter(Boolean)) {
    const abs = path.join(root, rel)
    if (matchesAny(rel, kitOnly)) {
      rmSync(abs, { force: true })
      continue
    }
    if (isExcluded(rel) || rel === '.rocketflare.json') continue
    const bytes = readFileSync(abs)
    if (isBinary(bytes)) continue
    writeFileSync(abs, applyReplacements(bytes.toString('utf8'), names).text)
  }
  m.app = { slug: names.slug, display: names.display, domain: names.domain }
  m.kit.commit = commit
  delete m.retiredSurfaces
  writeFileSync(path.join(root, '.rocketflare.json'), formatJson(m))
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  pkg.version = '0.1.0'
  writeFileSync(path.join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
  const copy = copyAt(root)
  copy.commit('born')
  return copy
}

/** A folder holding a fake `pnpm` (`install` writes the install marker and a new lockfile). */
export function fakePnpm(): string {
  const bin = mkdtempSync(path.join(os.tmpdir(), 'rf-rppnpm-'))
  writeFileSync(
    path.join(bin, 'pnpm'),
    `#!/bin/sh
case "$1" in
  install)
    mkdir -p node_modules && echo installed > node_modules/.modules.yaml
    printf "lockfileVersion: '9.0'\\n# installed for %s\\n" "$(node -p 'require(\\"./package.json\\").name')" > pnpm-lock.yaml ;;
  lint:fix) : ;;
  *) echo "fake pnpm: $*" >&2; exit 1 ;;
esac
`
  )
  chmodSync(path.join(bin, 'pnpm'), 0o755)
  return bin
}

/** The copy's HEAD, index, refs and working tree, for "byte for byte as it was". */
export function snapshot(root: string): string {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean)
    .sort()
  const hash = (rel: string) => {
    try {
      return readFileSync(path.join(root, rel)).toString('base64')
    } catch {
      return '-'
    }
  }
  const refs = execFileSync('git', ['for-each-ref', '--format=%(refname) %(objectname)'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(l => l && !l.startsWith('refs/heads/replant/'))
  return JSON.stringify({
    head: readFileSync(path.join(root, '.git/HEAD'), 'utf8'),
    index: readFileSync(path.join(root, '.git/index')).toString('base64'),
    refs,
    files: files.map(f => [f, hash(f)]),
  })
}

const SCRIPT = path.join(REPO_ROOT, 'scripts/replant.mjs')
/** The day every test plants on (`SOURCE_DATE_EPOCH`), so two plants give the same tree. */
export const DAY = '2026-12-04'
/** A hermetic git: no system or global config, a fixed identity, the fixed day. */
export const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  XDG_CONFIG_HOME: '/dev/null',
  // No background repack: a fixture repository is copied whole (`cpSync`) straight after a
  // commit, and a detached `gc --auto` moving objects under the copy fails it (ENOENT).
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'gc.auto',
  GIT_CONFIG_VALUE_0: '0',
  GIT_CONFIG_KEY_1: 'maintenance.auto',
  GIT_CONFIG_VALUE_1: 'false',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
  SOURCE_DATE_EPOCH: String(Date.parse(`${DAY}T12:00:00Z`) / 1000),
  REPLANT_KILL_AFTER: '',
}

/** `node scripts/replant.mjs <args>` as a person runs it: `{ code, signal, out }`. */
export function replant(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...ENV, ...env },
  })
  return { code: r.status, signal: r.signal, out: `${r.stdout}${r.stderr}` }
}

/**
 * `replant()` without blocking the event loop, so a fixture runs two independent plants at once:
 * each is seconds of child processes, and run in turn they took a `beforeAll` past its limit.
 */
export function replantAsync(
  args: string[],
  env: Record<string, string> = {}
): Promise<{ code: number | null; signal: NodeJS.Signals | null; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { env: { ...ENV, ...env } })
    let out = ''
    child.stdout.setEncoding('utf8').on('data', chunk => {
      out += chunk
    })
    child.stderr.setEncoding('utf8').on('data', chunk => {
      out += chunk
    })
    child.on('error', reject)
    child.on('close', (code, signal) => resolve({ code, signal, out }))
  })
}

/** git's output in `cwd`, trimmed; throws on failure. */
export function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: ENV })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

/**
 * One test file's material: the kit, a 0.51 copy that never had the gadget example (its template),
 * and every folder made from them, removed by `cleanup()`.
 */
export function replantWorld(extra: KitExtras = {}) {
  const kit = replantKit(extra)
  const template = oldCopy(kit)
  template.write('apps/web/src/gadget/index.ts', null)
  template.commit('remove the gadget example')
  const made: string[] = []
  return {
    kit,
    /** A fresh copy (from the template) and the path its worktree goes to. */
    freshCopy() {
      const copy = cloneCopy(template)
      const wt = `${copy.root}-replant`
      made.push(copy.root, wt)
      return { copy, wt }
    },
    /** `plant <copy> --apply` into `wt`, from this world's kit. */
    planted(copy: Copy, wt: string, more: string[] = []) {
      return replant(['plant', copy.root, '--kit', kit.dir, '--worktree', wt, '--apply', ...more])
    },
    cleanup() {
      kit.cleanup()
      template.cleanup()
      for (const dir of made) rmSync(dir, { recursive: true, force: true })
    },
  }
}
