// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The upgrade report's "Export changes": an addition is named only in a package the app edited,
 * where it may clash with a name the app already defined there; elsewhere it is counted. A removed
 * or changed export is always named.
 */
import { describe, expect, it } from 'vitest'
import { exportChangeLines } from '../../src/upgrade/upgrade-report.mjs'

const plan = (edited: string[]) => ({
  packages: { merged: edited.map(id => ({ id, path: 'src/x.ts' })) },
  exportChanges: [
    {
      package: 'kit-core',
      added: ['kit-core/./a#one', 'kit-core/./a#two'],
      removed: [],
      changed: ['kit-core/./b#three'],
    },
    { package: 'kit-ui', added: ['kit-ui/./c#four'], removed: ['kit-ui/./c#five'], changed: [] },
  ],
})

describe('the upgrade report’s export changes', () => {
  it('counts the additions in a package the app never edited, and names changes and removals', () => {
    expect(exportChangeLines(plan([]) as never)).toEqual([
      '- kit-core: 2 added changed `kit-core/./b#three`',
      '- kit-ui: 1 added removed `kit-ui/./c#five`',
    ])
  })

  it('names the additions in a package the app edited', () => {
    const [core, ui] = exportChangeLines(plan(['kit-core']) as never)
    expect(core).toContain('check for a name it already uses')
    expect(core).toContain('`kit-core/./a#one`, `kit-core/./a#two`')
    expect(ui).toBe('- kit-ui: 1 added removed `kit-ui/./c#five`')
  })
})
