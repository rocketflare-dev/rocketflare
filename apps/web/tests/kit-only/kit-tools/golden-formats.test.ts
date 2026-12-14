/**
 * The 1.0.0 `.rocketflare.json` example (`packages/kit-tools/tests/config/fixtures/golden/`) held
 * against this checkout's own file, read by today's readers and stamped as the rename stamps a
 * copy's: every key the frozen example holds is still there, with its shape.
 *
 * Kit-only: split from kit-tools' package test (`packages/kit-tools/tests/config/golden-formats.test.ts`,
 * which keeps the formats it writes over fixture trees): this case reads the checkout.
 */
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readTreeManifest } from '../../../../../packages/kit-tools/src/repository/internal/kit-lists.mjs'
import {
  KIT_MANIFEST_FORMAT,
  kitManifestProblem,
  readReplanted,
} from '../../../../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { golden, shapeOf } from '../../../../../packages/kit-tools/tests/config/fixtures/golden'
import {
  kitRepo,
  renamedCopy,
} from '../../../../../packages/kit-tools/tests/config/fixtures/upgrade-kit'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..')

/**
 * `manifest` with each of the kit's example surfaces (`kind: 'example'`) under a neutral name —
 * its id, and the agent key or domain id its anchor names — wherever it appears: the shape is
 * what is compared, and a kit package's test names no example (`example-surfaces.test.ts`).
 */
function neutralExamples<T>(manifest: T): T {
  const surfaces = (manifest as { surfaces?: { id: string; kind?: string; anchor?: string }[] })
    .surfaces
  const tokens = new Set<string>()
  for (const s of surfaces ?? []) {
    if (s.kind !== 'example') continue
    tokens.add(s.id)
    const key =
      /\/examples\/([a-z0-9-]+)\.ts$/.exec(s.anchor ?? '')?.[1] ??
      /^apps\/web\/src\/([a-z0-9-]+)\/index\.ts$/.exec(s.anchor ?? '')?.[1]
    if (key) tokens.add(key)
  }
  let text = JSON.stringify(manifest)
  ;[...tokens]
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .forEach((token, i) => {
      text = text.replace(new RegExp(`(?<![a-z0-9-])${token}(?![a-z0-9-])`, 'g'), `sample-${i + 1}`)
    })
  return JSON.parse(text) as T
}

const cleanups: (() => void)[] = []
afterAll(() => {
  for (const c of cleanups) c()
})

describe('1.0.0 formats: the committed example matches what today writes', () => {
  // A copy renamed from the fixture kit (its `.rocketflare.json` is the kit's, stamped as the
  // rename stamps it).
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  cleanups.push(() => {
    copy.cleanup()
    kit.cleanup()
  })

  it(".rocketflare.json: an app's, read by today's readers, every key still in this checkout's file", () => {
    // The kit's committed file as today's readers see it (its lists, which 1.0.0 kept in the file,
    // folded in from `packages/kit-tools/kit.json`), stamped as the rename stamps a copy's (`app`,
    // `kit.commit`, the kit-only key dropped; `upgrade-kit.ts` `renamedCopy` does the same).
    const kitFile = readTreeManifest(REPO_ROOT) as unknown as Record<string, any>
    const stamped: Record<string, unknown> = {
      ...kitFile,
      app: copy.manifest().app,
      kit: { ...kitFile.kit, commit: copy.manifest().kit.commit },
    }
    delete stamped.retiredSurfaces
    delete stamped.$retiredSurfaces
    const shown = neutralExamples(stamped)
    const example = JSON.parse(golden('rocketflare.json', `${JSON.stringify(shown, null, 2)}\n`))
    // Every key the frozen example holds is still in this checkout's file, read by today's readers.
    // A copy's file may hold more (`replanted`, its own keys); that the kit's own file holds
    // exactly the example's keys is the kit's claim, in `tests/kit-only/golden-rocketflare-json`.
    const records: string[] = []
    const now = shapeOf(shown, records) as Record<string, unknown>
    for (const [key, shape] of Object.entries(shapeOf(example, records) as Record<string, unknown>))
      if (key in now && typeof shape !== 'object') expect(now[key], key).toEqual(shape)
    expect(Object.keys(example).filter(k => !(k in now))).toEqual([])
    expect(example.format ?? 1).toBe(KIT_MANIFEST_FORMAT)
    expect(kitManifestProblem(example)).toBeNull()
    expect(readReplanted(example).problems).toEqual([])
  })
})
