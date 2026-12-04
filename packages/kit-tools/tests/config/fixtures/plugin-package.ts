/**
 * A tiny installed plugin package, `packages/plugin-orders`, for the tests of sealed plugin
 * packages: an engine module that is public (`./server`), one that is private, a test, a
 * `plugin.json`, and one scaffold file laid into the app (`apps/web/src/plugins/orders/server.ts`).
 * `installPlugin` writes it into a copy the way `plugin add` will: the package with its own
 * `release.json` (`buildPluginRelease`), the scaffold at its app path, and the lock's
 * `plugins.orders` row (`pluginLockRow`). One fixture for verify, own and upgrade alike.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  buildPluginRelease,
  formatReleaseManifest,
  PLUGIN_SCAFFOLD_DIR,
  pluginLockRow,
  setLockPlugin,
} from '../../../src/upgrade/release-manifest.mjs'

export const PLUGIN_ID = 'orders'
export const PLUGIN_PACKAGE = 'plugin-orders'
export const PLUGIN_DIR = `packages/${PLUGIN_PACKAGE}`
export const PLUGIN_VERSION = '1.2.0'
export const PLUGIN_SOURCE = { repo: 'https://example.test/plugins.git', commit: 'c0ffee1' }

/** The package's files, package-relative. */
export const PLUGIN_FILES: Record<string, string> = {
  'package.json': `${JSON.stringify(
    {
      name: '@rocketflare/plugin-orders',
      version: PLUGIN_VERSION,
      private: true,
      exports: { './server': './src/server.ts' },
    },
    null,
    2
  )}\n`,
  'plugin.json': `${JSON.stringify(
    {
      id: PLUGIN_ID,
      label: 'Orders',
      version: PLUGIN_VERSION,
      uses: { '@rocketflare/kit-alpha/alpha': ['alpha1'] },
      hashes: { '@rocketflare/kit-alpha/alpha#alpha1': 'h1' },
      hashesFrom: '1.0.0',
    },
    null,
    2
  )}\n`,
  'README.md': '# plugin-orders\n',
  'src/server.ts': "export const orders = 'orders'\nexport const total = 1\n",
  'src/store.ts': 'export const store = new Map()\n',
  'tests/config/orders.test.ts': "import '../../src/server'\n",
  [`${PLUGIN_SCAFFOLD_DIR}/apps/web/src/plugins/orders/server.ts`]:
    "import { orders } from '@rocketflare/plugin-orders/server'\nexport const server = orders\n",
}

/**
 * Lay the plugin into the tree at `root` as `plugin add` will, and return what it wrote: the
 * package (`files` replaces or adds package files first), its release manifest, the scaffold
 * at its app path, and the lock row. Nothing is committed.
 */
export function installPlugin(
  root: string,
  options: { files?: Record<string, string>; lock?: boolean } = {}
): { manifest: ReturnType<typeof buildPluginRelease>; text: string } {
  const dir = path.join(root, PLUGIN_DIR)
  for (const [rel, text] of Object.entries({ ...PLUGIN_FILES, ...options.files })) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), text)
  }
  // Listed by walking: the tree's own git would list it the same, once added.
  const manifest = buildPluginRelease(dir, { lister: 'walk' })
  const text = formatReleaseManifest(manifest)
  writeFileSync(path.join(dir, 'release.json'), text)
  for (const app of Object.keys(manifest.scaffold)) {
    mkdirSync(path.dirname(path.join(root, app)), { recursive: true })
    writeFileSync(path.join(root, app), readFileSync(path.join(dir, PLUGIN_SCAFFOLD_DIR, app)))
  }
  if (options.lock !== false) {
    const written = setLockPlugin(
      root,
      PLUGIN_ID,
      pluginLockRow({ manifest, text, source: PLUGIN_SOURCE })
    )
    if ('error' in written) throw new Error(written.message)
  }
  return { manifest, text }
}
