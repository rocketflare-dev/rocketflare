/**
 * A small tree shaped like a copy of the kit, for the release manifest, lock and `kit:verify`
 * tests: two sealed packages (`kit-alpha` and `kit-tools`, which carries the manifest), a scaffold
 * file, a migration, a `pnpm-lock.yaml` and a `.rocketflare.json`. `sealedTree()` writes it to a
 * fresh temporary folder, writes the release manifest the kit would ship for it, and (unless
 * `git: false`) commits it, as a copy is when it is born.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  bornLock,
  buildReleaseManifest,
  formatLock,
  formatReleaseManifest,
  LOCK_FILE,
  RELEASE_MANIFEST,
} from '../../../src/upgrade/release-manifest.mjs'

export const LOCKFILE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

importers:

  .:
    devDependencies:
      vitest:
        specifier: ^5.0.5
        version: 5.0.5

  packages/kit-alpha:
    dependencies:
      '@rocketflare/kit-tools':
        specifier: workspace:*
        version: link:../kit-tools
      hono:
        specifier: ^4.13.0
        version: 4.13.16
    devDependencies:
      vitest:
        specifier: ^5.0.5
        version: 5.0.5
      zod:
        specifier: ^4.6.0
        version: 4.6.7(typescript@6.0.3)

  packages/kit-tools:
    dependencies:
      postgres:
        specifier: ^4.0.0
        version: 4.0.1

packages:

  hono@4.13.16:
    resolution: {integrity: sha512-x}
`

export const FILES: Record<string, string> = {
  'packages/kit-alpha/package.json':
    '{ "name": "@rocketflare/kit-alpha", "version": "1.0.0", "peerDependencies": { "zod": "^4.6.0" } }\n',
  'packages/kit-alpha/README.md': '# kit-alpha\n',
  'packages/kit-alpha/src/alpha.ts': "export const alpha = 'a'\nexport const beta = 'b'\n",
  'packages/kit-alpha/src/internal/gamma.ts': 'export const gamma = 3\n',
  'packages/kit-alpha/tests/config/alpha.test.ts': "import '../../src/alpha'\n",
  'packages/kit-tools/package.json': '{ "name": "@rocketflare/kit-tools", "version": "1.0.0" }\n',
  'packages/kit-tools/bin/verify.mjs': '// the command\n',
  'packages/shared/src/app.ts': 'export const app = 1\n',
  'apps/web/src/app.ts': "export const units = ['kit:core']\n",
  'apps/web/migrations/0000_init.sql': 'CREATE TABLE t (id int);\n',
  'docs/CONCEPTS.md': '# Concepts\n',
  'pnpm-lock.yaml': LOCKFILE,
  'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
  '.gitignore': 'node_modules/\n**/dist/\n*.log\n',
}

export interface SealedTree {
  root: string
  write(rel: string, text: string | Buffer): void
  git(...args: string[]): string
}

/**
 * A fresh tree. `app` null makes it the kit repository (no lock); otherwise a renamed copy with
 * its lock. `files` are written with the
 * rest (and replace a file of the same name).
 */
export function sealedTree(
  options: {
    git?: boolean
    app?: { slug: string } | null
    lock?: boolean
    /** More files, written before the manifest: they are part of the release when in a package. */
    files?: Record<string, string | Buffer>
  } = {}
): SealedTree {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-sealed-'))
  const write = (rel: string, text: string | Buffer) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.com',
        GIT_CONFIG_NOSYSTEM: '1',
        // No background repack: a test copies this repository whole (`cpSync`) straight after
        // a commit, and a detached `gc --auto` moving objects under the copy fails it (ENOENT).
        GIT_CONFIG_COUNT: '2',
        GIT_CONFIG_KEY_0: 'gc.auto',
        GIT_CONFIG_VALUE_0: '0',
        GIT_CONFIG_KEY_1: 'maintenance.auto',
        GIT_CONFIG_VALUE_1: 'false',
      },
    })
  for (const [rel, text] of Object.entries({ ...FILES, ...options.files })) write(rel, text)
  const app = options.app === undefined ? { slug: 'my-app' } : options.app
  write(
    '.rocketflare.json',
    `${JSON.stringify(
      {
        kit: { name: 'rocketflare', version: '1.0.0' },
        app,
      },
      null,
      2
    )}\n`
  )
  if (options.git !== false) git('init', '-q', '-b', 'main')
  write(RELEASE_MANIFEST, formatReleaseManifest(buildReleaseManifest(root)))
  if (app && options.lock !== false && options.git !== false) {
    write(LOCK_FILE, formatLock(bornLock(root)))
  }
  if (options.git !== false) {
    git('add', '-A')
    git('commit', '-q', '-m', 'born')
  }
  return { root, write, git }
}
