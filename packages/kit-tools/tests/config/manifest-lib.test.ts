/**
 * `packages/kit-tools/src/repository/internal/manifest.mjs` — the one place the kit-vs-app question is answered, and the one
 * place the git-ignored `.rocketflare.local.json` sidecar is folded in.
 *
 * Why this matters enough to test: every plugin command decides WHERE to record an install from
 * `isKit`, and every reader decides WHAT is installed from the merged surfaces. Get the merge wrong
 * and a plugin is either invisible to `plugin check` or committed into a kit release, which is a
 * copy of somebody else's wiring arriving in every app made from that commit.
 *
 * The `config` project: no database, and the only I/O is reading the repo's own two files.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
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
  neverPort: [],
  manual: [],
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
  it('reads this repository, and agrees with the committed file about which it is', () => {
    const { manifest, isKit, sidecar, manifestPath, sidecarPath } = readManifest()
    // Not `toBe(true)`: this suite also runs in every adopted copy, where the honest answer is
    // `false`. What must hold in both is that `isKit` is the `app === null` question and nothing
    // else — a renamed app failing the kit's own identity assertion is a red gate on day one.
    expect(isKit).toBe(manifest?.app == null)
    // The provenance names the KIT even in a copy: the rename deliberately leaves this file alone.
    expect(manifest?.kit.name).toBe(KIT.slug)
    expect(manifestPath.endsWith(MANIFEST_FILE)).toBe(true)
    expect(sidecarPath.endsWith(SIDECAR_FILE)).toBe(true)
    // The sidecar is git-ignored, so a developer's checkout may legitimately have one; what must
    // hold either way is that `isKit` reads the COMMITTED file, never the merged view.
    expect(sidecar === null || typeof sidecar === 'object').toBe(true)
  })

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

  it('answers from readManifest for this checkout', () => {
    const read = readManifest()
    const pkg = JSON.parse(
      readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8')
    )
    const expected = read.isKit ? pkg.version : read.manifest?.kit.version
    expect(hostKitVersion(read, pkg.version)).toBe(expected)
  })
})
