// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * Scaffold the app changed is merged three ways (`upgrade-plan.mjs` `planScaffold`): the base
 * release rendered into the app's names, the app's file, the target rendered. A clean merge that
 * `mergeBreaks` passes is written (`scaffold.merged`, its kit diff beside the report, never
 * formatted after); a conflict, or a clean merge that repeats a name, keeps the app's file with no
 * marker and offers the kit's change as a suggestion (`suggestions/<path>.{diff,conflict}`, item
 * `scaffold-suggestion`). A file the app owns is never written. Local git only.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { testTiers, writtenFormEdits } from '../../src/gate/test-tiers.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const lines = (...xs: string[]) => `${xs.join('\n')}\n`

/** A kit with `files` at 1.0.0, a copy born there and changed by `edit`, then 1.0.1 released. */
function scene(
  files: Record<string, string>,
  edit: (copy: Copy) => void,
  release: (kit: Kit) => Record<string, string | null>
): { kit: Kit; copy: Copy } {
  const kit = kitRepo(files)
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  edit(copy)
  copy.commit('the app')
  kit.release('1.0.1', release(kit))
  return { kit, copy }
}

const report = (copy: Copy, rel: string) =>
  readFileSync(path.join(copy.root, '.upgrade/1.0.1', rel), 'utf8')
const paths = (xs: { path: string }[]) => xs.map(x => x.path)
const kinds = (items: { kind: string; files: string[] }[], file: string) =>
  items.filter(i => i.files.includes(file)).map(i => i.kind)

const MULTI = 'apps/web/src/multi.ts'
const MULTI_TEXT = lines(
  "export const name = 'Rocketflare'",
  'export const a = 1',
  'export const b = 2',
  'export const c = 3',
  'export const d = 4'
)

describe('a scaffold file the app changed', () => {
  it('merges cleanly: the merge written, its kit diff listed, never formatted, no item', () => {
    const { copy } = scene(
      { [MULTI]: MULTI_TEXT },
      c => c.write(MULTI, c.read(MULTI).replace('a = 1', 'a = 10')),
      k => ({ [MULTI]: k.read(MULTI).replace('d = 4', 'd = 40') })
    )
    const planned = upgrade(copy, ['--to', '1.0.1'])
    expect(planned.exitCode, planned.out).toBe(0)
    expect(planned.plan.scaffold.merged).toEqual([
      { path: MULTI, base: '1.0.0', diff: `diffs/scaffold/${MULTI}.diff` },
    ])
    expect(planned.plan.scaffold.suggestions).toEqual([])
    expect(kinds(planned.plan.items, MULTI)).toEqual([])
    const format = planned.plan.commands.find((c: { id: string }) => c.id === 'format')
    expect(format?.files ?? []).not.toContain(MULTI)
    expect(planned.out).toContain('1 merged with the app’s edits; left alone')

    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(MULTI)).toBe(
      lines(
        "export const name = 'Acme Desk'",
        'export const a = 10',
        'export const b = 2',
        'export const c = 3',
        'export const d = 40'
      )
    )
    // The kit's change, in the app's names, beside the report; and the report lists the file.
    expect(report(copy, `diffs/scaffold/${MULTI}.diff`)).toContain('+export const d = 40')
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain("## Scaffold files merged with the app's edits")
    expect(md).toContain(`- \`${MULTI}\`: the kit's change is`)
  })

  it('conflicts: the app’s file untouched and unmarked, the change a suggestion', () => {
    const { copy } = scene(
      { [MULTI]: MULTI_TEXT },
      c => c.write(MULTI, c.read(MULTI).replace('b = 2', 'b = 20')),
      k => ({ [MULTI]: k.read(MULTI).replace('b = 2', 'b = 200') })
    )
    const before = copy.read(MULTI)
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(MULTI)).toBe(before)
    expect(r.plan.writes.map((w: { path: string }) => w.path)).not.toContain(MULTI)
    expect(r.plan.scaffold.merged).toEqual([])
    const item = r.plan.items.find((i: { kind: string }) => i.kind === 'scaffold-suggestion')
    expect(item).toMatchObject({
      files: [MULTI],
      base: '1.0.0',
      diff: `suggestions/${MULTI}.diff`,
      conflict: `suggestions/${MULTI}.conflict`,
    })
    expect(item.why).toContain('both changed the same lines')
    expect(report(copy, `suggestions/${MULTI}.diff`)).toContain('+export const b = 200')
    const merge = report(copy, `suggestions/${MULTI}.conflict`)
    expect(merge).toContain('<<<<<<< this app\nexport const b = 20\n')
    expect(merge).toContain('>>>>>>> release 1.0.1')
    // kit:verify never sees a scaffold suggestion: nothing was marked.
    expect(JSON.parse(copy.read('.upgrade/1.0.1/state.json')).conflicted).toEqual([])
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain("## Scaffold suggestions: the app's file kept")
  })

  it('a kit skill the app edited: merged, and a conflict keeps the why that names its home', () => {
    const SKILL = '.claude/skills/rf-x/SKILL.md'
    const text = lines('# rf-x', '', 'Step one.', '', 'Step two.', '', 'Step three.')
    const { copy } = scene(
      { [SKILL]: text },
      c => c.write(SKILL, c.read(SKILL).replace('Step two.', 'Step two, our way.')),
      k => ({ [SKILL]: k.read(SKILL).replace('Step two.', 'Step two, the new way.') })
    )
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.scaffold.suggestions)).toEqual([SKILL])
    expect(r.plan.scaffold.suggestions[0].why).toContain("move the app's lines to")
  })
})

