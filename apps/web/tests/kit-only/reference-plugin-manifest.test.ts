/**
 * The plugin tooling held to the kit's vendored reference plugin, `example-feature`, as this
 * checkout has it: its manifest is FRESH (its recorded `uses` is what its source imports, its
 * `hashes` and `scaffold.hashes` are this checkout's rows), it passes the audit, its isolation test
 * counts as one, it names nothing the ledger lacks, and its `dev` block wires nothing.
 * Kit-only: it judges this checkout and its example, which a copy renames, removes or never
 * matches against the kit's ledger. The functions are tested over fixtures in kit-tools'
 * `surface`, `plugin-lib` and `plugin-dev` tests, which ship.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  apiTableHashes,
  compareWithApiTable,
  readApiTable,
} from '@rocketflare/kit-tools/plugins/internal/api-table'
import {
  isolationEvidence,
  pluginManifestProblems,
} from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { missingFrom, readLedger, usesOf } from '@rocketflare/kit-tools/plugins/internal/surface'
import { describe, expect, it } from 'vitest'
import {
  devAliases,
  devProcesses,
  readPluginDevs,
  viteDevProxy,
} from '../../../../packages/kit-tools/src/plugins/plugin-dev.mjs'
import { scaffoldHashes } from '../../../../packages/kit-tools/src/plugins/plugin-sort.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const MANIFEST = 'apps/web/src/plugins/example-feature/plugin.json'
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8')

describe('the reference plugin manifest', () => {
  /**
   * The vendored reference plugin is the first manifest to carry hashes, and it stays FRESH: its
   * recorded `uses` is what its source imports, its `hashes` are this checkout's API table's
   * (`packages/kit-tools/api.json`), and `hashesFrom` is the release that table belongs to. Stale?
   * Run `pnpm kit:ledger`, then `pnpm plugin export example-feature --in-place`.
   */
  it('keeps the reference plugin manifest fresh: uses and hashes as this checkout derives them', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'apps/web/src/plugins/example-feature/plugin.json'), 'utf8')
    )
    const derived = usesOf(REPO_ROOT, 'example-feature')
    const table = readApiTable(REPO_ROOT)
    expect(manifest.uses).toEqual(derived)
    expect(manifest.hashes).toEqual(apiTableHashes(derived, table))
    expect(manifest.hashesFrom).toBe(table?.kitVersion)
    expect(Object.keys(manifest.hashes).length).toBeGreaterThan(0)
    expect(compareWithApiTable(manifest, table)).toMatchObject({
      status: 'compatible',
      removed: [],
      changed: [],
    })
  })

  /** Its `scaffold.hashes` too: each scaffold file as this checkout has it. Stale? `--in-place`. */
  it('keeps the reference plugin manifest fresh: the scaffold hashes', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'apps/web/src/plugins/example-feature/plugin.json'), 'utf8')
    )
    const files = [
      'apps/web/src/plugins/example-feature',
      'packages/shared/src/plugins/example-feature',
      'apps/cli/src/plugins/example-feature',
    ].flatMap(dir =>
      readdirSync(path.join(REPO_ROOT, dir), { recursive: true, withFileTypes: true })
        .filter(e => e.isFile())
        .map(e =>
          path.relative(REPO_ROOT, path.join(e.parentPath, e.name)).split(path.sep).join('/')
        )
    )
    const hashes = scaffoldHashes(manifest, files, f => readFileSync(path.join(REPO_ROOT, f)))
    expect(manifest.scaffold.hashes).toEqual(hashes)
    expect(Object.keys(hashes ?? {}).length).toBeGreaterThan(0)
  })

  it('passes the audit', () => {
    expect(pluginManifestProblems(JSON.parse(read(MANIFEST)))).toEqual([])
  })

  it('has an isolation test the audit counts as one', () => {
    const real = read('apps/web/src/plugins/example-feature/tests/api/routes/notes.test.ts')
    expect(isolationEvidence(real).ok).toBe(true)
  })

  /**
   * The live canary: every symbol the reference plugin names is in the ledger this checkout emits.
   * If this fails, either the ledger is stale or the plugin reached for something the kit no
   * longer provides.
   */
  it('finds nothing missing for the reference plugin against the real ledger', () => {
    const uses = usesOf(REPO_ROOT, 'example-feature')
    expect(Object.keys(uses).length).toBeGreaterThan(0)
    expect(missingFrom(uses, readLedger(REPO_ROOT))).toEqual([])
  })

  /** Its `dev` block, as committed (never the working tree, where CI may have installed others). */
  it('wires nothing extra into the dev server or the build', () => {
    const committed = execFileSync('git', ['show', `HEAD:${MANIFEST}`], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    const dir = mkdtempSync(path.join(tmpdir(), 'rf-reference-dev-'))
    try {
      mkdirSync(path.join(dir, 'src/plugins/example-feature'), { recursive: true })
      writeFileSync(path.join(dir, 'src/plugins/example-feature/plugin.json'), committed)
      const plugins = readPluginDevs({ webDir: dir })
      expect(plugins.map(p => p.id)).toEqual(['example-feature'])
      expect(
        viteDevProxy(plugins, {
          proxyTo: (target = 'http://localhost:3001') => ({ target }),
          api: 'x',
        })
      ).toEqual({})
      expect(devAliases(plugins, { webDir: '/w' })).toEqual({})
      expect(devProcesses(plugins, 'dev')).toEqual([])
      expect(devProcesses(plugins, 'build')).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
