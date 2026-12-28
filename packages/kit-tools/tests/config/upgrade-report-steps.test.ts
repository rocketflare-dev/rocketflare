// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * What the upgrade's report asks of a person, and nothing more: a porting note's steps that ask
 * for nothing, or only to take what the upgrade took, are left out; a step naming only files the
 * upgrade replaced whole is listed as done; a scaffold file whose only kit change is the version
 * line the app numbers itself is not listed as "changed by the app" with an empty diff; and a patch
 * that no longer applies is no refusal: its file's conflict is the first item, the note's step after;
 * and a step that only asked for the migration the upgrade generated is done. Local git only.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import {
  noteSteps,
  personStep,
  settleGeneratedSteps,
  stepPaths,
} from '../../src/upgrade/upgrade-plan.mjs'
import { type Copy, editInCopy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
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

describe('a step only a person can do, whatever files it names', () => {
  const taken = (rel: string) => rel.startsWith('apps/web/') || rel.startsWith('packages/kit-core/')

  it('a deployed system, data residency, or a step for only some apps: todo, never done', () => {
    const steps = noteSteps(
      [
        '- An app already provisioned whose data must rest in the EU moves its storage by `docs/DEPLOY.md`: see `apps/web/wrangler.toml`.',
        "- Check that the deployment's requests are placed (`apps/web/src/worker.ts`).",
        '- An app that edited `packages/kit-core/src/identity/admission.ts` resolves the merge so the check stays first.',
        '- If the app promises a region for personal data, record it beside `apps/web/src/brand.ts`.',
        '- In `apps/web/src/worker.ts`, export `fetch: withInternalDispatch(kit, app.fetch)`.',
        '- If the upgrade left `apps/web/package.json` alone, edit its `deploy:staging` script.',
        '- Add `X = ""` to `apps/web/wrangler.staging.toml`.',
      ].join('\n'),
      taken
    )
    expect(steps.map(s => s.state)).toEqual([
      'todo',
      'todo',
      'todo',
      'todo',
      'done',
      'done',
      'done',
    ])
  })

  it("reads the prose only: a path or a script name in a code span does not make a step a person's", () => {
    expect(personStep('Edit `apps/web/wrangler.staging.toml` and `deploy:staging`.')).toBe(false)
    expect(personStep('Redeploy staging after the upgrade.')).toBe(true)
  })
})

describe('the report on an upgrade', () => {
  it("writes a note's package names in the app's names: a filter that matches the app's package", () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/start'\n",
      'docs/upgrades/1.0.1.md': note(
        [
          '- In `.github/workflows/deploy.yml`, run `pnpm --filter @rocketflare/web startup` after the build, importing from `@rocketflare/kit-core/http`.',
        ].join('\n')
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    const section = md.slice(md.indexOf('## What a person must do'))
    expect(section).toContain('`pnpm --filter @acme-desk/web startup`')
    expect(section).not.toContain('@rocketflare/web')
    expect(section).toContain('`@rocketflare/kit-core/http`')
  })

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
    expect(r.plan.scaffold.merged).toEqual([])
    expect(r.plan.scaffold.suggestions).toEqual([])
    expect(r.plan.diffs.map((d: { path: string }) => d.path)).not.toContain(
      'diffs/scaffold/package.json.diff'
    )
  })

  it('a kit change to that file beyond the version line is still offered, with its diff', () => {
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
    // Both added a script after the same line: the lines conflict, so the file is merged by key,
    // each script kept, and the kit's change listed with its diff.
    expect(r.plan.scaffold.suggestions).toEqual([])
    expect(r.plan.scaffold.merged).toEqual([
      {
        path: 'package.json',
        base: '1.0.0',
        diff: 'diffs/scaffold/package.json.diff',
        byKey: true,
      },
    ])
    expect(r.plan.diffs.map((d: { path: string }) => d.path)).toContain(
      'diffs/scaffold/package.json.diff'
    )
    const written = r.plan.writes.find((w: { path: string }) => w.path === 'package.json')
    const scripts = JSON.parse(Buffer.from(written.bytes).toString('utf8')).scripts
    expect(scripts).toMatchObject({ mine: 'echo mine', lint: 'biome check' })
  })
})