describe('what is never merged', () => {
  it("an app-owned file and the app's guidance: the app's, with the kit's diff", () => {
    const OWNED = 'apps/web/src/app.ts'
    const GUIDE = 'CLAUDE.md'
    const { copy } = scene(
      { [OWNED]: MULTI_TEXT, [GUIDE]: lines('# Guide', '', 'One.', '', 'Two.', '', 'Three.') },
      c => {
        c.write(OWNED, c.read(OWNED).replace('a = 1', 'a = 10'))
        c.write(GUIDE, c.read(GUIDE).replace('One.', 'Our one.'))
      },
      k => {
        const m = JSON.parse(k.read('.rocketflare.json'))
        m.guidance = { kit: [], app: [GUIDE] }
        return {
          '.rocketflare.json': json(m),
          [OWNED]: k.read(OWNED).replace('d = 4', 'd = 40'),
          [GUIDE]: k.read(GUIDE).replace('Three.', 'Three, new.'),
        }
      }
    )
    const owned = copy.read(OWNED)
    const guide = copy.read(GUIDE)
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(OWNED)).toBe(owned)
    expect(copy.read(GUIDE)).toBe(guide)
    expect(r.plan.scaffold.merged).toEqual([])
    expect(r.plan.scaffold.suggestions).toEqual([])
    expect(paths(r.plan.scaffold.ownSinceBirth).sort()).toEqual([GUIDE, OWNED].sort())
  })
})

describe('files the rename wrote', () => {
  it('the root package.json: the app’s version in both renders, so its version line never conflicts', () => {
    const pkg = {
      name: 'rocketflare',
      version: '1.0.0',
      private: true,
      description: 'The kit',
      scripts: { gate: 'echo gate' },
      engines: { node: '>=24' },
    }
    const { copy } = scene(
      { 'package.json': json(pkg) },
      c => {
        const mine = JSON.parse(c.read('package.json'))
        mine.version = '0.2.0'
        mine.description = 'Our desk'
        c.write('package.json', json(mine))
      },
      () => ({ 'package.json': json({ ...pkg, version: '1.0.1', engines: { node: '>=26' } }) })
    )
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.scaffold.merged)).toEqual(['package.json'])
    const after = JSON.parse(copy.read('package.json'))
    expect(after).toMatchObject({
      version: '0.2.0',
      description: 'Our desk',
      engines: { node: '>=26' },
    })
  })

  it("brand.ts, which the render does not give: merged around the app's brand", () => {
    const BRAND = 'apps/web/src/brand.ts'
    const { copy } = scene(
      {
        [BRAND]: lines(
          "export const brand = 'Rocketflare'",
          "export const tone = 'warm'",
          'export const radius = 4',
          'export const shade = 1'
        ),
      },
      // What the rename's brand step writes: not the base release rendered.
      c => c.write(BRAND, c.read(BRAND).replace("tone = 'warm'", "tone = 'teal'")),
      k => ({ [BRAND]: k.read(BRAND).replace('shade = 1', 'shade = 2') })
    )
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.scaffold.merged)).toEqual([BRAND])
    expect(copy.read(BRAND)).toContain("tone = 'teal'")
    expect(copy.read(BRAND)).toContain('shade = 2')
    expect(copy.read(BRAND)).toContain("brand = 'Acme Desk'")
  })
})

