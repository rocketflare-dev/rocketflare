/**
 * `packages/kit-tools/src/repository/internal/manifest.mjs` — the one place the kit-vs-app question is answered, and the one
 * place the git-ignored `.rocketflare.local.json` sidecar is folded in.
 *
 * Why this matters enough to test: every plugin command decides WHERE to record an install from
 * `isKit`, and every reader decides WHAT is installed from the merged surfaces. Get the merge wrong
 * and a plugin is either invisible to `plugin check` or committed into a kit release, which is a
 * copy of somebody else's wiring arriving in every app made from that commit.
 *
 * The `config` project: no database; every read is of a temporary tree. The two claims about this
 * checkout's own files are `apps/web/tests/kit-only/kit-tools/manifest-lib.test.ts`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hasKitListsFile,
  KIT_LIST_KEYS,
  KIT_LISTS_FILE,
  mergeKitLists,
  readKitLists,
  readTreeManifest,
} from '../../src/repository/internal/kit-lists.mjs'
import {
  hostKitVersion,
  MANIFEST_FILE,
  ManifestFormatError,
  mergeSidecar,
  pluginSurfaces,
  readManifest,
  SIDECAR_FILE,
  SIDECAR_FORMAT,
  sidecarProblem,
} from '../../src/repository/internal/manifest.mjs'
import { KIT } from '../../src/setup/internal/rename-lib.mjs'
import type { Manifest, Surface } from '../../src/upgrade/internal/upgrade-lib.d.mts'

const surface = (id: string, kind: Surface['kind'] = 'plugin'): Surface => ({
  id,
  kind,
  label: id,
  anchor: `apps/web/src/plugins/${id}/plugin.json`,
  paths: [`apps/web/src/plugins/${id}/**`],
  registries: ['apps/web/src/plugins/server.ts'],
})

const base = {
  $purpose: 'x',
  $doNotDelete: 'y',
  kit: { name: KIT.slug, repo: 'r', version: '0.5.0', commit: null },
  app: null,
  history: [],
  surfaces: [surface('feature-chat', 'optional-feature')],
  core: [],
} satisfies Manifest

describe('mergeSidecar', () => {
  it('is the manifest itself when there is no sidecar', () => {
    expect(mergeSidecar(base, null)).toBe(base)
    expect(mergeSidecar(base, { surfaces: [] })).toBe(base)
  })

  it('appends the sidecar surfaces without touching anything else', () => {
    const merged = mergeSidecar(base, { surfaces: [surface('analytics')] })
    expect(merged?.surfaces.map(s => s.id)).toEqual(['feature-chat', 'analytics'])
    expect(merged?.kit).toEqual(base.kit)
    expect(merged?.app).toBeNull()
    // The committed manifest is not mutated — a writer reads it back to write it out.
    expect(base.surfaces).toHaveLength(1)
  })

  it('lets a local entry replace a committed one of the same id', () => {
    const local = { ...surface('feature-chat', 'plugin'), label: 'local copy' }
    const merged = mergeSidecar(base, { surfaces: [local] })
    expect(merged?.surfaces).toHaveLength(1)
    expect(merged?.surfaces[0]?.label).toBe('local copy')
  })

  it('survives a missing manifest', () => {
    expect(mergeSidecar(null, { surfaces: [surface('analytics')] })).toBeNull()
  })
})

describe('pluginSurfaces', () => {
  it('is only the plugin kind', () => {
    const merged = mergeSidecar(base, { surfaces: [surface('analytics')] })
    expect(pluginSurfaces(merged).map(s => s.id)).toEqual(['analytics'])
    expect(pluginSurfaces(null)).toEqual([])
  })
})

describe('readManifest', () => {
  it('refuses a manifest or a sidecar of a newer format, before any caller reads or rewrites it', () => {
    // `plugin`, the bootstrap and every other reader go through here: a file a later release's
    // tools wrote is refused by name, never read in the old meaning and written back.
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-manifest-format-'))
    try {
      const write = (file: string, data: unknown) =>
        writeFileSync(path.join(dir, file), `${JSON.stringify(data)}\n`)
      write(MANIFEST_FILE, { ...base, format: 1 })
      expect(readManifest(dir).manifest?.kit.name).toBe(KIT.slug)
      write(MANIFEST_FILE, { ...base, format: 2 })
      expect(() => readManifest(dir)).toThrow(ManifestFormatError)
      expect(() => readManifest(dir)).toThrow(/format 2, newer than this kit-tools reads \(1\)/)
      write(MANIFEST_FILE, base)
      write(SIDECAR_FILE, { format: SIDECAR_FORMAT, surfaces: [] })
      expect(readManifest(dir).sidecar).toEqual({ format: 1, surfaces: [] })
      write(SIDECAR_FILE, { format: SIDECAR_FORMAT + 1, surfaces: [] })
      expect(() => readManifest(dir)).toThrow(
        new RegExp(`${SIDECAR_FILE.replace('.', '\\.')} is format 2`)
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reads a sidecar with no format as format 1, and refuses a malformed one', () => {
    expect(sidecarProblem({ surfaces: [] })).toBeNull()
    expect(sidecarProblem(null)).toBeNull()
    expect(sidecarProblem({ format: 1 })).toBeNull()
    expect(sidecarProblem({ format: '1' })).toMatch(/must be a whole number from 1/)
    expect(sidecarProblem({ format: 0 })).toMatch(/must be a whole number from 1/)
  })

  it('is honest about a directory that has no manifest at all', () => {
    const { manifest, isKit, sidecar } = readManifest('/')
    expect(manifest).toBeNull()
    expect(sidecar).toBeNull()
    // Not the kit: an unknown state is not a licence to behave like it.
    expect(isKit).toBe(false)
  })
})

describe('the kit’s lists (`packages/kit-tools/kit.json`)', () => {
  const tree = (files: Record<string, unknown>) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'kit-lists-'))
    for (const [rel, value] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      writeFileSync(path.join(dir, rel), JSON.stringify(value))
    }
    return dir
  }
  const app = { ...base, app: { slug: 'acme', display: 'Acme', domain: 'acme.test' } }

  it('reads kit.json from 1.6.0, and an older tree’s .rocketflare.json without one', () => {
    const lists = { $purpose: 'p', kitOnly: ['a/**'], $kitOnly: 'n', core: ['b/**'], surfaces: [] }
    const now = tree({ [KIT_LISTS_FILE]: lists, [MANIFEST_FILE]: app })
    // A 1.0–1.5 tree: the same keys sat in the provenance file.
    const old = tree({ [MANIFEST_FILE]: { ...app, kitOnly: ['old/**'], $kitOnly: 'old' } })
    try {
      expect(hasKitListsFile(now)).toBe(true)
      expect(readKitLists(now)).toEqual({
        surfaces: [],
        $kitOnly: 'n',
        kitOnly: ['a/**'],
        core: ['b/**'],
      })
      expect(hasKitListsFile(old)).toBe(false)
      expect(readKitLists(old)).toMatchObject({ $kitOnly: 'old', kitOnly: ['old/**'] })
      expect(
        Object.keys(readKitLists(old)).every(k =>
          KIT_LIST_KEYS.includes(k.replace(/^\$/, '') as never)
        )
      ).toBe(true)
      // Neither file: no lists, and no manifest.
      const empty = tree({})
      expect(readKitLists(empty)).toEqual({})
      expect(readTreeManifest(empty)).toBeNull()
      rmSync(empty, { recursive: true, force: true })
    } finally {
      rmSync(now, { recursive: true, force: true })
      rmSync(old, { recursive: true, force: true })
    }
  })

  it('folds the lists into the app’s manifest: the kit’s surfaces first, then the app’s by id', () => {
    const kitWidget = surface('example-widget', 'example')
    const mine = { ...surface('example-widget', 'example'), label: 'the app’s own' }
    const merged = mergeKitLists(
      { ...app, surfaces: [surface('orders'), mine] },
      {
        kitOnly: ['k/**'],
        $kitOnly: 'note',
        surfaces: [kitWidget, surface('feature-chat', 'optional-feature')],
      }
    )
    expect(merged?.kitOnly).toEqual(['k/**'])
    expect((merged as unknown as Record<string, unknown>).$kitOnly).toBe('note')
    expect(merged?.surfaces.map(s => [s.id, s.label])).toEqual([
      ['feature-chat', 'feature-chat'],
      ['orders', 'orders'],
      ['example-widget', 'the app’s own'],
    ])
    // Lists read from the manifest itself (an older tree) change nothing.
    expect(mergeKitLists(app, { surfaces: app.surfaces, core: app.core })).toEqual(app)
    expect(mergeKitLists(null, { kitOnly: [] })).toBeNull()
  })

  it('reaches every reader through readManifest, and never the file a writer rewrites', () => {
    const dir = tree({
      [KIT_LISTS_FILE]: {
        kitOnly: ['k/**'],
        surfaces: [surface('feature-chat', 'optional-feature')],
      },
      [MANIFEST_FILE]: { ...app, surfaces: [surface('orders')] },
    })
    try {
      const read = readManifest(dir)
      expect(read.manifest?.kitOnly).toEqual(['k/**'])
      expect(read.manifest?.surfaces.map(s => s.id)).toEqual(['feature-chat', 'orders'])
      const raw = JSON.parse(readFileSync(read.manifestPath, 'utf8'))
      expect(raw).not.toHaveProperty('kitOnly')
      expect(raw.surfaces.map((s: Surface) => s.id)).toEqual(['orders'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('hostKitVersion', () => {
  const copy: Manifest = {
    ...base,
    app: { slug: 'demo-app', display: 'Demo App', domain: 'x.dev' },
  }

  it('is the root package.json version in the kit itself', () => {
    expect(hostKitVersion({ manifest: base, isKit: true }, '0.17.6')).toBe('0.17.6')
    expect(() => hostKitVersion({ manifest: base, isKit: true }, undefined)).toThrow(
      /root package\.json has no "version"/
    )
  })

  it('is kit.version in a copy, whose package.json carries the app version', () => {
    const manifest = { ...copy, kit: { ...copy.kit, version: '0.17.6' } }
    expect(hostKitVersion({ manifest, isKit: false }, '0.1.0')).toBe('0.17.6')
  })

  it('throws, naming the file, for a copy with no kit.version — never falls back to the app version', () => {
    const manifest = { ...copy, kit: { ...copy.kit, version: undefined } } as unknown as Manifest
    expect(() => hostKitVersion({ manifest, isKit: false }, '0.1.0')).toThrow(
      `${MANIFEST_FILE} has no kit.version`
    )
    expect(() => hostKitVersion({ manifest: null, isKit: false }, '0.1.0')).toThrow(/not found/)
  })
})
