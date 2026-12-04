/**
 * The plugin tooling held to the kit's vendored reference plugin, `example-feature`, a plugin
 * package (`packages/plugin-example-feature/`, its scaffold in the app) as this checkout has it:
 * its `plugin.json` is FRESH (its recorded `uses` is what its code imports, its `hashes` are this
 * checkout's rows), the scaffold the app holds is the package's `scaffold/` byte for byte, it
 * passes the package rules, its isolation test counts as one, it names nothing the ledger lacks,
 * and its `dev` block wires nothing.
 * Kit-only: it judges this checkout and its example, which a copy renames, removes or never
 * matches against the kit's ledger. The functions are tested over fixtures in kit-tools'
 * `surface`, `plugin-lib` and `plugin-dev` tests, which ship.
 */
import {
  type Dirent,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  apiTableHashes,
  compareWithApiTable,
  readApiTable,
} from '@rocketflare/kit-tools/plugins/internal/api-table'
import { isolationEvidence } from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import {
  missingFrom,
  moduleImports,
  readLedger,
  usesOf,
} from '@rocketflare/kit-tools/plugins/internal/surface'
import { describe, expect, it } from 'vitest'
import { README_HEADINGS } from '../../../../packages/kit-tools/src/plugins/convert/rules.mjs'
import {
  exportPackage,
  packageFindings,
  packageUses,
} from '../../../../packages/kit-tools/src/plugins/package/plugin-package.mjs'
import {
  devAliases,
  devProcesses,
  readPluginDevs,
  viteDevProxy,
} from '../../../../packages/kit-tools/src/plugins/plugin-dev.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const PKG = 'packages/plugin-example-feature'
const MANIFEST = `${PKG}/plugin.json`
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8')

describe('the reference plugin manifest', () => {
  /**
   * The vendored reference plugin is the first manifest to carry hashes, and it stays FRESH: its
   * recorded `uses` is what its package imports, its `hashes` are this checkout's API table's
   * (`packages/kit-tools/api.json`), and `hashesFrom` is the release that table belongs to: what
   * `pnpm plugin export packages/plugin-example-feature --check` holds. Stale? Run
   * `pnpm kit:ledger`, then `pnpm plugin export example-feature --in-place`.
   */
  it('keeps the reference plugin manifest fresh: uses and hashes as this checkout derives them', () => {
    const manifest = JSON.parse(read(MANIFEST))
    const table = readApiTable(REPO_ROOT)
    const uses = packageUses(path.join(REPO_ROOT, PKG), moduleImports)
    const hashes = apiTableHashes(uses, table)
    const { changed } = exportPackage(path.join(REPO_ROOT, PKG), {
      uses,
      hashes,
      hashesFrom: table?.kitVersion ?? null,
      release: false,
    })
    expect(changed).toEqual([])
    expect(manifest.hashesFrom).toBe(table?.kitVersion)
    expect(Object.keys(manifest.hashes).length).toBeGreaterThan(0)
    expect(compareWithApiTable(manifest, table)).toMatchObject({
      status: 'compatible',
      removed: [],
      changed: [],
    })
    // The kit's own release manifest seals it: it carries no release.json of its own.
    expect(existsSync(path.join(REPO_ROOT, PKG, 'release.json'))).toBe(false)
  })

  /**
   * The scaffold the kit holds at its app paths IS the package's `scaffold/`, byte for byte: in the
   * kit the two are one file written twice (a copy translates its scaffold at the rename, and the
   * package stays sealed). Changed one? Copy it to the other.
   */
  it('holds the scaffold in the app to the package’s scaffold, byte for byte', () => {
    const scaffoldDir = path.join(REPO_ROOT, PKG, 'scaffold')
    const files = (readdirSync(scaffoldDir, { recursive: true, withFileTypes: true }) as Dirent[])
      .filter(e => e.isFile())
      .map(e =>
        path.relative(scaffoldDir, path.join(e.parentPath, e.name)).split(path.sep).join('/')
      )
    expect(files.length).toBeGreaterThan(5)
    for (const f of files) {
      expect(read(f), f).toBe(read(`${PKG}/scaffold/${f}`))
    }
    // …and nothing in the plugin's app folders that the package does not ship.
    const appFiles = [
      'apps/web/src/plugins/example-feature',
      'apps/cli/src/plugins/example-feature',
    ].flatMap(dir =>
      (readdirSync(path.join(REPO_ROOT, dir), { recursive: true, withFileTypes: true }) as Dirent[])
        .filter(e => e.isFile())
        .map(e =>
          path.relative(REPO_ROOT, path.join(e.parentPath, e.name)).split(path.sep).join('/')
        )
    )
    expect(appFiles.filter(f => !files.includes(f))).toEqual([])
    // Its skill, installed where an app reads skills, is the package's.
    expect(read('.claude/skills/example-feature/SKILL.md')).toBe(
      read(`${PKG}/skills/example-feature/SKILL.md`)
    )
  })

  /**
   * Its README is the model a plugin author copies: the plugin README's headings in order, no
   * `TODO(author)` left from the conversion, no decision numbers, and every repository path it
   * names exists (a scaffold path at its app path, in the kit).
   */
  it('has a finished README of the plugin README shape', () => {
    const text = read(`${PKG}/README.md`)
    const headings = [...text.matchAll(/^## (.+)$/gm)].map(m => m[1])
    expect(headings).toEqual([...README_HEADINGS])
    expect(text.startsWith('# @rocketflare/plugin-example-feature\n')).toBe(true)
    expect(text).not.toContain('TODO(author)')
    expect(text.match(/\bD\d{2}\b/g) ?? []).toEqual([])
    const missing = [...text.matchAll(/`((?:apps|packages|docs|scripts|\.claude)\/[^`\s]*)`/g)]
      .map(m => m[1].replace(/\/$/, ''))
      .filter(p => !existsSync(path.join(REPO_ROOT, p)))
    expect(missing).toEqual([])
  })

  it('passes the package rules', () => {
    expect(packageFindings(REPO_ROOT, 'example-feature')).toEqual([])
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

  /** Its `dev` block, read where a host reads it (an installed plugin's own folder). */
  it('wires nothing extra into the dev server or the build', () => {
    const committed = read(MANIFEST)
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