describe('a tiers file', () => {
  it("merges the compared forms, then takes the tool's entries for the target's packages", () => {
    const biome = lines(
      '{',
      '  "files": {',
      '    "includes": ["**/*.ts"]',
      '  },',
      '  "formatter": {',
      '    "lineWidth": 100',
      '  },',
      '  "javascript": {',
      '    "formatter": {',
      '      "quoteStyle": "single"',
      '    }',
      '  },',
      '  "linter": {',
      '    "enabled": false',
      '  }',
      '}'
    )
    const { copy } = scene(
      { 'biome.json': biome },
      c =>
        c.write(
          'biome.json',
          c
            .read('biome.json')
            .replace('"single"', '"double"')
            // An entry the test tiers wrote for the app (not the app's edit): compared away.
            .replace('"!packages/kit-tools"', '"!packages/kit-tools", "!packages/plugin-gone"')
        ),
      k => ({
        'biome.json': k.read('biome.json').replace('"enabled": false', '"enabled": true'),
        'packages/kit-gamma/package.json':
          '{ "name": "@rocketflare/kit-gamma", "version": "1.0.1" }\n',
        'packages/kit-gamma/src/index.ts': 'export const g = 1\n',
      })
    )
    expect(copy.read('biome.json')).toContain('"!packages/kit-alpha"')
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.scaffold.merged)).toEqual(['biome.json'])
    const after = JSON.parse(copy.read('biome.json'))
    expect(after.javascript.formatter.quoteStyle).toBe('double')
    expect(after.linter.enabled).toBe(true)
    expect(after.files.includes).toEqual(
      expect.arrayContaining(['**/*.ts', '!packages/kit-alpha', '!packages/kit-gamma'])
    )
  })
})

describe('the tiers files the upgrade leaves', () => {
  it("an app's own plugin package: its includes stay, no form written that the tool would undo", () => {
    const TSCONFIG = 'apps/web/tsconfig.json'
    const { copy } = scene(
      {
        'biome.json': json({ files: { includes: ['**/*.ts'] } }),
        [TSCONFIG]: json({ include: ['src/**/*'] }),
      },
      c => {
        // The app's own plugin package (no release, no installed surface), its tests named in
        // the web tsconfig by the tool.
        c.write('packages/plugin-mine/package.json', json({ name: '@acme-desk/plugin-mine' }))
        c.write('packages/plugin-mine/tests/config/mine.test.ts', 'export {}\n')
        const tiers = testTiers(c.root, { manifest: { app: {} }, env: {} })
        for (const e of writtenFormEdits(c.root, tiers)) c.write(e.file, e.text)
      },
      k => ({ 'apps/web/src/home.ts': `${k.read('apps/web/src/home.ts')}export const x = 1\n` })
    )
    const before = { tsconfig: copy.read(TSCONFIG), biome: copy.read('biome.json') }
    expect(before.tsconfig).toContain('packages/plugin-mine/tests/config/**/*')
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.regenerated)).toEqual([])
    expect(copy.read(TSCONFIG)).toBe(before.tsconfig)
    expect(copy.read('biome.json')).toBe(before.biome)
  })

  it('a package folder the app removed: Biome is not made to skip it', () => {
    const { copy } = scene(
      { 'biome.json': json({ files: { includes: ['**/*.ts'] } }) },
      c => {
        rmSync(path.join(c.root, 'packages/kit-beta'), { recursive: true, force: true })
        const tiers = testTiers(c.root, { manifest: { app: {} }, env: {} })
        for (const e of writtenFormEdits(c.root, tiers)) c.write(e.file, e.text)
      },
      k => ({ 'apps/web/src/home.ts': `${k.read('apps/web/src/home.ts')}export const x = 1\n` })
    )
    const before = copy.read('biome.json')
    expect(before).not.toContain('!packages/kit-beta')
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.regenerated)).toEqual([])
    expect(copy.read('biome.json')).toBe(before)
  })
})

describe('files that run code', () => {
  it('a merged .claude/settings.json is listed: the merge runs from now on', () => {
    const SETTINGS = '.claude/settings.json'
    const settings = lines(
      '{',
      '  "permissions": {',
      '    "allow": []',
      '  },',
      '  "env": {',
      '    "A": "1"',
      '  },',
      '  "hooks": {',
      '    "SessionStart": []',
      '  }',
      '}'
    )
    const { copy } = scene(
      { [SETTINGS]: settings },
      c => c.write(SETTINGS, c.read(SETTINGS).replace('"allow": []', '"allow": ["Bash(ls)"]')),
      k => ({
        [SETTINGS]: k.read(SETTINGS).replace('"SessionStart": []', '"SessionStart": ["x"]'),
      })
    )
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.scaffold.merged)).toEqual([SETTINGS])
    expect(r.plan.runsCode.find((e: { path: string }) => e.path === SETTINGS)).toMatchObject({
      rule: 'claude-settings',
      change: 'merged',
      scaffold: 'merged',
      diff: `diffs/scaffold/${SETTINGS}.diff`,
    })
    expect(r.out).toContain(`- \`${SETTINGS}\`: merged with the app's edits`)
  })
})

