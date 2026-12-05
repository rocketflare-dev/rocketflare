/**
 * The KIT's removal recipes (`remove` on each example surface in `.rocketflare.json`, read by
 * `pnpm examples`) match the kit's own files: each example, removed with whatever needs it, is
 * planned with nothing refused and every edit finding its target — so a kit change that moves a
 * registry line without its recipe fails here, not in a copy. That the plan's RESULT passes the
 * gate is proved end to end on a renamed copy (`.github/workflows/kit.yml`, `examples-removed`).
 * The edit kinds themselves are `examples-lib.test.ts`.
 *
 * Kit-only because it judges this checkout's manifest against this checkout's files.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  exampleSurfaces,
  planRemoval,
  recipeProblems,
  requiredBy,
} from '../../../../scripts/lib/examples-lib.mjs'
import { readManifest } from '../../../../scripts/lib/manifest.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const { manifest } = readManifest(REPO_ROOT)
const examples = exampleSurfaces(manifest)
const removable = examples.filter(s => !s.remove?.keep && s.kind !== 'plugin')

/** `id` and every example that needs it, directly or not. */
function withDependents(id: string): string[] {
  const out = new Set([id])
  for (let grew = true; grew; ) {
    grew = false
    for (const s of examples) {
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
      expect(s.remove, `${s.id} has no remove recipe`).toBeDefined()
      expect(recipeProblems(s)).toEqual([])
    }
    // The reference plugin is an example too, removed through `pnpm plugin remove`.
    expect(examples.filter(s => s.kind === 'plugin').map(s => s.id)).toEqual(['example-feature'])
  })

  it('edit every registry the surface names', () => {
    for (const s of removable) {
      const edited = new Set((s.remove?.edits ?? []).map(e => e.file))
      for (const reg of s.registries ?? []) {
        expect(edited.has(reg.split('#')[0] as string), `${s.id}: ${reg}`).toBe(true)
      }
    }
  })

  it.each(removable.map(s => [s.id]))('%s: planned whole, every edit finding its target', id => {
    const plan = planRemoval(REPO_ROOT, manifest, { ids: withDependents(id) })
    expect(plan.refused).toEqual([])
    const own = plan.writes.flatMap(w => w.results.filter(r => r.surface === id))
    expect(own.length).toBeGreaterThan(0)
    for (const r of own) expect(r.found, `${id}: ${JSON.stringify(r.edit)}`).not.toEqual([])
    expect(plan.writes.filter(w => w.gone).map(w => w.file)).toEqual([])
  })

  it('--all plans every example but the kept ones, the reference plugin included', () => {
    const plan = planRemoval(REPO_ROOT, manifest, { all: true })
    expect(plan.refused).toEqual([])
    expect(plan.plugins).toEqual(['example-feature'])
    expect(plan.kept.map(k => k.id).sort()).toEqual(['demo-seed', 'threat-model'])
    expect(plan.tables).toEqual(['example_leads', 'example_leave_requests', 'example_notes'])
  })
})
