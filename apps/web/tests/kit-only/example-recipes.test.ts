/**
 * The KIT's removal recipes (`remove` on each example surface in `.rocketflare.json`, `wiring` on
 * an example added from `packages/kit-examples`, and `remove` on the optional features that carry
 * one, read by `pnpm examples`) match the kit's own files: each
 * example or feature, removed with whatever needs it, is
 * planned with nothing refused and every edit finding its target — so a kit change that moves a
 * registry line without its recipe fails here, not in a copy. That the plan's RESULT passes the
 * gate is proved end to end on a renamed copy (`.github/workflows/kit.yml`, `examples-removed`).
 * The edit kinds themselves are `examples-lib.test.ts`; adding an example into an app without it,
 * and removing it again, `examples-add.test.ts`.
 *
 * Kit-only because it judges this checkout's manifest against this checkout's files.
 */
import path from 'node:path'
import { getTableName, isTable } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  exampleSurfaces,
  isCopied,
  planRemoval,
  recipeOf,
  recipeProblems,
  removableSurfaces,
  requiredBy,
} from '../../../../packages/kit-tools/src/plugins/internal/examples-lib.mjs'
import { readManifest } from '../../../../packages/kit-tools/src/repository/internal/manifest.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const { manifest } = readManifest(REPO_ROOT)
const examples = exampleSurfaces(manifest)
const surfaces = removableSurfaces(manifest)
const removable = surfaces.filter(s => !s.remove?.keep && s.kind !== 'plugin')
/**
 * The ones this checkout holds. An example added from `packages/kit-examples` is not in the kit's
 * own app: its wiring is planned both ways over a copy in `examples-add.test.ts`.
 */
const present = removable.filter(s => !isCopied(s))

/** `id` and every example that needs it, directly or not. */
function withDependents(id: string): string[] {
  const out = new Set([id])
  for (let grew = true; grew; ) {
    grew = false
    for (const s of surfaces) {
      if (!out.has(s.id) && requiredBy(s).some(r => out.has(r))) {
        out.add(s.id)
        grew = true
      }
    }
  }
  return [...out]
}

describe('the kit’s example recipes', () => {
  it('cover every example: a recipe to remove it, or the reason it is kept', () => {
    for (const s of examples.filter(e => e.kind === 'example')) {
      expect(recipeOf(s), `${s.id} has no remove or wiring recipe`).toBeDefined()
      expect(recipeProblems(s)).toEqual([])
    }
    // The reference plugin is an example too, removed through `pnpm plugin remove`.
    expect(examples.filter(s => s.kind === 'plugin').map(s => s.id)).toEqual(['example-feature'])
  })

  it('edit every registry the surface names', () => {
    for (const s of removable) {
      const edited = new Set((recipeOf(s)?.edits ?? []).map(e => e.file))
      for (const reg of s.registries ?? []) {
        expect(edited.has(reg.split('#')[0] as string), `${s.id}: ${reg}`).toBe(true)
      }
    }
  })

  it.each(present.map(s => [s.id]))('%s: planned whole, every edit finding its target', id => {
    const plan = planRemoval(REPO_ROOT, manifest, { ids: withDependents(id) })
    expect(plan.refused).toEqual([])
    const own = plan.writes.flatMap(w => w.results.filter(r => r.surface === id))
    expect(own.length).toBeGreaterThan(0)
    for (const r of own) expect(r.found, `${id}: ${JSON.stringify(r.edit)}`).not.toEqual([])
    expect(plan.writes.filter(w => w.gone).map(w => w.file)).toEqual([])
  })

  it('make chat and knowledge removable by name, each listing its unit slice’s tables', async () => {
    const slices = {
      'feature-chat': await import('@rocketflare/kit-ai/chat/schema'),
      'feature-knowledge': await import('@rocketflare/kit-ai/knowledge/schema'),
    }
    expect(surfaces.filter(s => s.kind === 'optional-feature').map(s => s.id)).toEqual(
      Object.keys(slices)
    )
    for (const [id, slice] of Object.entries(slices)) {
      const tables = Object.values(slice).filter(isTable).map(getTableName).sort()
      expect(surfaces.find(s => s.id === id)?.remove?.tables, id).toEqual(tables)
    }
  })

  it('--all plans every example but the kept ones, the reference plugin included', () => {
    const plan = planRemoval(REPO_ROOT, manifest, { all: true })
    expect(plan.refused).toEqual([])
    expect(plan.plugins).toEqual(['example-feature'])
    expect(plan.features).toEqual([])
    expect(plan.kept.map(k => k.id).sort()).toEqual(['demo-seed', 'threat-model'])
    expect(plan.tables).toEqual(['example_notes'])
    expect(plan.flags).toEqual([])
  })

  it('list the feature flags each example domain registers, so the removal deletes their rows', async () => {
    const shared = {
      'example-hr': (await import('../../../../packages/kit-examples/src/example-hr/shared/index'))
        .exampleHrShared,
      'example-sales': (
        await import('../../../../packages/kit-examples/src/example-sales/shared/index')
      ).exampleSalesShared,
    }
    for (const [id, unit] of Object.entries(shared)) {
      expect(recipeOf(surfaces.find(s => s.id === id))?.flags, id).toEqual(
        Object.keys(unit.features).sort()
      )
    }
  })
})