describe('an edit the release makes unnecessary', () => {
  it('is not a refusal: the conflict is held first among the items, the note step after it', () => {
    const { kit, copy } = scene()
    editInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha5 = 5', 'alpha5 = 50'))
    copy.commit('edit kit-alpha')
    const alpha = kit.read('packages/kit-alpha/src/alpha.ts')
    kit.release('1.0.1', {
      'packages/kit-alpha/src/alpha.ts': alpha.replace('alpha5 = 5', 'alpha5 = option()'),
      'docs/upgrades/1.0.1.md': note(
        '- An app that edited `alpha5` in `packages/kit-alpha/src/alpha.ts` drops the edit and passes the option instead.'
      ),
    })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.refusals).toEqual([])
    const kinds = r.plan.items.map((i: { kind: string }) => i.kind)
    expect(kinds[0]).toBe('conflict')
    expect(r.plan.items[0].files).toEqual(['packages/kit-alpha/src/alpha.ts'])
    expect(kinds.indexOf('porting-note')).toBeGreaterThan(0)
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md.indexOf('## Held package files')).toBeLessThan(md.indexOf('## What a person must do'))
  })
})

describe('the steps that only ask for the generated migration', () => {
  const GEN_13 =
    "Run `pnpm db:generate` then `pnpm db:migrate`: the upgrade generates the `agent_runs.committed` column into the app's journal."
  const GEN_14 =
    'Run `pnpm db:generate` then `pnpm db:migrate`: the migration creates `tenant_departures` with its row-level security policy.'
  const CUSTOM =
    "After the table's migration, run `pnpm db:generate --custom --name backfill`, put in it the SQL below, then `pnpm db:migrate`."
  const MIGRATE_15 = "Run `pnpm db:migrate`. The upgrade generated this release's one migration."
  const todo = (text: string) => ({ text, state: 'todo', paths: [] })
  const plan = (versions: Record<string, string[]>, generated: number, prompts: string[] = []) =>
    ({
      notes: Object.entries(versions).map(([version, steps]) => ({
        version,
        steps: steps.map(todo),
      })),
      database: {
        generated: Array.from({ length: generated }, (_, i) => ({ path: `m${i}.sql` })),
        prompts,
      },
    }) as unknown as Parameters<typeof settleGeneratedSteps>[0]
  const states = (p: ReturnType<typeof plan>) =>
    p.notes.map(n => n.steps.map(s => `${s.state}${s.by ? `:${s.by}` : ''}`))

  it('marks them done across a catch-up, leaving the target release’s db:migrate and a custom migration', () => {
    const p = settleGeneratedSteps(
      plan({ '1.13.0': [GEN_13], '1.14.0': [GEN_14, CUSTOM], '1.15.0': [MIGRATE_15] }, 1)
    )
    expect(states(p)).toEqual([['done:generated'], ['done:generated', 'todo'], ['todo']])
    expect(p.porting).toMatchObject({ items: 2, done: 2 })
  })

  it('keeps the last one to do when nothing else asks for db:migrate', () => {
    const p = settleGeneratedSteps(plan({ '1.13.0': [GEN_13], '1.14.0': [GEN_14] }, 1))
    expect(states(p)).toEqual([['done:generated'], ['todo']])
  })

  it('leaves them all when no migration was generated, or drizzle-kit stopped to ask', () => {
    const steps = { '1.13.0': [GEN_13], '1.15.0': [MIGRATE_15] }
    expect(states(settleGeneratedSteps(plan(steps, 0)))).toEqual([['todo'], ['todo']])
    expect(states(settleGeneratedSteps(plan(steps, 1, ['a question'])))).toEqual([
      ['todo'],
      ['todo'],
    ])
  })

  it('marks a step done whose SQL the upgrade appended to the migration, and no other', () => {
    const DATES =
      "An app with documents already stored: copy the `UPDATE` at the end of the kit's `apps/web/migrations/0088_kit-document-dates.sql` into the generated migration."
    const steps = { '1.25.0': [DATES, CUSTOM], '1.26.0': [DATES] }
    const filled = plan(steps, 1)
    Object.assign(filled.database.generated[0] as object, {
      dataSteps: ['documents-written-when-added'],
    })
    expect(states(settleGeneratedSteps(filled))).toEqual([['done:data-step', 'todo'], ['todo']])
    expect(filled.porting).toMatchObject({ items: 2, done: 1 })
    // An app that had the column generated no such statement: the step stays a person's to read.
    expect(states(settleGeneratedSteps(plan(steps, 1)))).toEqual([['todo', 'todo'], ['todo']])
  })
})