describe('a clean merge that breaks a data file is a suggestion', () => {
  it('TOML: a key both sides added to one table, in different places', () => {
    const TOML = 'apps/web/wrangler.toml'
    const { copy } = scene(
      {
        [TOML]: lines(
          'name = "rocketflare"',
          '',
          '[vars]',
          'A = "1"',
          'C = "3"',
          'D = "4"',
          '',
          '[build]',
          'command = "make"'
        ),
      },
      c => c.write(TOML, c.read(TOML).replace('D = "4"\n', 'D = "4"\nB = "2"\n')),
      k => ({ [TOML]: k.read(TOML).replace('[vars]\n', '[vars]\nB = "9"\n') })
    )
    const before = copy.read(TOML)
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(TOML)).toBe(before)
    expect(paths(r.plan.scaffold.suggestions)).toEqual([TOML])
    expect(r.plan.scaffold.suggestions[0].why).toContain('repeats B 2 times')
    expect(r.plan.scaffold.suggestions[0].why).toContain('the table `[vars]`')
    expect(existsSync(path.join(copy.root, '.upgrade/1.0.1/suggestions', `${TOML}.conflict`))).toBe(
      true
    )
  })

  it('JSON: a key both sides added to one object, in different places', () => {
    const DATA = 'apps/web/data.json'
    const { copy } = scene(
      { [DATA]: lines('{', '  "a": 1,', '  "c": 3,', '  "d": 4,', '  "e": 5', '}') },
      c => c.write(DATA, c.read(DATA).replace('"e": 5\n', '"e": 5,\n  "b": 2\n')),
      k => ({ [DATA]: k.read(DATA).replace('{\n', '{\n  "b": 9,\n') })
    )
    const before = copy.read(DATA)
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(DATA)).toBe(before)
    expect(paths(r.plan.scaffold.suggestions)).toEqual([DATA])
    expect(r.plan.scaffold.suggestions[0].why).toContain('repeats b 2 times')
  })
})

/**
 * A `package.json` whose lines do not merge (an app that keeps its scripts sorted) is merged by
 * key: the kit's one changed script goes in, the app's order and its own scripts stay.
 */
