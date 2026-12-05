/**
 * A plugin repository that publishes `orders` as a sealed package, and an app to install it into,
 * for the tests of `plugin add|upgrade|remove` on plugin packages (`plugin-package.mjs`).
 *
 * The repository keeps the plugin at `plugins/orders/` and tags each release `orders-vX.Y.Z`, its
 * `release.json` built by `buildPluginRelease`. Release 1.0.1 changes one engine line, one scaffold
 * file and adds a scaffold file; 1.0.2 rewrites the engine line a patch touches. The app is a
 * renamed copy (`sealedTree`) with the six barrels and the three consumers' `package.json`.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildPluginRelease,
  formatReleaseManifest,
} from '../../../src/upgrade/release-manifest.mjs'
import { type SealedTree, sealedTree } from './sealed-tree'

export const ID = 'orders'
export const SUBDIR = 'plugins/orders'
export const PKG = 'packages/plugin-orders'
export const UI = 'apps/web/src/plugins/orders/ui.ts'
export const EXTRA = 'apps/web/src/plugins/orders/extra.ts'

const pkgJson = (version: string) =>
  `${JSON.stringify(
    {
      name: '@rocketflare/plugin-orders',
      version,
      private: true,
      type: 'module',
      exports: {
        './server': './src/server.ts',
        './schema': './src/schema.ts',
        './contracts': './src/contracts.ts',
      },
    },
    null,
    2
  )}\n`
const pluginJson = (version: string, extra: Record<string, unknown> = {}) =>
  `${JSON.stringify(
    {
      id: ID,
      label: 'Orders',
      version,
      scaffold: { assembly: { ui: UI } },
      schema: { tables: ['orders_items'] },
      ...extra,
    },
    null,
    2
  )}\n`

/** A release: package-relative path → text. */
export function release(version: string, overrides: Record<string, string | null> = {}) {
  const files: Record<string, string | null> = {
    'package.json': pkgJson(version),
    'plugin.json': pluginJson(version),
    'README.md': '# plugin-orders\n\nOrders, from Rocketflare.\n',
    'CLAUDE.md': '@README.md\n',
    'src/server.ts':
      "export const ordersServer = { id: 'orders' }\nexport const total = 1\nexport const f1 = 1\nexport const f2 = 2\nexport const f3 = 3\nexport const f4 = 4\nexport const f5 = 5\nexport const f6 = 6\nexport const f7 = 7\nexport const f8 = 8\nexport const tax = 0\n",
    'src/schema.ts': 'export const ordersItems = {}\n',
    'src/contracts.ts': "export const ordersShared = { id: 'orders' }\n",
    [`scaffold/${UI}`]:
      "// The Rocketflare orders pages.\nexport const ordersUi = { id: 'orders' }\n",
    ...overrides,
  }
  return files
}

export const V100 = release('1.0.0')
export const V101 = release('1.0.1', {
  'src/server.ts':
    "export const ordersServer = { id: 'orders' }\nexport const total = 1\nexport const f1 = 1\nexport const f2 = 2\nexport const f3 = 3\nexport const f4 = 4\nexport const f5 = 5\nexport const f6 = 6\nexport const f7 = 7\nexport const f8 = 8\nexport const tax = 0.2\n",
  [`scaffold/${UI}`]:
    "// The Rocketflare orders pages, and more.\nexport const ordersUi = { id: 'orders', pages: 2 }\n",
  [`scaffold/${EXTRA}`]: 'export const extra = 1\n',
})
export const V102 = release('1.0.2', {
  ...V101,
  'package.json': pkgJson('1.0.2'),
  'plugin.json': pluginJson('1.0.2'),
  'src/server.ts':
    "export const ordersServer = { id: 'orders' }\nexport const sum = 1\nexport const f1 = 1\nexport const f2 = 2\nexport const f3 = 3\nexport const f4 = 4\nexport const f5 = 5\nexport const f6 = 6\nexport const f7 = 7\nexport const f8 = 8\nexport const tax = 0.2\n",
})

