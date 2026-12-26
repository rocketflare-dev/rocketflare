// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The kit's own plugin package (the vendored example, `packages/plugin-<id>/`, listed in the kit's
 * release manifest) through `kit:upgrade`: a copy that keeps the plugin takes the release's change
 * to it like any kit package; a copy that removed the plugin (its folder and its surface gone)
 * is not given it back, and its `kit:verify` stays clean.
 */
import { readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { formatJson } from '../../src/repository/json-format.mjs'
import { verifyTree } from '../../src/upgrade/verify-lib.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const made: { cleanup(): void }[] = []
afterAll(() => {
  for (const m of made) m.cleanup()
})

const DEMO = 'packages/plugin-demo'

function kitWithDemo(): Kit {
  const kit = kitRepo({
    [`${DEMO}/package.json`]: '{ "name": "@rocketflare/plugin-demo", "version": "1.0.0" }\n',
    [`${DEMO}/plugin.json`]: '{\n  "id": "demo",\n  "version": "1.0.0"\n}\n',
    [`${DEMO}/src/index.ts`]: "export const demo = 'one'\n",
  })
  made.push(kit)
  const m = JSON.parse(kit.read('.rocketflare.json'))
  m.surfaces.push({
    id: 'demo',
    kind: 'plugin',
    anchor: `${DEMO}/plugin.json`,
    package: '@rocketflare/plugin-demo',
    paths: [`${DEMO}/**`],
  })
  kit.release('1.0.1', { '.rocketflare.json': formatJson(m) })
  kit.release('1.0.2', { [`${DEMO}/src/index.ts`]: "export const demo = 'two'\n" })
  return kit
}

const planned = (copy: Copy) => {
  const r = upgrade(copy, ['--to', '1.0.2'])
  expect(r.exitCode, r.out).toBe(0)
  return (r.plan.writes as { path: string }[]).map(w => w.path)
}

describe('kit:upgrade and the kit’s own plugin package', () => {
  const kit = kitWithDemo()

  it('upgrades it while the copy keeps its plugin', () => {
    const copy = renamedCopy(kit, '1.0.1')
    made.push(copy)
    expect(planned(copy)).toContain(`${DEMO}/src/index.ts`)
  })

  it('never brings it back once the copy removed its plugin', () => {
    const copy = renamedCopy(kit, '1.0.1')
    made.push(copy)
    rmSync(path.join(copy.root, DEMO), { recursive: true })
    copy.setManifest(m => {
      m.surfaces = m.surfaces.filter((s: { id: string }) => s.id !== 'demo')
    })
    copy.commit('remove demo')
    expect(verifyTree(copy.root).status).toBe('clean')
    expect(planned(copy).filter(p => p.startsWith(`${DEMO}/`))).toEqual([])
    // Nor its record: `.rocketflare.json` keeps the surfaces the app has.
    expect(plannedSurfaceIds(copy)).not.toContain('demo')
  })
})

/** The surface ids of the `.rocketflare.json` the plan writes (the app's own when it writes none). */
function plannedSurfaceIds(copy: Copy) {
  const r = upgrade(copy, ['--to', '1.0.2'])
  expect(r.exitCode, r.out).toBe(0)
  const written = (r.plan.writes as { path: string; bytes?: Uint8Array }[]).find(
    w => w.path === '.rocketflare.json'
  )
  const text = written?.bytes
    ? Buffer.from(written.bytes).toString('utf8')
    : copy.read('.rocketflare.json')
  return (JSON.parse(text).surfaces as { id: string }[]).map(s => s.id)
}

describe('kit:upgrade and the surfaces the kit records', () => {
  it('never adds an example the release brings: examples reach a fresh copy only', () => {
    const kit = kitRepo({ 'apps/web/src/home.ts': 'export const home = 1\n' })
    made.push(kit)
    const m = JSON.parse(kit.read('.rocketflare.json'))
    m.surfaces.push({
      id: 'example-new',
      kind: 'example',
      anchor: 'apps/web/src/example-new/index.ts',
      paths: ['apps/web/src/example-new/**'],
    })
    kit.release('1.0.1', {})
    kit.release('1.0.2', {
      '.rocketflare.json': formatJson(m),
      'apps/web/src/example-new/index.ts': 'export const x = 1\n',
    })
    const copy = renamedCopy(kit, '1.0.1')
    made.push(copy)
    expect(plannedSurfaceIds(copy)).not.toContain('example-new')
  })
})

describe('the report’s line for the surfaces the release changed', () => {
  it('names each change: the vendored plugin’s version bump, not "the release’s value"', () => {
    const kit = kitRepo({
      [`${DEMO}/package.json`]: '{ "name": "@rocketflare/plugin-demo", "version": "1.0.0" }\n',
      [`${DEMO}/plugin.json`]: '{\n  "id": "demo",\n  "version": "1.0.0"\n}\n',
    })
    made.push(kit)
    const withDemo = (version: string) => {
      const m = JSON.parse(kit.read('.rocketflare.json'))
      m.surfaces = m.surfaces.filter((s: { id: string }) => s.id !== 'demo')
      m.surfaces.push({
        id: 'demo',
        kind: 'plugin',
        anchor: `${DEMO}/plugin.json`,
        package: '@rocketflare/plugin-demo',
        paths: [`${DEMO}/**`],
        source: { repo: 'https://example.invalid/kit.git', version, commit: null },
      })
      return formatJson(m)
    }
    kit.release('1.0.1', { '.rocketflare.json': withDemo('1.0.1') })
    kit.release('1.0.2', { '.rocketflare.json': withDemo('1.0.2') })
    const copy = renamedCopy(kit, '1.0.1')
    made.push(copy)
    const r = upgrade(copy, ['--to', '1.0.2', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.manifestKeys.updated).toContain('surfaces')
    expect(r.plan.manifestKeys.surfaces).toEqual([
      {
        id: 'demo',
        change: 'changed',
        fields: [{ field: 'source.version', from: '1.0.1', to: '1.0.2' }],
      },
    ])
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain('- `surfaces.demo`: source.version 1.0.1 → 1.0.2')
    expect(md).not.toContain("`surfaces`: the release's value")
  })
})
