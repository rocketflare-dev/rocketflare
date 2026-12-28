// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * Porting-note steps the upgrade makes itself in files it otherwise leaves to the app
 * (`anchored-edits.mjs`): 1.3.0's `/__internal` patterns in both tomls' `run_worker_first`, and
 * 1.4.0's `createKitAiUnit(appPrompts)` in an app-owned `src/kit.ts`. Made only where the anchor
 * lines are the kit's; listed as done; a person's step where the app's lines differ. The fixtures
 * are the kit's own files at 1.2.1 and 1.5.0 (`fixtures/app-<version>/`). Local git only.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  featuresDisabledVar,
  integrationsConfigSlice,
  kitAiAppPrompts,
  kitIntegrationsUnit,
  ownSearchPage,
  ownTenantScopeMode,
  testkitIntegrationsAlias,
  workerFirstInternal,
} from '../../src/upgrade/anchored-edits.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const FIXTURES = path.join(import.meta.dirname, 'fixtures')
const at = (version: string, file: string) =>
  readFileSync(path.join(FIXTURES, `app-${version}`, file), 'utf8')

const TOML = 'apps/web/wrangler.toml'
const STAGING = 'apps/web/wrangler.staging.toml'
const KIT_TS = 'apps/web/src/kit.ts'
const APP_PROMPTS = 'apps/web/src/app-prompts.ts'

const files = (version: string) => ({
  [TOML]: at(version, 'wrangler.toml'),
  [STAGING]: at(version, 'wrangler.staging.toml'),
  [KIT_TS]: at(version, 'kit.ts.txt'),
})

const note = (version: string, previous: string, steps: string[]) =>
  `---\nversion: ${version}\nprevious: ${previous}\ndate: 2026-12-05\nbreaking: false\nmigrations: []\nareas: []\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: true\n---\n\n## What changed\n\nx\n\n## How to apply\n\n${steps.join('\n')}\n\n## Conflicts to expect\n\nNone.\n\n## Verify\n\n1. \`pnpm gate\` passes.\n`

// The two steps as the released notes word them.
const STEP_130 =
  '21. In both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, add `"/__internal"` and `"/__internal/*"` to `[assets] run_worker_first`. An app whose `run_worker_first` is `["/*", "!/assets/*", "!/site-assets/*"]` (a plugin serving public sites) already sends the path to the Worker: leave it.'
const STEP_140 = [
  '8. Add `apps/web/src/app-prompts.ts`, taken from the kit: `export const appPrompts: AppPrompts = {}`. The upgrade adds it to an app without one.',
  "9. In `apps/web/src/kit.ts`, import `createKitAiUnit` from `@rocketflare/kit-ai/unit` instead of `kitAiUnit`, import `appPrompts` from `./app-prompts`, and replace `kitAiUnit` in the kit's unit list with `createKitAiUnit(appPrompts)`.",
]

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

/** A kit at 1.2.1 with the real tomls and kit.ts, a copy born there, and 1.5.0 released. */
function scene(editApp: (copy: Copy) => void): { kit: Kit; copy: Copy } {
  const kit = kitRepo(files('1.2.1'))
  kit.release('1.2.1')
  const copy = renamedCopy(kit, '1.2.1')
  made.push(copy, kit)
  editApp(copy)
  copy.commit('the app')
  kit.release('1.5.0', {
    ...files('1.5.0'),
    [APP_PROMPTS]: at('1.5.0', 'app-prompts.ts.txt'),
    'docs/upgrades/1.3.0.md': note('1.3.0', '1.2.1', [STEP_130]),
    'docs/upgrades/1.4.0.md': note('1.4.0', '1.3.0', STEP_140),
  })
  return { kit, copy }
}

