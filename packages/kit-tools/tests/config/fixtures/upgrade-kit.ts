/**
 * Git fixtures for the upgrader: a small kit repository with release tags, and a copy renamed
 * from one of its tags the way the rename leaves one (the kit-only files gone, scaffold translated
 * into the app's names, the app recorded in `.rocketflare.json`, one commit).
 *
 * The kit has three sealed packages (`kit-alpha`, `kit-beta`, `kit-tools`, which carries the
 * release manifest), scaffold files naming the kit, a removable example (`example-widget`), a
 * kit-only script, a porting note folder and a ledger. `kitRepo()` makes it at 1.0.0;
 * `kit.release(version, files)` changes files (null deletes) and tags the next release.
 * `renamedCopy(kit, version)` makes the copy. Everything is local: no network, no install.
 */
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { testTiers, writtenFormEdits } from '../../../src/gate/test-tiers.mjs'
import { formatJson } from '../../../src/repository/json-format.mjs'
import {
  applyReplacements,
  deriveNames,
  isBinary,
  isExcluded,
} from '../../../src/setup/internal/rename-lib.mjs'
import { kitOnlyGlobs, matchesAny } from '../../../src/upgrade/internal/upgrade-lib.mjs'
import {
  buildReleaseManifest,
  formatReleaseManifest,
  RELEASE_MANIFEST,
} from '../../../src/upgrade/release-manifest.mjs'

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_GLOBAL: '/dev/null',
  XDG_CONFIG_HOME: '/dev/null',
  // No background repack: a fixture repository is copied whole (`cpSync`) straight after a
  // commit, and a detached `gc --auto` moving objects under the copy fails it (ENOENT).
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'gc.auto',
  GIT_CONFIG_VALUE_0: '0',
  GIT_CONFIG_KEY_1: 'maintenance.auto',
  GIT_CONFIG_VALUE_1: 'false',
}

export function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'core.autocrlf=false', '-c', 'init.defaultBranch=main', ...args],
    {
      cwd,
      encoding: 'utf8',
      env: ENV,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )
}

const lines = (n: number, word: string) =>
  Array.from({ length: n }, (_, i) => `export const ${word}${i + 1} = ${i + 1}\n`).join('')

export const KIT_FILES: Record<string, string> = {
  '.gitignore': 'node_modules/\n.upgrade/\n',
  'package.json': `${JSON.stringify(
    {
      name: 'rocketflare',
      version: '1.0.0',
      private: true,
      scripts: { gate: 'echo gate', 'kit:release': 'node scripts/release.mjs' },
    },
    null,
    2
  )}\n`,
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n",
  'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
  'README.md': '# Rocketflare\n\nThe Rocketflare app.\n',
  'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/'\n",
  'apps/web/src/brand.ts': "export const brand = 'Rocketflare'\nexport const tone = 'warm'\n",
  'apps/web/src/gone.ts': "export const gone = 'Rocketflare'\n",
  'apps/web/src/widget/index.ts': "export const widget = 'w'\n",
  'apps/web/migrations/0000_init.sql': 'CREATE TABLE t (id int);\n',
  'scripts/release.mjs': '// the kit only\n',
  'docs/ledger/kit-alpha.json': `${JSON.stringify({ rows: { 'kit-alpha/./alpha#alpha1': { kind: 'const', tier: 'public', hash: 'h1', refs: [] } } }, null, 2)}\n`,
  'packages/kit-alpha/package.json': '{ "name": "@rocketflare/kit-alpha", "version": "1.0.0" }\n',
  'packages/kit-alpha/src/alpha.ts': lines(20, 'alpha'),
  'packages/kit-alpha/src/beta.ts': "export const beta = 'one'\n",
  'packages/kit-beta/package.json': '{ "name": "@rocketflare/kit-beta", "version": "1.0.0" }\n',
  'packages/kit-beta/src/index.ts': "export const b = 'one'\n",
  'packages/kit-tools/package.json': '{ "name": "@rocketflare/kit-tools", "version": "1.0.0" }\n',
  'packages/kit-tools/bin/verify.mjs': '// the command\n',
}