const gitIn =
  (cwd: string) =>
  (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.autocrlf=false',
        '-c',
        'tag.gpgSign=false',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@example.com',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@example.com',
          GIT_CONFIG_NOSYSTEM: '1',
        },
      }
    )

export interface PluginRepo {
  root: string
  git: (...args: string[]) => string
  /** Write a release over `plugins/orders/`, build its release.json, commit and tag it. */
  publish(
    version: string,
    files: Record<string, string | null>,
    options?: { tamper?: (dir: string) => void; listNotes?: boolean }
  ): void
}

export function pluginRepo(): PluginRepo {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-plugin-repo-'))
  const git = gitIn(root)
  git('init', '-q', '-b', 'main')
  writeFileSync(path.join(root, 'README.md'), '# plugins\n')
  const publish: PluginRepo['publish'] = (version, files, options = {}) => {
    const dir = path.join(root, SUBDIR)
    rmSync(dir, { recursive: true, force: true })
    for (const [rel, text] of Object.entries(files)) {
      if (text === null) continue
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      writeFileSync(path.join(dir, rel), text)
    }
    const notes = () => {
      mkdirSync(path.join(dir, 'docs/upgrades'), { recursive: true })
      writeFileSync(
        path.join(dir, `docs/upgrades/${version}.md`),
        `# ${version}\n\n## Verify\n\nok\n`
      )
    }
    // The notes listed in the release (built after them), or beside it, unlisted.
    if (options.listNotes) notes()
    const manifest = buildPluginRelease(dir, { lister: 'walk' })
    writeFileSync(path.join(dir, 'release.json'), formatReleaseManifest(manifest))
    if (!options.listNotes) notes()
    options.tamper?.(dir)
    git('add', '-A')
    git('commit', '-q', '-m', `orders ${version}`)
    git('tag', `orders-v${version}`)
  }
  return { root, git, publish }
}

const SERVER = `/** The server barrel. */
import type { AnyServerPlugin } from '@rocketflare/kit-sdk/plugin-types'

export const SERVER_PLUGINS = [] as const satisfies readonly AnyServerPlugin[]
`
const UI_BARREL = `import type { AnyUiPlugin } from '@rocketflare/kit-sdk/plugin-types'

export const UI_PLUGINS = [] as const satisfies readonly AnyUiPlugin[]
`
const SHARED = `import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'

export const SHARED_PLUGINS = [] as const satisfies readonly SharedPlugin[]
`
const CLI = `import type { AnyCliPlugin } from '@rocketflare/kit-cli/plugins/types'

export const CLI_PLUGINS = [] as const satisfies readonly AnyCliPlugin[]
`

/** The app: a renamed copy (`my-app`), its barrels empty, committed. */
export function appTree(): SealedTree {
  const t = sealedTree({
    files: {
      '.gitignore': 'node_modules/\n**/dist/\n*.log\n.upgrade/\n',
      'apps/web/src/plugins/server.ts': SERVER,
      'apps/web/src/plugins/ui.ts': UI_BARREL,
      'apps/web/src/plugins/schema.ts': '/** The schema barrel. */\nexport {}\n',
      'apps/web/src/plugins/worker-exports.ts': '/** The worker barrel. */\nexport {}\n',
      'packages/shared/src/plugins/index.ts': SHARED,
      'apps/cli/src/plugins/index.ts': CLI,
      'apps/web/package.json': `${JSON.stringify({ name: '@my-app/web', private: true, dependencies: { hono: '^4.13.0' } }, null, 2)}\n`,
      'packages/shared/package.json': `${JSON.stringify({ name: '@my-app/shared', private: true }, null, 2)}\n`,
      'apps/cli/package.json': `${JSON.stringify({ name: '@my-app/cli', private: true, dependencies: {} }, null, 2)}\n`,
    },
  })
  // A copy's record always has its surfaces.
  const file = path.join(t.root, '.rocketflare.json')
  writeFileSync(
    file,
    `${JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), surfaces: [] }, null, 2)}\n`
  )
  t.git('commit', '-qam', 'surfaces')
  return t
}
