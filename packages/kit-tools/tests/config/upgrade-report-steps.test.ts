/**
 * What the upgrade's report asks of a person, and nothing more: a porting note's steps that ask
 * for nothing, or only to take what the upgrade took, are left out; a step naming only files the
 * upgrade replaced whole is listed as done; a scaffold file whose only kit change is the version
 * line the app numbers itself is not listed as "changed by the app" with an empty diff; and a patch
 * that no longer applies points at the porting note that names it, giving the patch back first.
 * Local git only.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { noteSteps, stepPaths } from '../../src/upgrade/upgrade-plan.mjs'
import { type Copy, type Kit, kitRepo, patchInCopy, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function scene(): { kit: Kit; copy: Copy } {
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  return { kit, copy }
}

const note = (howToApply: string) =>
  `---\nversion: 1.0.1\nprevious: 1.0.0\ndate: 2026-12-05\nbreaking: false\nmigrations: []\nareas: []\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: true\n---\n\n## What changed\n\nx\n\n## How to apply\n\n${howToApply}\n\n## Conflicts to expect\n\nNone.\n\n## Verify\n\n1. \`pnpm gate\` passes.\n`

describe('the steps of a porting note', () => {
  const taken = (rel: string) =>
    ['apps/web/src/home.ts', 'apps/web/src/fresh.ts'].includes(rel) ||
    rel.startsWith('packages/kit-alpha')

  it('names the paths a step names: code spans with a slash, braces expanded, no globs', () => {
    expect(
      stepPaths(
        'Take `apps/web/src/{home,fresh}.ts`, `.claude/rules/kit/db.md:12`, not `src/**/*.ts`, `@rocketflare/kit-core/x` or `c.env.X`.'
      )
    ).toEqual(['apps/web/src/home.ts', 'apps/web/src/fresh.ts', '.claude/rules/kit/db.md'])
  })

  it('none: asks for nothing, or only to take what was taken; done: names only taken files', () => {
    const steps = noteSteps(
      [
        '1. Take the kit packages (`packages/kit-alpha`).',
        '2. Nothing is required: an app that sets no option sees no change.',
        '3. Nothing to do here. Run `pnpm plugin check` after the upgrade.',
        '4. `apps/web/src/home.ts`: pass `home` to the router.',
        '5. `apps/web/src/brand.ts`: set the tone.',
        '6. Take `apps/web/src/{home,fresh}.ts` unless the app edited one;',
        '   then carry the change by hand.',
        '7. Run `pnpm db:migrate`.',
      ].join('\n'),
      taken
    )
    expect(steps.map(s => s.state)).toEqual([
      'none',
      'none',
      'todo',
      'done',
      'todo',
      'none',
      'todo',
    ])
    expect(steps[5]?.text).toContain('then carry the change by hand.')
  })
})

describe('the report on an upgrade', () => {
  it('drops the no-action steps, lists the done ones apart, and numbers only what is left', () => {
    const { kit, copy } = scene()
    copy.write(
      'apps/web/src/brand.ts',
      "export const brand = 'Acme Desk'\nexport const tone = 'mine'\n"
    )
    copy.commit('the app')
    kit.release('1.0.1', {
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/start'\n",
      'apps/web/src/brand.ts': "export const brand = 'Rocketflare'\nexport const tone = 'cool'\n",
      'packages/kit-alpha/src/beta.ts': "export const beta = 'two'\n",
      'docs/upgrades/1.0.1.md': note(
        [
          '- Take the kit packages (`packages/kit-alpha`).',
          '- Nothing is required: the option is off by default.',
          '- `apps/web/src/home.ts`: point `home` at `/start`.',
          '- `apps/web/src/brand.ts`: set `tone` to the new default.',
          '- Run `pnpm db:migrate`.',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.notes[0].steps.map((s: { state: string }) => s.state)).toEqual([
      'none',
      'none',
      'done',
      'todo',
      'todo',
    ])
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    const section = md.slice(md.indexOf('## What a person must do'))
    expect(section).toContain('1. `apps/web/src/brand.ts`: set `tone` to the new default.')
    expect(section).toContain('2. Run `pnpm db:migrate`.')
    expect(section).toContain('Done by this upgrade')
    expect(section).toContain('- `apps/web/src/home.ts`: point `home` at `/start`.')
    expect(section).toContain('Left out: 2 steps')
    expect(section).not.toContain('Take the kit packages')
    expect(section).not.toContain('Nothing is required')
  })

  it('a file the app changed whose only kit change is the version line is not listed', () => {
    const { kit, copy } = scene()
    const pkg = JSON.parse(copy.read('package.json'))
    pkg.scripts.mine = 'echo mine'
    copy.write('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
    copy.commit('the app adds a script')
    const kitPkg = JSON.parse(kit.read('package.json'))
    kitPkg.version = '1.0.1'
    kit.release('1.0.1', { 'package.json': `${JSON.stringify(kitPkg, null, 2)}\n` })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.changedByApp).toEqual([])
    expect(r.plan.diffs.map((d: { path: string }) => d.path)).not.toContain(
      'diffs/scaffold/package.json.diff'
    )
  })

  it('a kit change to that file beyond the version line is still listed, with its diff', () => {
    const { kit, copy } = scene()
    const pkg = JSON.parse(copy.read('package.json'))
    pkg.scripts.mine = 'echo mine'
    copy.write('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
    copy.commit('the app adds a script')
    const kitPkg = JSON.parse(kit.read('package.json'))
    kitPkg.version = '1.0.1'
    kitPkg.scripts.lint = 'biome check'
    kit.release('1.0.1', { 'package.json': `${JSON.stringify(kitPkg, null, 2)}\n` })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.plan.scaffold.changedByApp.map((f: { path: string }) => f.path)).toEqual([
      'package.json',
    ])
  })
})

describe('a patch the release makes unnecessary', () => {
  it('the refusal names the porting note that names the patch, and giving it back comes first', () => {
    const { kit, copy } = scene()
    patchInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha5 = 5', 'alpha5 = 50'))
    copy.commit('patch kit-alpha')
    const alpha = kit.read('packages/kit-alpha/src/alpha.ts')
    kit.release('1.0.1', {
      'packages/kit-alpha/src/alpha.ts': alpha.replace('alpha5 = 5', 'alpha5 = option()'),
      'docs/upgrades/1.0.1.md': note(
        '- An app that carries `patches/kit-alpha.patch` for `alpha5` drops it (`pnpm kit:own kit-alpha release --discard`) and passes the option instead.'
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode).toBe(1)
    const refusal = r.plan.refusals[0]
    expect(refusal.notes).toEqual(['docs/upgrades/1.0.1.md'])
    expect(refusal.ways[0]).toMatch(/^pnpm kit:own kit-alpha release --discard --apply/)
    expect(r.out).toContain(
      "release 1.0.1's porting note docs/upgrades/1.0.1.md names this patch: the release may make it unnecessary"
    )
    expect(r.out.indexOf('release --discard --apply')).toBeLessThan(
      r.out.indexOf('pnpm kit:own kit-alpha release --apply')
    )
  })

  it('a note that does not name the patch changes nothing in the refusal', () => {
    const { kit, copy } = scene()
    patchInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha5 = 5', 'alpha5 = 50'))
    copy.commit('patch kit-alpha')
    const alpha = kit.read('packages/kit-alpha/src/alpha.ts')
    kit.release('1.0.1', {
      'packages/kit-alpha/src/alpha.ts': alpha.replace('alpha5 = 5', 'alpha5 = option()'),
      'docs/upgrades/1.0.1.md': note('- Run `pnpm db:migrate`.'),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode).toBe(1)
    expect(r.plan.refusals[0].notes).toBeUndefined()
    expect(r.plan.refusals[0].ways[0]).toMatch(/^pnpm kit:own kit-alpha release --apply/)
  })
})