/** What a real app does to these files: its own ids in the tomls, its own domain in kit.ts. */
function realApp(copy: Copy) {
  for (const toml of [TOML, STAGING]) {
    copy.write(toml, `${copy.read(toml)}\n[[kv_namespaces]]\nbinding = "APP_KV"\nid = "0123abcd"\n`)
  }
  copy.write(
    KIT_TS,
    copy
      .read(KIT_TS)
      .replace(
        "import { type AppUnit, serverUnits } from './units/server'\n",
        "import { type AppUnit, serverUnits } from './units/server'\nimport { billing } from './billing'\n"
      )
  )
}

describe('the anchored edits, on the kit’s own 1.2.1 files', () => {
  it('make exactly the kit’s 1.3.0 and 1.4.0 changes, and know when they are there', () => {
    for (const toml of ['wrangler.toml', 'wrangler.staging.toml']) {
      const r = workerFirstInternal(at('1.2.1', toml))
      expect(r).toEqual({ state: 'applied', text: at('1.5.0', toml) })
      expect(workerFirstInternal(at('1.5.0', toml))).toEqual({ state: 'present' })
    }
    expect(kitAiAppPrompts(at('1.2.1', 'kit.ts.txt'), { appPrompts: true })).toEqual({
      state: 'applied',
      text: at('1.5.0', 'kit.ts.txt'),
    })
    expect(kitAiAppPrompts(at('1.5.0', 'kit.ts.txt'))).toEqual({ state: 'present' })
  })

  it('leave lines that are not the kit’s alone, with why', () => {
    const toml = at('1.2.1', 'wrangler.toml')
    const sites = toml.replace(/^run_worker_first = \[[\s\S]*?^\]/m, () =>
      ['run_worker_first = [', '  "/*",', '  "!/assets/*",', '  "!/site-assets/*",', ']'].join('\n')
    )
    expect(workerFirstInternal(sites)).toMatchObject({ state: 'differs' })
    const noAnchor = toml.replace('  "/.well-known/openid-configuration/*",\n', '')
    expect(workerFirstInternal(noAnchor)).toMatchObject({ state: 'differs' })

    const kitTs = at('1.2.1', 'kit.ts.txt')
    expect(kitAiAppPrompts(kitTs, { appPrompts: false })).toMatchObject({ state: 'differs' })
    const wrapped = kitTs.replace('\n  kitAiUnit,\n', '\n  withTracing(kitAiUnit),\n')
    expect(kitAiAppPrompts(wrapped, { appPrompts: true })).toMatchObject({ state: 'differs' })
    const twice = `${kitTs}export const ai = kitAiUnit\n`
    expect(kitAiAppPrompts(twice, { appPrompts: true })).toMatchObject({ state: 'differs' })
  })
})

