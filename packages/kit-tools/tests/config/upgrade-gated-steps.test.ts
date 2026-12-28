// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * Gated porting steps (`src/upgrade/step-conditions.mjs`): a "How to apply" step ending
 * `<!-- applies: <condition> -->` is an item only where its condition holds for the app; `info`
 * is listed under "New in this release"; a comment that cannot be read shows the step with a
 * warning; a step with none is read as before. `resolve: take-kit` takes the kit's file whole
 * instead of merging the app's edit, and saves the app's version beside the report. Local git only.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseCondition, splitStepCondition } from '../../src/upgrade/step-conditions.mjs'
import { noteSteps } from '../../src/upgrade/upgrade-plan.mjs'
import { type Copy, editInCopy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function scene(files: Record<string, string> = {}): { kit: Kit; copy: Copy } {
  const kit = kitRepo(files)
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  return { kit, copy }
}

const note = (howToApply: string) =>
  `---\nversion: 1.0.1\nprevious: 1.0.0\ndate: 2026-12-05\nbreaking: false\nmigrations: []\nareas: []\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: true\n---\n\n## What changed\n\nx\n\n## How to apply\n\n${howToApply}\n\n## Conflicts to expect\n\nNone.\n\n## Verify\n\n1. \`pnpm gate\` passes.\n`

type Step = { text: string; state: string; applies?: string; warning?: string; takeKit?: string }
const stepsOf = (r: { plan?: any }): Step[] => r.plan.notes[0].steps
const portingItems = (r: { plan?: any }) =>
  r.plan.items.filter((i: { kind: string }) => i.kind === 'porting-note')

describe('the grammar', () => {
  it('reads each kind, and take-kit after edited of a file', () => {
    expect(parseCondition('always')).toMatchObject({ kind: 'always' })
    expect(parseCondition(' edited packages/kit-core/src/a.ts ')).toMatchObject({
      kind: 'edited',
      path: 'packages/kit-core/src/a.ts',
    })
    expect(parseCondition('grep apps/**/*.ts old Call\\(')).toMatchObject({
      kind: 'grep',
      glob: 'apps/**/*.ts',
      regex: 'old Call\\(',
    })
    expect(parseCondition('absent apps/web/vite.config.ts uiBuildReport\\(')).toMatchObject({
      kind: 'absent',
      glob: 'apps/web/vite.config.ts',
      regex: 'uiBuildReport\\(',
    })
    expect(parseCondition('edited a/b.ts; resolve: take-kit')).toMatchObject({
      kind: 'edited',
      resolve: 'take-kit',
    })
    expect(parseCondition('edited a/b.ts; done: apps/**/*.ts units: unitsOf\\(c\\)')).toMatchObject(
      {
        kind: 'edited',
        done: { glob: 'apps/**/*.ts', regex: 'units: unitsOf\\(c\\)' },
      }
    )
  })

  it('refuses what it cannot read', () => {
    for (const bad of [
      '',
      'often',
      'info now',
      'exists',
      'exists a b',
      'exists ../x',
      'exists src/*.ts',
      'grep **/*.ts',
      'grep **/*.ts (',
      'absent apps/**/*.ts',
      'absent ../x.ts y',
      'absent **/*.ts (',
      'exists a.ts; resolve: take-kit',
      'edited src/; resolve: take-kit',
      'edited a.ts; resolve: keep-app',
      'edited a.ts; and more',
    ]) {
      expect(parseCondition(bad), bad).toHaveProperty('error')
    }
  })

  it('strips the comment from the step it ends, wherever its line is', () => {
    expect(splitStepCondition('Do it. <!-- applies: always -->')).toMatchObject({
      text: 'Do it.',
      condition: { kind: 'always' },
      error: null,
    })
    expect(splitStepCondition('Do it.\n  <!-- applies: info -->')).toMatchObject({
      text: 'Do it.',
      condition: { kind: 'info' },
    })
    expect(splitStepCondition('<!-- applies: info --> Do it.').error).toMatch(/must end the step/)
  })
})

describe('noteSteps with conditions', () => {
  const taken = (rel: string) => rel.startsWith('apps/web/')

  it('a step with no condition is read exactly as before', () => {
    const plain = [
      '- An app that edited `apps/web/src/a.ts` re-makes it.',
      '- `apps/web/src/b.ts`: pass `x`.',
      '- Run `pnpm db:migrate`.',
    ].join('\n')
    expect(noteSteps(plain, taken).map(s => s.state)).toEqual(['todo', 'done', 'todo'])
    expect(noteSteps(plain, taken, () => false).map(s => s.state)).toEqual(['todo', 'done', 'todo'])
  })

  it('false: not-applicable; info: info; true beats the prose heuristics; malformed: todo, warned', () => {
    const steps = noteSteps(
      [
        '- Run the thing. <!-- applies: exists nope.ts -->',
        '- A new page. <!-- applies: info -->',
        '- An app that edited `apps/web/src/a.ts` re-makes it. <!-- applies: exists yes.ts -->',
        '- Run `pnpm x`. <!-- applies: whenever -->',
      ].join('\n'),
      taken,
      c => c.path === 'yes.ts'
    )
    expect(steps.map(s => s.state)).toEqual(['not-applicable', 'info', 'done', 'todo'])
    expect(steps[0]?.text).toBe('Run the thing.')
    expect(steps[3]?.warning).toMatch(/'whenever' is not a condition/)
  })
})

describe('the upgrade, gated', () => {
  it('edited: a package file and a scaffold file the app changed, true; untouched ones, false', () => {
    const { kit, copy } = scene()
    editInCopy(copy, 'kit-alpha', 'src/beta.ts', () => "export const beta = 'mine'\n")
    copy.write('apps/web/src/brand.ts', `${copy.read('apps/web/src/brand.ts')}// mine\n`)
    copy.commit('the app')
    kit.release('1.0.1', {
      'docs/upgrades/1.0.1.md': note(
        [
          '- Re-make beta. <!-- applies: edited packages/kit-alpha/src/beta.ts -->',
          '- Re-make b. <!-- applies: edited packages/kit-beta/src/index.ts -->',
          '- Re-make brand. <!-- applies: edited apps/web/src/brand.ts -->',
          '- Re-make home. <!-- applies: edited apps/web/src/home.ts -->',
          '- Any alpha file. <!-- applies: edited packages/kit-alpha/ -->',
          '- Any web file. <!-- applies: edited apps/web/src/widget/ -->',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(stepsOf(r).map(s => s.state)).toEqual([
      'todo',
      'not-applicable',
      'todo',
      // `home.ts` says Rocketflare in the release and Acme Desk in the app: rendered, the same.
      'not-applicable',
      'todo',
      'not-applicable',
    ])
    expect(portingItems(r).map((i: { step: string }) => i.step)).toEqual([
      'Re-make beta.',
      'Re-make brand.',
      'Any alpha file.',
    ])
  })

  it('exists and grep (the app own code only), true and false; info listed, not an item', () => {
    const { kit, copy } = scene()
    copy.write('apps/web/src/mine.ts', 'export const x = legacyCall(1)\n')
    copy.commit('the app')
    kit.release('1.0.1', {
      'packages/kit-alpha/src/beta.ts': "export const beta = 'two' // kitOnlyCall(\n",
      'docs/upgrades/1.0.1.md': note(
        [
          '- Has mine. <!-- applies: exists apps/web/src/mine.ts -->',
          '- Has theirs. <!-- applies: exists apps/web/src/theirs.ts -->',
          '- Has the folder. <!-- applies: exists apps/web/src/widget/ -->',
          '- Calls it. <!-- applies: grep apps/**/*.ts \\blegacyCall\\( -->',
          '- Calls the other. <!-- applies: grep **/*.ts kitOnlyCall\\( -->',
          '- Calls it in a test. <!-- applies: grep apps/web/tests/** legacyCall -->',
          '- The new settings page. <!-- applies: info -->',
          '- Everyone runs it. <!-- applies: always -->',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(stepsOf(r).map(s => s.state)).toEqual([
      'todo',
      'not-applicable',
      'todo',
      'todo',
      // Only under `packages/kit-alpha`, the kit's code: not the app's.
      'not-applicable',
      'not-applicable',
      'info',
      'todo',
    ])
    expect(r.plan.porting).toMatchObject({ items: 4, notApplicable: 3, info: 1 })
    expect(r.plan.porting.newInRelease).toEqual([
      { version: '1.0.1', path: 'docs/upgrades/1.0.1.md', text: 'The new settings page.' },
    ])
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain(
      'Porting-note steps: 4 items, 0 done by the upgrade, 0 asking nothing, 3 not applicable'
    )
    expect(md).toContain('## New in this release')
    expect(md).toContain('- 1.0.1: The new settings page.')
    expect(md).toMatch(/Not applicable: 3 steps whose condition is false for this app/)
    expect(md).not.toContain('<!-- applies')
    const json = JSON.parse(readFileSync(r.report?.json ?? '', 'utf8'))
    expect(json.porting.info).toBe(1)
  })

  it('grep over the app’s code searches its own plugin packages, not one installed from a release', () => {
    const { kit, copy } = scene()
    const manifest = JSON.parse(copy.read('.rocketflare.json'))
    const surface = (id: string, extra: object) => ({
      id,
      kind: 'plugin',
      label: id,
      package: `@acme/plugin-${id}`,
      paths: [`packages/plugin-${id}/**`],
      source: { repo: 'https://github.com/acme/plugins.git', version: '1.0.0', commit: null },
      ...extra,
    })
    manifest.surfaces = [
      ...(manifest.surfaces ?? []),
      surface('converted', { appOwned: true }),
      surface('bought', {}),
    ]
    copy.write('.rocketflare.json', `${JSON.stringify(manifest, null, 2)}\n`)
    copy.write('packages/plugin-local/src/server/jobs.ts', 'localCall()\n')
    copy.write('packages/plugin-local/src/kit.ts', 'localKitCall()\n')
    copy.write('packages/plugin-local/tests/jobs.test.ts', 'localTestCall()\n')
    copy.write('packages/plugin-converted/src/ui/Page.tsx', 'convertedCall()\n')
    copy.write('packages/plugin-bought/src/server/jobs.ts', 'boughtCall()\n')
    copy.commit('the app')
    const cases: [condition: string, state: string][] = [
      ['grep apps/web/src/** localCall', 'todo'],
      ['grep apps/web/src localCall', 'todo'],
      ['grep apps/web/src/**/*.ts localCall', 'todo'],
      ['grep apps/**/*.ts localCall', 'todo'],
      ['grep apps/web/tests/** localTestCall', 'todo'],
      ['grep apps/web/src/ui/** convertedCall', 'todo'],
      // Another folder, another extension and a file named exactly are not it.
      ['grep apps/web/src/** localTestCall', 'not-applicable'],
      ['grep apps/web/src/**/*.ts convertedCall', 'not-applicable'],
      ['grep apps/cli/** localCall', 'not-applicable'],
      ['grep apps/web/src/kit.ts localKitCall', 'not-applicable'],
      // `present` and `absent` read the globs as written.
      ['present apps/web/src/** localCall', 'not-applicable'],
      ['absent apps/web/src/** localCall', 'todo'],
      // Installed from a release: only a glob that reaches the package itself.
      ['grep apps/web/src/** boughtCall', 'not-applicable'],
      ['grep packages/plugin-*/src/** boughtCall', 'todo'],
    ]
    kit.release('1.0.1', {
      'docs/upgrades/1.0.1.md': note(
        cases.map(([c], i) => `- Step ${i}. <!-- applies: ${c} -->`).join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(stepsOf(r).map((s, i) => [cases[i]?.[0], s.state])).toEqual(cases)
  })

  it('edited reads only files the base release shipped: not the app own, not a removed example', () => {
    const { kit, copy } = scene()
    // The app removed the example (its anchor gone) and added files of its own.
    copy.write('apps/web/src/widget/index.ts', null)
    copy.write('apps/web/src/mine/page.ts', 'export const page = 1\n')
    copy.write('apps/web/src/extra.ts', 'export const extra = 1\n')
    copy.commit('the app')
    const steps = [
      '- The widget. <!-- applies: edited apps/web/src/widget/ -->',
      '- The widget file. <!-- applies: edited apps/web/src/widget/index.ts -->',
      '- Any src file. <!-- applies: edited apps/web/src/ -->',
      '- The own file. <!-- applies: edited apps/web/src/extra.ts -->',
    ].join('\n')
    kit.release('1.0.1', { 'docs/upgrades/1.0.1.md': note(steps) })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(stepsOf(r).map(s => s.state)).toEqual([
      'not-applicable',
      'not-applicable',
      'not-applicable',
      'not-applicable',
    ])

    // A base file the app deleted itself (no removal owns it) is edited, and so is its folder.
    copy.write('apps/web/src/gone.ts', null)
    copy.commit('drop gone')
    const again = upgrade(copy, ['--to', '1.0.1'])
    expect(again.exitCode, again.out).toBe(0)
    expect(stepsOf(again).map(s => s.state)).toEqual([
      'not-applicable',
      'not-applicable',
      'todo',
      'not-applicable',
    ])
  })

  it('grep counts what the app wrote, never the kit scaffold as shipped; absent, what is missing', () => {
    const { kit, copy } = scene({
      'apps/web/src/home.ts':
        "export const title = 'Rocketflare'\nexport const home = '/'\n// see oldHelper( once\n",
      'apps/web/src/brand.ts': "export const brand = 'Rocketflare'\n// uiBuildReport(\n",
    })
    // brand.ts: changed by the app, but its match is the kit's line. home.ts untouched.
    copy.write('apps/web/src/brand.ts', `${copy.read('apps/web/src/brand.ts')}export const x = 1\n`)
    copy.commit('the app')
    const steps = [
      '- Calls the old helper. <!-- applies: grep apps/**/*.ts oldHelper\\( -->',
      '- Says report. <!-- applies: grep apps/**/*.ts uiBuildReport\\( -->',
      '- Lost the report. <!-- applies: absent apps/web/src/brand.ts uiBuildReport\\( -->',
      '- No such thing. <!-- applies: absent apps/**/*.ts neverWritten -->',
    ].join('\n')
    kit.release('1.0.1', { 'docs/upgrades/1.0.1.md': note(steps) })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(stepsOf(r).map(s => s.state)).toEqual([
      'not-applicable',
      'not-applicable',
      'not-applicable',
      'todo',
    ])

    // The app writes a second call into the kit's file, and drops the report line.
    copy.write('apps/web/src/home.ts', `${copy.read('apps/web/src/home.ts')}oldHelper(2)\n`)
    copy.write('apps/web/src/brand.ts', "export const brand = 'Acme Desk'\n")
    copy.commit('more')
    const again = upgrade(copy, ['--to', '1.0.1'])
    expect(again.exitCode, again.out).toBe(0)
    expect(stepsOf(again).map(s => s.state)).toEqual(['todo', 'not-applicable', 'todo', 'todo'])
  })

  it('a glob without a wildcard that names a folder reads every file in it, and only in it', () => {
    const { kit, copy } = scene()
    copy.write('apps/web/src/partners/index.ts', 'cspSources: []\n')
    copy.write('apps/web/srcs.ts', 'elsewhere()\n')
    copy.commit('the app')
    kit.release('1.0.1', {
      'docs/upgrades/1.0.1.md': note(
        [
          '- Folder. <!-- applies: grep apps/web/src cspSources\\s*: -->',
          '- Folder, slash. <!-- applies: grep apps/web/src/ cspSources\\s*: -->',
          '- One file. <!-- applies: grep apps/web/src/partners/index.ts cspSources -->',
          '- Its neighbour. <!-- applies: grep apps/web/src elsewhere -->',
          '- A star stays one level. <!-- applies: grep apps/* cspSources -->',
          '- Lacks it. <!-- applies: absent apps/web/src cspSources -->',
          '- In already. <!-- applies: always; done: apps/web/src cspSources -->',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(stepsOf(r).map(s => s.state)).toEqual([
      'todo',
      'todo',
      'todo',
      'not-applicable',
      'not-applicable',
      'not-applicable',
      'done',
    ])
  })

  it('present is true of a line the app has as the kit shipped it, which grep leaves out', () => {
    const { kit, copy } = scene({ 'apps/web/src/mode.ts': 'MODE = "off"\n' })
    const steps = [
      '- Theirs. <!-- applies: grep apps/web/src/*.ts ^MODE = "off" -->',
      '- Decide. <!-- applies: present apps/web/src/*.ts ^MODE = "off" -->',
      '- Not here. <!-- applies: present apps/web/src/*.ts ^MODE = "on" -->',
    ].join('\n')
    kit.release('1.0.1', { 'docs/upgrades/1.0.1.md': note(steps) })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(stepsOf(r).map(s => s.state)).toEqual(['not-applicable', 'todo', 'not-applicable'])
  })

  it('a condition it cannot read: the step is an item and the report warns, naming it', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      'docs/upgrades/1.0.1.md': note(
        ['- Fine. <!-- applies: exists nope.ts -->', '- Odd. <!-- applies: maybe -->'].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(portingItems(r).map((i: { step: string }) => i.step)).toEqual(['Odd.'])
    expect(portingItems(r)[0].warning).toMatch(/'maybe' is not a condition/)
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toMatch(/warning: docs\/upgrades\/1\.0\.1\.md step 2: its applies comment/)
  })
})

describe('done only where the kit file was written whole', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => `export const m${i + 1} = ${i + 1}\n`).join('')

  it('a merged package file keeps the app edit: a step about it stays an item, never done', () => {
    const { kit, copy } = scene()
    editInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha1 = 1', 'alpha1 = 100'))
    editInCopy(copy, 'kit-alpha', 'src/beta.ts', () => "export const beta = 'mine'\n")
    copy.commit('the app')
    kit.release('1.0.1', {
      'packages/kit-alpha/src/alpha.ts': kit
        .read('packages/kit-alpha/src/alpha.ts')
        .replace('alpha20 = 20', 'alpha20 = option()'),
      'docs/upgrades/1.0.1.md': note(
        [
          '- Move your sources out of `packages/kit-alpha/src/alpha.ts` into `alpha.extra`. <!-- applies: edited packages/kit-alpha/src/alpha.ts -->',
          '- `packages/kit-alpha/src/alpha.ts`: pass `option()`. <!-- applies: always -->',
          '- Take `packages/kit-alpha/src/alpha.ts`.',
          // Edited by the app, not changed by the release: the edit stands.
          '- Move your value out of `packages/kit-alpha/src/beta.ts`. <!-- applies: edited packages/kit-alpha/src/beta.ts -->',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.packages.merged.map((m: { path: string }) => m.path)).toEqual([
      'packages/kit-alpha/src/alpha.ts',
    ])
    expect(stepsOf(r).map(s => s.state)).toEqual(['todo', 'todo', 'none', 'todo'])
  })

  it('a merged scaffold file keeps the app edit; a replaced one is done', () => {
    const { kit, copy } = scene({ 'apps/web/src/many.ts': many(20) })
    copy.write('apps/web/src/many.ts', many(20).replace('m1 = 1', 'm1 = 100'))
    copy.commit('the app')
    kit.release('1.0.1', {
      'apps/web/src/many.ts': many(20).replace('m20 = 20', 'm20 = option()'),
      'apps/web/src/brand.ts': "export const brand = 'Rocketflare'\nexport const tone = 'calm'\n",
      'docs/upgrades/1.0.1.md': note(
        [
          '- Move `m1` out of `apps/web/src/many.ts`. <!-- applies: edited apps/web/src/many.ts -->',
          '- `apps/web/src/brand.ts`: set `tone`. <!-- applies: always -->',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.merged.map((m: { path: string }) => m.path)).toEqual([
      'apps/web/src/many.ts',
    ])
    expect(r.plan.scaffold.replaced.map((m: { path: string }) => m.path)).toContain(
      'apps/web/src/brand.ts'
    )
    expect(stepsOf(r).map(s => s.state)).toEqual(['todo', 'done'])
  })

  it('a file taken whole (take-kit): a further step about the app edit to it is done', () => {
    const { kit, copy } = scene()
    editInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha1 = 1', 'alpha1 = 100'))
    copy.commit('the app')
    kit.release('1.0.1', {
      'packages/kit-alpha/src/alpha.ts': kit
        .read('packages/kit-alpha/src/alpha.ts')
        .replace('alpha20 = 20', 'alpha20 = option()'),
      'docs/upgrades/1.0.1.md': note(
        [
          '- Re-make alpha1 in the new form. <!-- applies: edited packages/kit-alpha/src/alpha.ts; resolve: take-kit -->',
          '- Remove your override from `packages/kit-alpha/src/alpha.ts`. <!-- applies: edited packages/kit-alpha/src/alpha.ts -->',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.packages.merged).toEqual([])
    expect(stepsOf(r).map(s => s.state)).toEqual(['todo', 'done'])
  })
})

describe('resolve: take-kit', () => {
  const ALPHA_STEP =
    '- Re-make the alpha5 option in the new form.\n  <!-- applies: edited packages/kit-alpha/src/alpha.ts; resolve: take-kit -->'

  it('a package file that would conflict: the kit file is written, the app version saved, no conflict', () => {
    const { kit, copy } = scene()
    editInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha5 = 5', 'alpha5 = 50'))
    copy.commit('edit kit-alpha')
    const mine = copy.read('packages/kit-alpha/src/alpha.ts')
    const theirs = kit
      .read('packages/kit-alpha/src/alpha.ts')
      .replace('alpha5 = 5', 'alpha5 = option()')
    kit.release('1.0.1', {
      'packages/kit-alpha/src/alpha.ts': theirs,
      'docs/upgrades/1.0.1.md': note(ALPHA_STEP),
    })
    const planned = upgrade(copy, ['--to', '1.0.1'])
    expect(planned.exitCode, planned.out).toBe(0)
    expect(planned.plan.packages.conflicts).toEqual([])
    expect(planned.plan.takeKit).toEqual([
      {
        path: 'packages/kit-alpha/src/alpha.ts',
        version: '1.0.1',
        note: 'docs/upgrades/1.0.1.md',
        section: 'packages',
        change: 'written',
        saved: 'released-edits/packages/kit-alpha/src/alpha.ts',
      },
    ])
    expect(portingItems(planned)).toEqual([
      expect.objectContaining({
        step: 'Re-make the alpha5 option in the new form.',
        takeKit: 'packages/kit-alpha/src/alpha.ts',
        files: ['.upgrade/1.0.1/tree/docs/upgrades/1.0.1.md', 'packages/kit-alpha/src/alpha.ts'],
      }),
    ])
    const md = readFileSync(planned.report?.md ?? '', 'utf8')
    expect(md).toContain("## Files taken from the kit (a porting note's resolution)")
    expect(md).toContain('released-edits/packages/kit-alpha/src/alpha.ts')

    const r = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read('packages/kit-alpha/src/alpha.ts')).toBe(theirs)
    const saved = path.join(
      copy.root,
      '.upgrade/1.0.1/released-edits/packages/kit-alpha/src/alpha.ts'
    )
    expect(readFileSync(saved, 'utf8')).toBe(mine)
  })

  it('a scaffold file the app changed: the release file in the app names, the app version saved', () => {
    const { kit, copy } = scene()
    copy.write(
      'apps/web/src/home.ts',
      "export const title = 'Acme Desk'\nexport const home = '/me'\n"
    )
    copy.commit('the app')
    kit.release('1.0.1', {
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/start'\n",
      'docs/upgrades/1.0.1.md': note(
        '- Point `home` at your page again. <!-- applies: edited apps/web/src/home.ts; resolve: take-kit -->'
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.changedByApp).toEqual([])
    expect(copy.read('apps/web/src/home.ts')).toBe(
      "export const title = 'Acme Desk'\nexport const home = '/start'\n"
    )
    expect(
      readFileSync(
        path.join(copy.root, '.upgrade/1.0.1/released-edits/apps/web/src/home.ts'),
        'utf8'
      )
    ).toContain("home = '/me'")
    expect(portingItems(r).map((i: { takeKit?: string }) => i.takeKit)).toEqual([
      'apps/web/src/home.ts',
    ])
  })

  it('the app did not edit the file: not applicable, and the file is merged as ever', () => {
    const { kit, copy } = scene()
    const theirs = kit.read('packages/kit-alpha/src/alpha.ts').replace('alpha5 = 5', 'alpha5 = 6')
    kit.release('1.0.1', {
      'packages/kit-alpha/src/alpha.ts': theirs,
      'docs/upgrades/1.0.1.md': note(ALPHA_STEP),
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(stepsOf(r).map(s => s.state)).toEqual(['not-applicable'])
    expect(r.plan.takeKit).toEqual([])
    expect(copy.read('packages/kit-alpha/src/alpha.ts')).toBe(theirs)
    expect(existsSync(path.join(copy.root, '.upgrade/1.0.1/released-edits'))).toBe(false)
  })
})

/**
 * A step whose change a clean merge carried into the app's edited file: its done test (a `done:`
 * clause, or an `absent` condition's own) reads the tree the upgrade leaves.
 */
describe('a step done by a clean merge', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => `export const m${i + 1} = ${i + 1}\n`).join('')

  it('a clean merge that carries the step in: done by the upgrade, not an item', () => {
    const { kit, copy } = scene({ 'apps/web/src/many.ts': many(20) })
    copy.write('apps/web/src/many.ts', many(20).replace('m1 = 1', 'm1 = 100'))
    copy.commit('the app')
    kit.release('1.0.1', {
      'apps/web/src/many.ts': `${many(20)}export const header = appBuildHeader\n`,
      'docs/upgrades/1.0.1.md': note(
        [
          // absent: its own glob and regex tell the change is in.
          '- In `apps/web/src/many.ts`, add `appBuildHeader`. <!-- applies: absent apps/web/src/many.ts appBuildHeader -->',
          // edited, with a done test the merge satisfies.
          '- Add the header to `apps/web/src/many.ts`. <!-- applies: edited apps/web/src/many.ts; done: apps/web/src/many.ts header = appBuildHeader -->',
          // edited, with a done test the merge does not satisfy: still the person's.
          '- Pass `force` in `apps/web/src/many.ts`. <!-- applies: edited apps/web/src/many.ts; done: apps/web/src/many.ts force -->',
          // edited and no done test: a merged file keeps it an item, as before.
          '- Move `m1` out of `apps/web/src/many.ts`. <!-- applies: edited apps/web/src/many.ts -->',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.merged.map((m: { path: string }) => m.path)).toEqual([
      'apps/web/src/many.ts',
    ])
    expect(copy.read('apps/web/src/many.ts')).toContain('m1 = 100')
    expect(copy.read('apps/web/src/many.ts')).toContain('header = appBuildHeader')
    const steps = stepsOf(r) as (Step & { by?: string })[]
    expect(steps.map(s => [s.state, s.by])).toEqual([
      ['done', 'present'],
      ['done', 'present'],
      ['todo', undefined],
      ['todo', undefined],
    ])
    expect(portingItems(r)).toHaveLength(2)
    expect(r.plan.porting.done).toBe(2)
    expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain('(in place after the merge)')
  })

  it('a merge that does not carry the step in (a suggestion): the step stays an item', () => {
    const { kit, copy } = scene({ 'apps/web/src/many.ts': many(20) })
    // The app's edit and the release's touch the same line: no clean merge, the app's file kept.
    copy.write('apps/web/src/many.ts', many(20).replace('m20 = 20', 'm20 = 200'))
    copy.commit('the app')
    kit.release('1.0.1', {
      'apps/web/src/many.ts': many(20).replace('m20 = 20', 'm20 = appBuildHeader'),
      'docs/upgrades/1.0.1.md': note(
        '- In `apps/web/src/many.ts`, use `appBuildHeader`. <!-- applies: absent apps/web/src/many.ts appBuildHeader -->'
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.merged).toEqual([])
    expect(copy.read('apps/web/src/many.ts')).not.toContain('appBuildHeader')
    expect(stepsOf(r).map(s => s.state)).toEqual(['todo'])
    expect(portingItems(r)).toHaveLength(1)
  })
})