function kitManifest(repo: string, version: string) {
  return {
    kit: { name: 'rocketflare', repo, version, commit: null },
    app: null,
    retiredSurfaces: {},
    kitOnly: ['scripts/release.mjs', 'docs/ledger/**'],
    surfaces: [
      {
        id: 'example-widget',
        kind: 'example',
        anchor: 'apps/web/src/widget/index.ts',
        paths: ['apps/web/src/widget/**'],
      },
    ],
  }
}

export interface Kit {
  dir: string
  write(rel: string, text: string | Buffer | null): void
  read(rel: string): string
  /** Change `files` (null deletes), stamp `version` and its release manifest, commit and tag. */
  release(
    version: string,
    files?: Record<string, string | Buffer | null>,
    options?: { manifest?: boolean }
  ): string
  cleanup(): void
}

/** The kit repository with release 1.0.0 tagged (`files` change or add to the defaults). */
export function kitRepo(files: Record<string, string | Buffer | null> = {}): Kit {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-upkit-'))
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
  const kit: Kit = {
    dir,
    write,
    read: rel => readFileSync(path.join(dir, rel), 'utf8'),
    release(version, changes = {}, options = {}) {
      for (const [rel, text] of Object.entries(changes)) write(rel, text)
      const m = JSON.parse(readFileSync(path.join(dir, '.rocketflare.json'), 'utf8'))
      m.kit.version = version
      write('.rocketflare.json', formatJson(m))
      if (options.manifest !== false) {
        write(RELEASE_MANIFEST, formatReleaseManifest(buildReleaseManifest(dir)))
      }
      gitIn(dir, 'add', '-A')
      gitIn(dir, 'commit', '-q', '--allow-empty', '-m', `release ${version}`)
      gitIn(dir, 'tag', version)
      return gitIn(dir, 'rev-parse', 'HEAD').trim()
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
  for (const [rel, text] of Object.entries({ ...KIT_FILES, ...files })) write(rel, text)
  write('.rocketflare.json', formatJson(kitManifest(dir, '1.0.0')))
  kit.release('1.0.0')
  return kit
}

export interface Copy {
  root: string
  write(rel: string, text: string | Buffer | null): void
  read(rel: string): string
  exists(rel: string): boolean
  git(...args: string[]): string
  commit(message: string): void
  manifest(): any
  setManifest(edit: (m: any) => void): void
  cleanup(): void
}

/**
 * A copy renamed from the kit's `version`: the files at the tag less the kit-only ones, every
 * scaffold text file translated into `slug`'s names, the app and the kit commit recorded, the root
 * version restarted at 0.1.0, and all of it committed.
 */
export function renamedCopy(
  kit: Kit,
  version = '1.0.0',
  app = { slug: 'acme-desk', display: 'Acme Desk' }
): Copy {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-upcopy-'))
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
  const files = gitIn(kit.dir, 'ls-tree', '-r', '--name-only', commit).split('\n').filter(Boolean)
  for (const rel of files) {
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
  // The test tiers' written form, as an app owning no package (Biome skips the sealed packages).
  const tiers = testTiers(root, { manifest: { app: {} }, env: {} })
  for (const edit of writtenFormEdits(root, tiers))
    writeFileSync(path.join(root, edit.file), edit.text)
  const copy = copyAt(root)
  copy.commit('born')
  return copy
}

/**
 * The `.rocketflare.lock.json` a 1.0–1.5 release wrote, as its parts the migration reads: `held`
 * (`{ path: base }`) and `plugins` (`{ id: { version, manifest } }`), with the rest of its keys
 * as they were (no tool reads them now). Written, not committed.
 */
export function legacyLock(
  copy: Copy,
  parts: {
    held?: Record<string, string>
    plugins?: Record<string, { version: string; manifest: string }>
  } = {}
): void {
  const m = copy.manifest()
  const lock: Record<string, unknown> = {
    $purpose: 'This app as it was born or last upgraded.',
    format: 1,
    hash: 'sha256',
    kit: { version: m.kit.version },
    manifest: '0'.repeat(64),
    packages: {},
    scaffold: {},
  }
  if (parts.held)
    lock.held = Object.fromEntries(
      Object.entries(parts.held).map(([rel, base]) => [rel, { base, reason: '' }])
    )
  if (parts.plugins) lock.plugins = parts.plugins
  copy.write('.rocketflare.lock.json', `${JSON.stringify(lock, null, 2)}\n`)
}

/** The `Copy` handle for a checkout at `root`. */
export function copyAt(root: string): Copy {
  return {
    root,
    write(rel, text) {
      const abs = path.join(root, rel)
      if (text === null) rmSync(abs, { force: true })
      else {
        mkdirSync(path.dirname(abs), { recursive: true })
        writeFileSync(abs, text)
      }
    },
    read: rel => readFileSync(path.join(root, rel), 'utf8'),
    exists: rel => existsSync(path.join(root, rel)),
    git: (...args) => gitIn(root, ...args),
    commit(message) {
      gitIn(root, 'add', '-A')
      gitIn(root, 'commit', '-q', '--allow-empty', '-m', message)
    },
    manifest: () => JSON.parse(readFileSync(path.join(root, '.rocketflare.json'), 'utf8')),
    setManifest(edit) {
      const next = JSON.parse(readFileSync(path.join(root, '.rocketflare.json'), 'utf8'))
      edit(next)
      writeFileSync(path.join(root, '.rocketflare.json'), formatJson(next))
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

/**
 * A copy of a copy, `.git` and `.upgrade/` (its kit mirror) included: a test changes it freely
 * while the template stays as it was. Far quicker than renaming again.
 */
export function cloneCopy(template: Copy): Copy {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-upcopy-'))
  cpSync(template.root, root, { recursive: true, verbatimSymlinks: true })
  return copyAt(root)
}

/** Edit a package file in the copy directly, as an app does: the upgrade merges it. */
export function editInCopy(copy: Copy, id: string, file: string, edit: (text: string) => string) {
  const rel = `packages/${id}/${file}`
  copy.write(rel, edit(copy.read(rel)))
}

function gitInput(cwd: string, input: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, input }).trim()
}

/**
 * Re-point the tag `version` at a doctored copy of its own commit: `entries` (a path to text, a
 * `{ link }` for a symbolic link, or null to remove) applied to its tree with git's plumbing, so
 * a path no `git add` would take (`..`, `.git`) can be in it. The branch is left where it was.
 */
export function doctorRelease(
  kit: Kit,
  version: string,
  entries: Record<string, string | { link: string } | null>
): void {
  const flat = new Map<string, { mode: string; oid: string }>()
  for (const line of gitIn(kit.dir, 'ls-tree', '-r', '--full-tree', version)
    .split('\n')
    .filter(Boolean)) {
    const [meta, rel] = line.split('\t') as [string, string]
    const [mode, , oid] = meta.split(' ') as [string, string, string]
    flat.set(rel, { mode, oid })
  }
  for (const [rel, value] of Object.entries(entries)) {
    if (value === null) flat.delete(rel)
    else if (typeof value === 'string')
      flat.set(rel, {
        mode: '100644',
        oid: gitInput(kit.dir, value, 'hash-object', '-w', '--stdin'),
      })
    else
      flat.set(rel, {
        mode: '120000',
        oid: gitInput(kit.dir, value.link, 'hash-object', '-w', '--stdin'),
      })
  }
  const build = (prefix: string): string => {
    const here = new Map<string, string>()
    const dirs = new Set<string>()
    for (const [rel, e] of flat) {
      if (!rel.startsWith(prefix)) continue
      const rest = rel.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash === -1) here.set(rest, `${e.mode} blob ${e.oid}\t${rest}`)
      else dirs.add(rest.slice(0, slash))
    }
    for (const d of dirs) here.set(d, `040000 tree ${build(`${prefix}${d}/`)}\t${d}`)
    return gitInput(kit.dir, `${[...here.values()].join('\n')}\n`, 'mktree')
  }
  const commit = gitInput(
    kit.dir,
    `doctored ${version}\n`,
    'commit-tree',
    build(''),
    '-p',
    `${version}^{commit}`
  )
  gitIn(kit.dir, 'tag', '-f', version, commit)
}