describe('a 1.2.1 app upgraded to 1.5.0', () => {
  it('in the kit’s shape: both steps made, listed as done, nothing left to carry by hand', () => {
    const { copy } = scene(realApp)
    const before = { toml: copy.read(TOML), kitTs: copy.read(KIT_TS) }
    const r = upgrade(copy, ['--to', '1.5.0', '--apply'])
    expect(r.exitCode, r.out).toBe(0)

    for (const toml of [TOML, STAGING]) {
      const text = copy.read(toml)
      expect(text).toContain('  "/__internal",\n  "/__internal/*",\n')
      expect(text).toContain('id = "0123abcd"')
    }
    const kitTs = copy.read(KIT_TS)
    expect(kitTs).toContain("import { createKitAiUnit } from '@rocketflare/kit-ai/unit'")
    expect(kitTs).toContain(
      "import { AGENT_PROMPTS, agentDirectory } from './api/services/agents/registry'\nimport { appPrompts } from './app-prompts'\n"
    )
    expect(kitTs).toContain('  createKitAiUnit(appPrompts),\n')
    expect(kitTs).toContain("import { billing } from './billing'")
    expect(kitTs).not.toMatch(/\bkitAiUnit\b/)
    expect(copy.exists(APP_PROMPTS)).toBe(true)
    expect(before.kitTs).not.toEqual(kitTs)
    expect(before.toml).not.toEqual(copy.read(TOML))

    const plan = r.plan
    // The tomls the app edited (its ids) merge with the release's change, which holds the step's
    // lines: the edit finds them present in the merge. kit.ts is the app's own: the edit made.
    expect(plan.scaffold.merged.map((p: { path: string }) => p.path).sort()).toEqual(
      [STAGING, TOML].sort()
    )
    expect(plan.scaffold.patched.map((p: { path: string }) => p.path)).toEqual([KIT_TS])
    const leftAlone = [...plan.scaffold.suggestions, ...plan.scaffold.ownSinceBirth].map(
      (f: { path: string }) => f.path
    )
    expect(leftAlone).not.toContain(TOML)
    expect(leftAlone).not.toContain(STAGING)
    expect(leftAlone).not.toContain(KIT_TS)
    const notes = plan.items.filter((i: { kind: string }) => i.kind === 'porting-note')
    expect(notes).toEqual([])

    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain('## Porting-note steps the upgrade made')
    const v130 = md.slice(md.indexOf('### 1.3.0'), md.indexOf('### 1.4.0'))
    expect(v130).toContain('Nothing is left for a person to do.')
    expect(v130).toMatch(/Done by this upgrade[\s\S]*"\/__internal"/)
    const v140 = md.slice(md.indexOf('### 1.4.0'))
    expect(v140).toContain('Nothing is left for a person to do.')
    expect(v140).toMatch(/Done by this upgrade[\s\S]*createKitAiUnit\(appPrompts\)/)
  })

  it('where the app’s shape differs: its file untouched, the step left to a person with why', () => {
    const { copy } = scene(c => {
      realApp(c)
      // The staging toml sends every path to the Worker (a plugin serving public sites).
      c.write(
        STAGING,
        c
          .read(STAGING)
          .replace(/^run_worker_first = \[[\s\S]*?^\]/m, () =>
            ['run_worker_first = [', '  "/*",', '  "!/assets/*",', ']'].join('\n')
          )
      )
      // kit.ts wraps the kit-ai unit.
      c.write(KIT_TS, c.read(KIT_TS).replace('\n  kitAiUnit,\n', '\n  traced(kitAiUnit),\n'))
    })
    const staging = copy.read(STAGING)
    const kitTs = copy.read(KIT_TS)
    const r = upgrade(copy, ['--to', '1.5.0', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(STAGING)).toBe(staging)
    expect(copy.read(KIT_TS)).toBe(kitTs)
    // The production toml is still the kit's shape: made.
    expect(copy.read(TOML)).toContain('  "/__internal",\n')

    const notes = r.plan.items.filter((i: { kind: string }) => i.kind === 'porting-note')
    expect(notes.map((n: { version: string }) => n.version)).toEqual(['1.3.0', '1.4.0'])
    expect(notes[0].left.join('\n')).toContain(`${STAGING}: its \`run_worker_first\``)
    expect(notes[1].left.join('\n')).toContain(KIT_TS)
    const leftAlone = r.plan.scaffold.ownSinceBirth.map((f: { path: string }) => f.path)
    expect(leftAlone).toContain(KIT_TS)
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain("Not done by the upgrade, the app's lines differ")
  })
})

describe('1.15.0’s integrations edits, on the kit’s own 1.14.0 files', () => {
  const kitTs = at('1.14.0', 'kit.ts.txt')
  const configTs = at('1.14.0', 'config.ts.txt')

  it('add the unit before kitMcpUnit and the slice before mcpConfig, each with its import', () => {
    const unit = kitIntegrationsUnit(kitTs)
    expect(unit.state).toBe('applied')
    const unitText = (unit as { text: string }).text
    expect(unitText).toContain(
      "import { kitIntegrationsUnit } from '@rocketflare/kit-integrations/unit'\nimport { kitMcpUnit }"
    )
    expect(unitText).toContain('\n  kitIntegrationsUnit,\n  kitMcpUnit,\n')
    expect(kitIntegrationsUnit(unitText)).toEqual({ state: 'present' })

    const slice = integrationsConfigSlice(configTs)
    expect(slice.state).toBe('applied')
    const sliceText = (slice as { text: string }).text
    expect(sliceText).toContain(
      "import { integrationsConfig } from '@rocketflare/kit-integrations/config'\nimport { mcpConfig }"
    )
    expect(sliceText).toMatch(/\n {2}integrationsConfig,\n {2}mcpConfig,\n/)
    expect(integrationsConfigSlice(sliceText)).toEqual({ state: 'present' })
  })

  it('leave an app’s own shape alone, with why', () => {
    const noMcp = kitTs.replace('\n  kitMcpUnit,\n', '\n')
    expect(kitIntegrationsUnit(noMcp).state).toBe('differs')
    const ownSlice = configTs.replace(
      '\n  mcpConfig,\n',
      '\n  createMcpConfig({ MCP_ENABLED_DEFAULT: true }),\n'
    )
    expect(integrationsConfigSlice(ownSlice).state).toBe('differs')
    const ownDefaults = configTs.replace(
      '\n  mcpConfig,\n',
      "\n  createIntegrationsConfig({ INTEGRATIONS_MCP_SERVERS_DEFAULT: 'any' }),\n  mcpConfig,\n"
    )
    expect(integrationsConfigSlice(ownDefaults).state).toBe('differs')
  })
})

describe('1.15.0’s FEATURES_DISABLED edit', () => {
  const DEV_VARS = 'apps/web/.dev.vars.example'
  const ENABLED = /^FEATURES_ENABLED = ""(.*)$/m
  const STEP_FD =
    '- Add `FEATURES_DISABLED = ""` to `[vars]` in both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, below `FEATURES_ENABLED`, and `FEATURES_DISABLED=` to `apps/web/.dev.vars.example`. <!-- applies: absent apps/web/wrangler.toml ^FEATURES_DISABLED\\s*= -->'
  const occurrences = (text: string) => (text.match(/^FEATURES_DISABLED\s*=/gm) ?? []).length

  it('makes exactly the kit’s toml change, whatever FEATURES_ENABLED holds, and knows when it is there', () => {
    for (const toml of ['wrangler.toml', 'wrangler.staging.toml']) {
      expect(featuresDisabledVar(at('1.14.0', toml), { path: TOML })).toEqual({
        state: 'applied',
        text: at('1.15.0', toml),
      })
      expect(featuresDisabledVar(at('1.15.0', toml))).toEqual({ state: 'present' })
      const mcp = at('1.14.0', toml).replace(ENABLED, 'FEATURES_ENABLED = "mcp"$1')
      const r = featuresDisabledVar(mcp, { path: TOML })
      expect(r.state).toBe('applied')
      const text = (r as { text: string }).text
      expect(text).toMatch(/^FEATURES_ENABLED = "mcp".*\nFEATURES_DISABLED = "" {17}# /m)
      expect(occurrences(text)).toBe(1)
    }
    const dev = featuresDisabledVar(at('1.14.0', 'dev.vars.example.txt'), { path: DEV_VARS })
    expect(dev.state).toBe('applied')
    expect((dev as { text: string }).text).toContain(
      'FEATURES_ENABLED=\n# Feature flags this machine turns OFF'
    )
    expect((dev as { text: string }).text).toMatch(/\nFEATURES_DISABLED=\n/)
    expect(featuresDisabledVar(at('1.15.0', 'dev.vars.example.txt'))).toEqual({ state: 'present' })
  })

  it('leaves a file with no FEATURES_ENABLED line, or two, alone with why', () => {
    const toml = at('1.14.0', 'wrangler.toml')
    expect(featuresDisabledVar(toml.replace(ENABLED, ''), { path: TOML }).state).toBe('differs')
    expect(featuresDisabledVar(`${toml}\nFEATURES_ENABLED = "x"\n`, { path: TOML }).state).toBe(
      'differs'
    )
  })

  it('a 1.14.0 app with its own FEATURES_ENABLED: added once in both tomls, the merged one included, the step done', () => {
    const v14 = {
      [TOML]: at('1.14.0', 'wrangler.toml'),
      [STAGING]: at('1.14.0', 'wrangler.staging.toml'),
      [DEV_VARS]: at('1.14.0', 'dev.vars.example.txt'),
    }
    const kit = kitRepo(v14)
    kit.release('1.14.0')
    const copy = renamedCopy(kit, '1.14.0')
    made.push(copy, kit)
    for (const toml of [TOML, STAGING]) {
      copy.write(
        toml,
        `${copy.read(toml)}\n[[kv_namespaces]]\nbinding = "APP_KV"\nid = "0123abcd"\n`
      )
    }
    // The production toml ships `mcp`, as 1.14 asked: the kit's added line conflicts with it.
    copy.write(TOML, copy.read(TOML).replace(ENABLED, 'FEATURES_ENABLED = "mcp"$1'))
    copy.commit('the app')
    kit.release('1.15.0', {
      [TOML]: at('1.15.0', 'wrangler.toml'),
      [STAGING]: at('1.15.0', 'wrangler.staging.toml'),
      [DEV_VARS]: at('1.15.0', 'dev.vars.example.txt'),
      'docs/upgrades/1.15.0.md': note('1.15.0', '1.14.0', [STEP_FD]),
    })
    const r = upgrade(copy, ['--to', '1.15.0', '--apply'])
    expect(r.exitCode, r.out).toBe(0)

    const toml = copy.read(TOML)
    expect(toml).toMatch(/^FEATURES_ENABLED = "mcp".*\nFEATURES_DISABLED = ""/m)
    expect(toml).toContain('id = "0123abcd"')
    for (const file of [TOML, STAGING, DEV_VARS]) expect(occurrences(copy.read(file)), file).toBe(1)
    // The staging toml merged cleanly with the kit's line: the edit found it there.
    expect(r.plan.scaffold.merged.map((f: { path: string }) => f.path)).toContain(STAGING)
    const edit = r.plan.anchoredEdits.find((e: { id: string }) => e.id === 'features-disabled-var')
    expect(edit).toMatchObject({ settled: true })
    expect(
      Object.fromEntries(edit.files.map((f: { path: string; state: string }) => [f.path, f.state]))
    ).toMatchObject({
      [TOML]: 'applied',
      [STAGING]: 'present',
    })
    // The production toml's whole kit change was the line: no suggestion is left to carry.
    expect(r.plan.scaffold.suggestions.map((f: { path: string }) => f.path)).not.toContain(TOML)
    const notes = r.plan.items.filter((i: { kind: string }) => i.kind === 'porting-note')
    expect(notes).toEqual([])
  })
})

describe('1.15.0’s @testkit integrations alias edit', () => {
  const VITEST = 'apps/web/vitest.config.ts'
  const ALIAS = /find: (\/\^@testkit[^\n]*\/),\n/
  const STEP_TA =
    "- Add `integrations` to the `@testkit` alias in the app's edited `apps/web/vitest.config.ts`, right after `integration`. <!-- applies: edited apps/web/vitest.config.ts; done: apps/web/vitest.config.ts \\|integrations\\| -->"

  it('makes the kit’s pattern change on 1.14.0’s file, and knows when it is there', () => {
    const r = testkitIntegrationsAlias(at('1.14.0', 'vitest.config.ts.txt'))
    expect(r.state).toBe('applied')
    const text = (r as { text: string }).text
    expect(text.match(ALIAS)?.[1]).toBe(at('1.15.0', 'vitest.config.ts.txt').match(ALIAS)?.[1])
    expect(testkitIntegrationsAlias(text)).toEqual({ state: 'present' })
    expect(testkitIntegrationsAlias(at('1.15.0', 'vitest.config.ts.txt'))).toEqual({
      state: 'present',
    })
  })

  it('leaves a config with no alias, or its own, alone with why', () => {
    const v14 = at('1.14.0', 'vitest.config.ts.txt')
    expect(testkitIntegrationsAlias(v14.replace(ALIAS, '')).state).toBe('differs')
    expect(
      testkitIntegrationsAlias(v14.replace('@testkit\\/(integration|', '@testkit\\/(unit|')).state
    ).toBe('differs')
  })

  it('a 1.14.0 app whose edited config is kept as a suggestion: the alias added, the step done', () => {
    const kit = kitRepo({ [VITEST]: at('1.14.0', 'vitest.config.ts.txt') })
    kit.release('1.14.0')
    const copy = renamedCopy(kit, '1.14.0')
    made.push(copy, kit)
    // The app rewrote the comment the release changes too: the merge cannot carry the release's.
    copy.write(
      VITEST,
      copy
        .read(VITEST)
        .replace('is the harness, `@testkit/unit`', 'is our harness, `@testkit/unit`')
    )
    copy.commit('the app')
    kit.release('1.15.0', {
      [VITEST]: at('1.15.0', 'vitest.config.ts.txt'),
      'docs/upgrades/1.15.0.md': note('1.15.0', '1.14.0', [STEP_TA]),
    })
    const r = upgrade(copy, ['--to', '1.15.0', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    const text = copy.read(VITEST)
    expect(text).toContain('is our harness')
    expect(text.match(ALIAS)?.[1]).toBe(at('1.15.0', 'vitest.config.ts.txt').match(ALIAS)?.[1])
    const edit = r.plan.anchoredEdits.find(
      (e: { id: string }) => e.id === 'testkit-integrations-alias'
    )
    expect(edit).toMatchObject({ settled: true })
    expect(edit.files).toEqual([expect.objectContaining({ path: VITEST, state: 'applied' })])
    expect(r.plan.items.filter((i: { kind: string }) => i.kind === 'porting-note')).toEqual([])
  })
})

describe('1.16.0’s TENANT_SCOPE_MODE line', () => {
  const OFF = 'TENANT_SCOPE_MODE = "off"              # off | enforce'
  const COMMENT =
    '# TENANT_SCOPE_MODE = "off"            # unset: enforce for "multi", off for "single"'
  const toml = (mode: string) =>
    `name = "app"\n\n[vars]\nTENANCY_MODE = "multi"\nSIGNUP_MODE = "open"\n${mode}\nDATABASE_DRIVER = "neon"\n`

  function upgraded(edit: (text: string) => string) {
    const kit = kitRepo({ [TOML]: toml(OFF), [STAGING]: toml(OFF) })
    kit.release('1.15.2')
    const copy = renamedCopy(kit, '1.15.2')
    made.push(copy, kit)
    for (const file of [TOML, STAGING]) copy.write(file, edit(copy.read(file)))
    copy.commit('the app')
    kit.release('1.16.0', {
      [TOML]: toml(COMMENT),
      [STAGING]: toml(COMMENT),
      'docs/upgrades/1.16.0.md': note('1.16.0', '1.15.2', ['1. Decide whether to turn it on.']),
    })
    const r = upgrade(copy, ['--to', '1.16.0', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    return { copy, r }
  }

  it.each([
    ['tomls the app never edited, written whole', (text: string) => text],
    ['tomls that merge cleanly', (text: string) => `${text}\n[[kv_namespaces]]\nid = "0123abcd"\n`],
  ])('stays the app’s in %s', (_, edit) => {
    const { copy, r } = upgraded(edit)
    for (const file of [TOML, STAGING]) {
      expect(copy.read(file).match(/^.*TENANT_SCOPE_MODE.*$/gm), file).toEqual([OFF])
    }
    // Turning it on is still the person's step.
    expect(r.plan.items.filter((i: { kind: string }) => i.kind === 'porting-note')).toHaveLength(1)
  })

  it('stays unset where the app had not set it', () => {
    const { copy } = upgraded(text => text.replace(`${OFF}\n`, ''))
    for (const file of [TOML, STAGING]) {
      expect(copy.read(file)).not.toMatch(/^TENANT_SCOPE_MODE/m)
    }
  })

  it('goes back under [vars] when the release’s file does not name it', () => {
    expect(ownTenantScopeMode('[vars]\nA = "1"\n', { before: `[vars]\n${OFF}\n` })).toEqual({
      state: 'applied',
      text: `[vars]\n${OFF}\nA = "1"\n`,
    })
  })
})

describe('1.25.0’s search page', () => {
  const APP = 'apps/web/src/ui/App.tsx'
  const OWN = 'apps/web/src/ui/pages/documents/SearchPage.tsx'
  const NEW = 'apps/web/src/ui/pages/SearchPage.tsx'
  const page = (name: string) => `export default function SearchPage() {\n  return '${name}'\n}\n`
  const guarded = (path: string, element: string) =>
    `    <Route\n      path="${path}"\n      element={\n        <RequireGuard guard={KNOWLEDGE_GUARD}>\n          <${element} />\n        </RequireGuard>\n      }\n    />\n`
  const app = (from: string, search: string) =>
    `const HomePage = lazyPage(() => import('@/ui/pages/HomePage'))\n// one\n// two\n// three\nconst SearchPage = lazyPage(() => import('${from}'))\n\nconst ROUTES = (\n  <>\n${guarded('/documents', 'DocumentsPage')}${search}  </>\n)\n`
  const before = app('@/ui/pages/documents/SearchPage', guarded('/search', 'SearchPage'))
  const after = app(
    '@/ui/pages/SearchPage',
    '    <Route path="/search" element={<SearchPage />} />\n'
  )

  function upgraded(edits: Record<string, (text: string) => string>) {
    const kit = kitRepo({ [APP]: before, [OWN]: page('the old one') })
    kit.release('1.24.0')
    const copy = renamedCopy(kit, '1.24.0')
    made.push(copy, kit)
    for (const [file, edit] of Object.entries(edits)) copy.write(file, edit(copy.read(file)))
    copy.commit('the app')
    kit.release('1.25.0', {
      [APP]: after,
      [NEW]: page('the kit’s'),
      [OWN]: null,
      'docs/upgrades/1.25.0.md': note('1.25.0', '1.24.0', [
        `1. Keep the app's own search page. <!-- applies: edited ${OWN} -->`,
      ]),
    })
    const r = upgrade(copy, ['--to', '1.25.0', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    const steps = r.plan.items.filter((i: { kind: string }) => i.kind === 'porting-note')
    return { copy, steps }
  }
  const mine = (text: string) => text.replace('the old one', 'mine')

  it.each([
    ['an App.tsx the app never edited', {}],
    ['one that merges', { [APP]: (t: string) => t.replace("HomePage'))", "OwnHome'))") }],
  ])('an edited page stays at /search, guard and all, with %s', (_, edits) => {
    const { copy, steps } = upgraded({ [OWN]: mine, ...edits })
    expect(copy.read(OWN)).toContain('mine')
    expect(copy.read(APP)).toContain("import('@/ui/pages/documents/SearchPage')")
    expect(copy.read(APP)).toContain(guarded('/search', 'SearchPage'))
    expect(copy.read(APP)).not.toContain("import('@/ui/pages/SearchPage')")
    // The kit's page is there to move to, and nothing is left for a person to do now.
    expect(copy.read(NEW)).toContain('the kit’s')
    expect(steps).toEqual([])
  })

  it('an app that never touched its page gets the kit’s', () => {
    const { copy, steps } = upgraded({})
    expect(copy.read(APP)).toBe(after)
    expect(copy.exists(OWN)).toBe(false)
    expect(steps).toEqual([])
  })

  it('leaves a route of the app’s own alone, with why', () => {
    const kept = new Set([OWN])
    expect(ownSearchPage(before, { kept })).toEqual({ state: 'present' })
    expect(ownSearchPage(after.replace('path="/search"', 'path="/find"'), { kept })).toMatchObject({
      state: 'differs',
    })
  })
})