describe('a package.json the app keeps sorted', () => {
  const KIT_PKG = {
    name: 'rocketflare',
    version: '1.0.0',
    private: true,
    scripts: {
      dev: 'node dev.mjs',
      cli: 'pnpm --filter @rocketflare/cli exec tsx src/cli.ts',
      gate: 'echo gate',
      test: 'node test.mjs',
    },
  }
  const sortedPkg = (copy: Copy, edit: (scripts: Record<string, string>) => void = () => {}) => {
    const pkg = JSON.parse(copy.read('package.json'))
    edit(pkg.scripts)
    pkg.scripts = Object.fromEntries(
      Object.entries(pkg.scripts as Record<string, string>).sort(([a], [b]) => (a < b ? -1 : 1))
    )
    copy.write('package.json', json(pkg))
  }
  const NEW_CLI = 'pnpm --dir apps/cli exec tsx src/cli.ts'
  const note = (howToApply: string) =>
    `---\nversion: 1.0.1\nprevious: 1.0.0\ndate: 2026-12-17\nbreaking: false\nmigrations: []\nareas: []\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: false\n---\n\n## What changed\n\nx\n\n## How to apply\n\n${howToApply}\n\n## Conflicts to expect\n\nNone.\n\n## Verify\n\n1. \`pnpm gate\` passes.\n`
  const CLI_STEP =
    '- Make the root `package.json` `cli` script `pnpm --dir apps/cli exec tsx src/cli.ts`. <!-- applies: always; done: package.json "cli": "pnpm --dir apps/cli exec tsx src/cli\\.ts" -->'

  it('takes the kit’s changed, new and removed scripts by key: written, its step done by the merge', () => {
    const { copy } = scene(
      { 'package.json': json(KIT_PKG) },
      c => sortedPkg(c, s => Object.assign(s, { mine: 'echo mine' })),
      k => {
        const pkg = JSON.parse(k.read('package.json'))
        pkg.scripts.cli = NEW_CLI
        pkg.scripts.lint = 'biome check'
        delete pkg.scripts.test
        return { 'package.json': json(pkg), 'docs/upgrades/1.0.1.md': note(CLI_STEP) }
      }
    )
    const before = copy.read('package.json')
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.scaffold.merged)).toEqual(['package.json'])
    expect(r.plan.scaffold.suggestions).toEqual([])
    expect(kinds(r.plan.items, 'package.json')).toEqual([])
    // The app's text with only those keys edited: its order kept, the new script in sorted place.
    expect(copy.read('package.json')).toBe(
      before
        .replace('pnpm --filter @acme-desk/cli exec tsx src/cli.ts', NEW_CLI)
        .replace(
          '    "gate": "echo gate",\n',
          '    "gate": "echo gate",\n    "lint": "biome check",\n'
        )
        .replace(',\n    "test": "node test.mjs"', '')
    )
    // The step is done by the merge, and the report says so.
    const steps = r.plan.notes[0].steps
    expect(
      steps.map((s: { state: string; by?: string; how?: string }) => [s.state, s.by, s.how])
    ).toEqual([['done', 'present', 'merged']])
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain('(in place after the merge)')
    expect(md).toContain('(merged by key: the lines did not merge)')
    // The files that run code still show each changed command.
    expect(r.plan.runsCode.find((e: { path: string }) => e.path === 'package.json')).toMatchObject({
      change: 'merged',
      scripts: expect.arrayContaining([
        { script: 'cli', from: 'pnpm --filter @acme-desk/cli exec tsx src/cli.ts', to: NEW_CLI },
      ]),
    })
  })

  it('keeps a script the app changed and the kit did not', () => {
    const { copy } = scene(
      { 'package.json': json(KIT_PKG) },
      c => sortedPkg(c, s => Object.assign(s, { test: 'node test.mjs --ours' })),
      k => {
        const pkg = JSON.parse(k.read('package.json'))
        pkg.scripts.cli = NEW_CLI
        return { 'package.json': json(pkg) }
      }
    )
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(JSON.parse(copy.read('package.json')).scripts).toMatchObject({
      cli: NEW_CLI,
      test: 'node test.mjs --ours',
    })
  })

  it('both changed one script: the rest merged, a suggestion for that key alone', () => {
    const { copy } = scene(
      { 'package.json': json(KIT_PKG) },
      c => sortedPkg(c, s => Object.assign(s, { cli: 'node our-cli.mjs' })),
      k => {
        const pkg = JSON.parse(k.read('package.json'))
        pkg.scripts.cli = NEW_CLI
        pkg.scripts.gate = 'node gate.mjs'
        return { 'package.json': json(pkg), 'docs/upgrades/1.0.1.md': note(CLI_STEP) }
      }
    )
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(JSON.parse(copy.read('package.json')).scripts).toMatchObject({
      cli: 'node our-cli.mjs',
      gate: 'node gate.mjs',
    })
    expect(paths(r.plan.scaffold.merged)).toEqual(['package.json'])
    const item = r.plan.items.find((i: { kind: string }) => i.kind === 'scaffold-suggestion')
    expect(item).toMatchObject({
      files: ['package.json'],
      keys: ['scripts.cli'],
      conflict: 'suggestions/package.json.conflict',
    })
    expect(item.why).toContain(
      "the upgrade wrote the file merged by key, with the app's value kept for `scripts.cli`"
    )
    expect(report(copy, 'suggestions/package.json.conflict')).toBe(
      `package.json: scripts.cli\n<<<<<<< this app\n"node our-cli.mjs"\n=======\n"${NEW_CLI}"\n>>>>>>> release 1.0.1\n`
    )
    // The step's change is not in: an item still.
    expect(r.plan.notes[0].steps.map((s: { state: string }) => s.state)).toEqual(['todo'])
    // Listed once among the files that run code: merged.
    expect(r.plan.runsCode.filter((e: { path: string }) => e.path === 'package.json')).toHaveLength(
      1
    )
  })

  it('a step whose file the upgrade replaced: done by the upgrade, never "after the merge"', () => {
    const { copy } = scene(
      { 'package.json': json(KIT_PKG) },
      () => {},
      k => {
        const pkg = JSON.parse(k.read('package.json'))
        pkg.scripts.cli = NEW_CLI
        return { 'package.json': json(pkg), 'docs/upgrades/1.0.1.md': note(CLI_STEP) }
      }
    )
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.scaffold.replaced)).toContain('package.json')
    const [step] = r.plan.notes[0].steps
    expect(step.state).toBe('done')
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    // `package.json` is no path a step names (no folder): its done test settles it.
    expect([step.by, step.how]).toEqual(['present', 'replaced'])
    expect(md).not.toContain('(in place after the merge)')
    expect(md).toContain("(done by the upgrade: it replaced the file with the release's)")
  })
})
