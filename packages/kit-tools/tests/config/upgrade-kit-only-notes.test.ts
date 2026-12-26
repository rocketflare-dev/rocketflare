// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The porting notes are the kit's alone (`docs/upgrades/**` is `kitOnly`), and an upgrade still
 * says what they ask: it reads them from the release it fetched. An app from a release that
 * shipped them loses the untouched ones quietly and keeps one it edited. With them, the two
 * generated files that moved: the plugin surface leaves `docs/` and is taken whole, never merged.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type Copy, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const note = (version: string, step: string) =>
  `---\nversion: ${version}\nprevious: null\ndate: 2026-12-04\nbreaking: false\nmigrations: []\nareas: []\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: false\n---\n\n## What changed\n\nRocketflare moved.\n\n## How to apply\n\n- ${step}\n\n## Conflicts to expect\n\nExpect ${version}.\n\n## Verify\n\n- ok\n`

const SURFACE = 'packages/kit-tools/plugin-surface.json'
const OLD_SURFACE = 'docs/plugin-surface.json'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

/** A 1.0.0 that ships its notes and the old surface file, and an app born from it. */
function scene() {
  const kit = kitRepo({
    'docs/upgrades/1.0.0.md': note('1.0.0', 'Start Rocketflare.'),
    'docs/upgrades/README.md': '# Rocketflare porting notes\n',
    [OLD_SURFACE]: '{ "members": ["a"] }\n',
    'SECURITY.md': '# Rocketflare\n',
  })
  const copy = renamedCopy(kit)
  made.push(kit, copy)
  return { kit, copy }
}

/** The next release: every note kit-only, the surface file inside kit-tools. */
function releaseKitOnlyNotes(kit: ReturnType<typeof kitRepo>) {
  const manifest = JSON.parse(kit.read('.rocketflare.json'))
  manifest.kitOnly.push('docs/upgrades/**')
  kit.release('1.0.1', {
    '.rocketflare.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'docs/upgrades/1.0.1.md': note('1.0.1', 'Set the colour in the settings.'),
    [OLD_SURFACE]: null,
    [SURFACE]: '{ "members": ["a", "b"] }\n',
  })
}

const apply = (copy: Copy, version: string) => {
  const r = upgrade(copy, ['--to', version, '--apply'])
  expect(r.exitCode, r.out).toBe(0)
  return r
}

describe('porting notes an app never receives', () => {
  it("are still in the report, and the app's untouched old ones go with no item", () => {
    const { kit, copy } = scene()
    releaseKitOnlyNotes(kit)
    expect(copy.read('docs/upgrades/README.md')).toContain('Rocketflare')
    const r = apply(copy, '1.0.1')

    expect(r.plan.notes.map((n: { version: string }) => n.version)).toEqual(['1.0.1'])
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain('Set the colour in the settings.')
    expect(md).toContain('Expect 1.0.1.')
    // What the report names is on disk, in the fetched release.
    const item = r.plan.items.find((i: { kind: string }) => i.kind === 'porting-note')
    expect(item.files).toEqual(['.upgrade/1.0.1/tree/docs/upgrades/1.0.1.md'])
    expect(md).toContain(item.files[0])
    expect(existsSync(path.join(copy.root, item.files[0]))).toBe(true)

    expect(copy.exists('docs/upgrades')).toBe(false)
    expect(r.plan.items.map((i: { kind: string }) => i.kind)).toEqual(['porting-note'])
  })

  it('an edited one stays, as the one item about it', () => {
    const { kit, copy } = scene()
    copy.write('docs/upgrades/1.0.0.md', `${copy.read('docs/upgrades/1.0.0.md')}\nOur remark.\n`)
    copy.commit('remark')
    releaseKitOnlyNotes(kit)
    const r = apply(copy, '1.0.1')
    expect(copy.read('docs/upgrades/1.0.0.md')).toContain('Our remark.')
    expect(copy.exists('docs/upgrades/README.md')).toBe(false)
    expect(
      r.plan.items
        .filter((i: { kind: string }) => i.kind !== 'porting-note')
        .map((i: { kind: string; files: string[] }) => [i.kind, i.files])
    ).toEqual([['scaffold-kept-removed-by-kit', ['docs/upgrades/1.0.0.md']]])
  })
})

describe("the app's SECURITY.md, which the rename writes", () => {
  it('gets the moved guide path and is never offered the kit’s own change to its file', () => {
    const { kit, copy } = scene()
    copy.write('SECURITY.md', '# Acme\n\nSee `docs/SECURITY-AUDIT.md`.\n')
    copy.commit('the rename wrote it')
    kit.release('1.13.0', {
      'SECURITY.md': '# Rocketflare, reworded\n',
      'docs/upgrades/1.13.0.md': note(
        '1.13.0',
        'In `SECURITY.md`, cite `.claude/skills/rf-security/guide.md`.'
      ),
    })
    const r = apply(copy, '1.13.0')
    expect(copy.read('SECURITY.md')).toBe('# Acme\n\nSee `.claude/skills/rf-security/guide.md`.\n')
    expect(r.plan.items).toEqual([])
  })
})

describe('the generated plugin surface', () => {
  it('is never read as text the app wrote', () => {
    const { kit, copy } = scene()
    copy.write('docs/plugin-api.md', 'See docs/OLD.md.\n')
    copy.commit('generated')
    const step = 'Cite the new path. <!-- applies: grep ** docs/OLD\\.md -->'
    kit.release('1.0.1', { 'docs/upgrades/1.0.1.md': note('1.0.1', step) })
    expect(upgrade(copy, ['--to', '1.0.1']).plan.items).toEqual([])
    copy.write('docs/app/ours.md', 'See docs/OLD.md.\n')
    copy.commit('ours')
    expect(upgrade(copy, ['--to', '1.0.1']).plan.items).toHaveLength(1)
  })

  it('leaves docs/ even where the app had regenerated it, with no item', () => {
    const { kit, copy } = scene()
    copy.write(OLD_SURFACE, '{ "members": ["a", "ours"] }\n')
    copy.commit('regenerated')
    releaseKitOnlyNotes(kit)
    const r = apply(copy, '1.0.1')
    expect(copy.exists(OLD_SURFACE)).toBe(false)
    expect(copy.read(SURFACE)).toBe('{ "members": ["a", "b"] }\n')
    expect(r.plan.items.filter((i: { kind: string }) => i.kind !== 'porting-note')).toEqual([])
  })

  it('is taken whole from a later release, never merged with a regenerated one', () => {
    const { kit, copy } = scene()
    releaseKitOnlyNotes(kit)
    apply(copy, '1.0.1')
    copy.write(SURFACE, '{ "members": ["a", "b", "ours"] }\n')
    copy.commit('upgraded, and regenerated over an edit')
    kit.release('1.0.2', { [SURFACE]: '{ "members": ["a", "b", "c"] }\n' })
    const r = apply(copy, '1.0.2')
    expect(r.plan.packages.conflicts).toEqual([])
    expect(r.plan.packages.merged).toEqual([])
    expect(copy.read(SURFACE)).toBe('{ "members": ["a", "b", "c"] }\n')
  })
})
