// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * An example the kit copies into an app from a package (a surface with `copyFrom` in the target
 * release's lists, `pnpm examples add`) is the app's own domain: when the release stops shipping
 * its files in the scaffold, an upgrade keeps them, untouched or edited, with a why. A file under
 * a surface without `copyFrom` is deleted when untouched, as any scaffold file the release drops.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const WIDGET = 'apps/web/src/widget/index.ts'
const WIDGET_EXTRA = 'apps/web/src/widget/extra.ts'
const GADGET = 'apps/web/src/gadget/index.ts'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

type Kept = { path: string; diff: string; why?: string; example?: string }

describe('an example the release now copies from a package', () => {
  it('keeps its untouched and edited files, and deletes a dropped file of a plain surface', () => {
    const kit = kitRepo({
      [WIDGET_EXTRA]: "export const extra = 'x'\n",
      [GADGET]: "export const gadget = 'g'\n",
    })
    const copy = renamedCopy(kit)
    made.push(kit, copy)
    copy.write(WIDGET_EXTRA, "export const extra = 'ours'\n")
    copy.commit('the app')

    // The release ships the widget from a package and stops shipping all three files.
    const m = JSON.parse(kit.read('.rocketflare.json'))
    m.surfaces[0].copyFrom = 'packages/kit-examples/src/example-widget'
    m.surfaces.push({
      id: 'example-gadget',
      kind: 'example',
      anchor: GADGET,
      paths: ['apps/web/src/gadget/**'],
    })
    kit.release('1.0.1', {
      '.rocketflare.json': `${JSON.stringify(m, null, 2)}\n`,
      [WIDGET]: null,
      [WIDGET_EXTRA]: null,
      [GADGET]: null,
    })

    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)

    expect(copy.read(WIDGET)).toContain('widget')
    expect(copy.read(WIDGET_EXTRA)).toContain('ours')
    expect(copy.exists(GADGET)).toBe(false)

    const why =
      'an example you kept: it is your own domain now (`pnpm examples remove example-widget` takes it out)'
    const kept = r.plan.scaffold.keptRemovedByKit as Kept[]
    expect(kept.map(k => [k.path, k.example, k.why])).toEqual([
      [WIDGET_EXTRA, 'example-widget', why],
      [WIDGET, 'example-widget', why],
    ])
    expect(r.plan.scaffold.removed).toEqual([{ path: GADGET }])

    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain('## Examples the release no longer ships (kept)')
    expect(md).toContain(`- \`${WIDGET}\`: ${why}`)
    expect(md).not.toContain('## Files the release removed that the app changed (kept)')
  })

  it('an edited file of a plain surface the release drops is kept as before, with no why', () => {
    const kit = kitRepo()
    const copy = renamedCopy(kit)
    made.push(kit, copy)
    copy.write(WIDGET, "export const widget = 'ours'\n")
    copy.commit('the app')
    kit.release('1.0.1', { [WIDGET]: null })

    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(WIDGET)).toContain('ours')
    const kept = r.plan.scaffold.keptRemovedByKit as Kept[]
    expect(kept.map(k => [k.path, k.example, k.why])).toEqual([[WIDGET, undefined, undefined]])
  })
})
