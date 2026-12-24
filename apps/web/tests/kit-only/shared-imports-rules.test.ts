/**
 * The contracts-imports rules (kit-tools' `checks/shared-imports`) over fixtures, and the kit's own
 * contracts layout: which composers exist, which files are app-side, which names the registry
 * derives. Kit-only: an app's `packages/shared` is its own; the rules over it are a kit check
 * (`packages/kit-testkit/checks/config/shared-imports.test.ts`), which warns in an app.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { scanTimeout } from '@rocketflare/kit-testkit/setup/latency'
import { sharedImportsScan } from '@rocketflare/kit-tools/checks/shared-imports'
import { importTarget, kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { CONTRACT_PACKAGES, PACKAGE_SCOPE } from '@rocketflare/kit-tools/repository/source-roots'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const SHARED_ROOT = path.join(REPO_ROOT, 'packages/shared')
const {
  contractRoots,
  sharedSources,
  specifiers,
  unlisted,
  COMPOSERS,
  COMPOSED_REEXPORTS,
  APP_CONTRACTS,
  FIXTURE,
  contractsTarget,
  treeKey,
  kitKey,
  isKitRegistry,
  relativeImports,
  composerOf,
  composerOffenders,
  isAppOwned,
  isUnitContract,
  closureOf,
  kitClosureOffenders,
  unitDerivedNames,
  unitContractOffenders,
  isStub,
  realSources,
  appReachOffenders,
} = sharedImportsScan(REPO_ROOT)

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(contractRoots().flatMap(root => sharedSources(root)).length, process.env)

describe('packages/shared imports', () => {
  it('holds packages/kit-contracts to the strict list: no other package, not even its own name', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'shared-imports-'))
    try {
      const write = (rel: string, text: string) => {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
        writeFileSync(path.join(root, rel), text)
      }
      execFileSync('git', ['init', '-q'], { cwd: root })
      write('packages/shared/src/index.ts', "import { z } from 'zod'\nexport { z }\n")
      write('packages/kit-contracts/src/members.ts', "import postgres from 'postgres'\n")
      write('packages/kit-contracts/src/errors.ts', "import { z } from 'zod'\nexport { z }\n")
      write('packages/kit-core/src/db.ts', "import postgres from 'postgres'\n")
      // The app's side reaches its sibling by name; a contracts file reaching kit-core is refused.
      write('packages/shared/src/stub.ts', "export * from '@rocketflare/kit-contracts/errors'\n")
      write('packages/kit-contracts/src/core.ts', "import { x } from '@rocketflare/kit-core/db'\n")
      write(
        'packages/kit-contracts/src/self.ts',
        "export * from '@rocketflare/kit-contracts/errors'\n"
      )
      // A plugin package: in the shared plugin barrel only, never elsewhere or in kit-contracts.
      const plugin = "import { ordersShared } from '@rocketflare/plugin-orders/contracts'\n"
      write('packages/shared/src/plugins/index.ts', plugin)
      write('packages/shared/src/elsewhere.ts', plugin)
      write('packages/kit-contracts/src/plugin.ts', plugin)
      // `units.ts` registers the roles a plugin offers, from its contracts entry and no other.
      write(
        'packages/shared/src/units.ts',
        `${plugin}${['server', 'contracts/more', 'ui']
          .map(entry => `import '@rocketflare/plugin-${entry.replace('/', '-')}/${entry}'\n`)
          .join(
            ''
          )}import '@rocketflare/plugin-root'\nvoid import('@rocketflare/plugin-lazy/server')\n`
      )
      expect(unlisted(root)).toEqual([
        'src/elsewhere.ts imports @rocketflare/plugin-orders',
        'src/units.ts imports @rocketflare/plugin-server',
        'src/units.ts imports @rocketflare/plugin-contracts-more',
        'src/units.ts imports @rocketflare/plugin-ui',
        'src/units.ts imports @rocketflare/plugin-root',
        'src/units.ts imports @rocketflare/plugin-lazy',
        'src/core.ts imports @rocketflare/kit-core',
        'src/members.ts imports postgres',
        'src/plugin.ts imports @rocketflare/plugin-orders',
        'src/self.ts imports @rocketflare/kit-contracts',
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it(
    'finds the imports it is scanning for, in each contracts package',
    () => {
      // A regression in the scanner would make every assertion above pass vacuously.
      const roots = contractRoots()
      expect(roots.map(r => path.relative(REPO_ROOT, r))).toEqual([
        'packages/shared',
        ...CONTRACT_PACKAGES.map(name => `packages/${name}`),
      ])
      const found = specifiers()
      const modulesOf = (root: string) =>
        new Set(found.filter(s => s.root === root).map(s => s.module))
      const shared = modulesOf(path.join(REPO_ROOT, 'packages/shared'))
      expect(shared).toContain(`${PACKAGE_SCOPE}${CONTRACT_PACKAGES[0]}`)
      for (const root of roots.slice(1)) {
        const modules = modulesOf(root)
        expect(modules).toContain('zod')
        expect(modules).toContain('@ag-ui/core')
        expect(found.filter(s => s.root === root).length, root).toBeGreaterThan(40)
      }
    },
    SCAN
  )
})
describe('packages/shared/src/plugins never imports a composer at runtime', () => {
  const pluginFiles = () => sharedSources().filter(f => f.startsWith('src/plugins/'))

  it('recognises a composer however it is spelled, and nothing else', () => {
    expect(composerOf('src/features')).toBe('features.ts')
    expect(composerOf('src/ai/agents')).toBe('ai/agents.ts')
    expect(composerOf('src/ai/agents.ts')).toBe('ai/agents.ts')
    expect(composerOf('src/ai/prompts')).toBeNull()
    expect(composerOf('src/plugins/types')).toBeNull()
    // ...and the file that only re-exports what one built. The package has no barrel.
    expect(composerOf('src/ai/agent-timeline')).toBe('ai/agent-timeline.ts')
    expect(composerOf('src/ai')).toBeNull()
    expect(composerOf('src')).toBeNull()
    expect(composerOf('src/plugins')).toBeNull()
    expect(composerOf('src/contracts')).toBe('contracts.ts')
    expect(composerOf('src/kit/contracts')).toBeNull()
  })

  it('names five composers that all exist', () => {
    const files = new Set(sharedSources())
    for (const composer of COMPOSERS) expect(files.has(`src/${composer}`), composer).toBe(true)
  })

  it('allows a whole-declaration type-only import, which is erased before anything evaluates', () => {
    expect(
      composerOffenders(FIXTURE, "import type { FeatureDefinition } from '../../features'")
    ).toEqual([])
    expect(composerOffenders(FIXTURE, "export type { JobInput } from '../../jobs'")).toEqual([])
  })

  it('refuses the inline `type` spelling, whose import clause can survive empty', () => {
    expect(
      composerOffenders(FIXTURE, "import { type FeatureDefinition } from '../../features'")
    ).toHaveLength(1)
  })

  it('refuses a value import outright, and leaves a non-composer sibling alone', () => {
    expect(composerOffenders(FIXTURE, "import { FEATURE_FLAGS } from '../../features'")).toEqual([
      'src/plugins/orders/index.ts imports features.ts at runtime',
    ])
    expect(
      composerOffenders(FIXTURE, "import { promptKeySchema } from '../../ai/prompts'")
    ).toEqual([])
  })

  it("holds a domain's contracts to the same rule as a plugin's (#311)", () => {
    // The kit check scans `src/plugins/**` and every unit contract: a domain's folder included.
    expect(isUnitContract('src/orders/index.ts')).toBe(true)
    expect(isUnitContract('src/plugins/orders/index.ts')).toBe(true)
    expect(isUnitContract('src/features.ts')).toBe(false)
    expect(isUnitContract('src/ai/prompts.ts')).toBe(false)
    expect(
      composerOffenders('src/orders/index.ts', "import { FEATURE_FLAGS } from '../features'")
    ).toEqual(['src/orders/index.ts imports features.ts at runtime'])
  })

  it('finds the files it is scanning for', () => {
    // Vacuous the day `plugins/` moves or the glob stops matching.
    expect(pluginFiles()).toContain('src/plugins/index.ts')
    // ...and the scanner really reads the barrel's own specifiers: the plugin types it imports
    // (kit-contracts' `plugins/types`, in place or moved) are among them.
    const text = readFileSync(path.join(SHARED_ROOT, 'src/plugins/index.ts'), 'utf8')
    expect(relativeImports('src/plugins/index.ts', text).map(i => i.target)).toContain(
      kitKey('kit-contracts/plugins/types').replace(/\.ts$/, '')
    )
    const barrel = 'packages/shared/src/plugins/index.ts'
    const specifiers = [...text.matchAll(/from '([^']+)'/g)].map(m => m[1] as string)
    expect(specifiers.map(s => importTarget(barrel, s))).toContain(
      kitFile('kit-contracts/plugins/types')
    )
  })
})
describe('src/kit — the generic contracts never reach the app', () => {
  it('finds the kit files and follows their imports', () => {
    const sources = realSources()
    const kit = [...sources.keys()].filter(isKitRegistry)
    expect(kit).toContain(kitKey('kit-contracts/registry/registry'))
    expect(kit).toContain(kitKey('kit-contracts/registry/jobs'))
    expect(kit).toContain(kitKey('kit-contracts/registry/contracts'))
    // `jobs.ts` reaches a leaf sibling: the walk really leaves the folder.
    expect(closureOf(sources, [kitKey('kit-contracts/registry/jobs')])).toContain(
      kitKey('kit-contracts/activity')
    )
  })

  it('reads a moved module in its package, not the stub left at its old place', () => {
    const stub = '// Moved to @rocketflare/kit-contracts/errors. Kept for plugins.\n'
    expect(isStub(`${stub}export * from '@rocketflare/kit-contracts/errors'\n`)).toBe(true)
    expect(
      isStub(
        "export * from '@rocketflare/kit-contracts/x'\nexport { default } from '@rocketflare/kit-contracts/x'\n"
      )
    ).toBe(true)
    expect(isStub("export * from './errors'\n")).toBe(false)
    expect(isStub("export * from '@rocketflare/kit-contracts/errors'\nexport const x = 1\n")).toBe(
      false
    )
    // A file of the app's side importing the package by name lands where the module is.
    expect(contractsTarget('src/jobs.ts', '@rocketflare/kit-contracts/registry/jobs')).toBe(
      treeKey('packages/kit-contracts/src/registry/jobs')
    )
  })

  it('classifies the app-owned files', () => {
    for (const f of [
      'src/units.ts',
      'src/app.ts',
      'src/plugins/index.ts',
      'src/jobs.ts',
      'src/contracts.ts',
    ])
      expect(isAppOwned(f), f).toBe(true)
    expect(isAppOwned('src/plugins/orders/index.ts')).toBe(true)
    expect(isAppOwned('src/expenses/index.ts')).toBe(true)
    expect(isAppOwned('src/ai/example-agents.ts')).toBe(true)
    for (const f of [
      'src/kit/jobs.ts',
      'src/activity.ts',
      'src/plugins/types.ts',
      'src/ai/prompts.ts',
    ])
      expect(isAppOwned(f), f).toBe(false)
  })

  it('refuses a kit file that reaches the unit list, even through a sibling and type-only', () => {
    const sources = new Map([
      ['src/kit/a.ts', "import type { X } from '../leaf'"],
      ['src/leaf.ts', "import type { SHARED_UNITS } from './units'"],
      ['src/units.ts', ''],
    ])
    expect(kitClosureOffenders(sources)).toEqual(['src/kit/a.ts reaches src/units.ts'])
  })
})
describe('packages/shared — everything but the app side could move into src/kit', () => {
  it('refuses a generic file that imports a composer', () => {
    const sources = new Map([
      ['src/ai/timeline.ts', "import { agentRunSchema } from './agents'"],
      ['src/ai/agents.ts', "import { CONTRACT_UNITS } from '../units'"],
      ['src/units.ts', ''],
    ])
    expect(appReachOffenders(sources)).toEqual([
      'src/ai/timeline.ts reaches src/ai/agents.ts',
      'src/ai/timeline.ts reaches src/units.ts',
    ])
  })

  it('leaves exactly the unit lists, the contracts object, the composers and their re-exports app-side', () => {
    const appSide = [...realSources().keys()].filter(isAppOwned).filter(f => !isUnitContract(f))
    expect(appSide.sort()).toEqual(
      [
        'src/units.ts',
        'src/app.ts',
        'src/plugins/index.ts',
        ...COMPOSERS.map(c => `src/${c}`),
        ...COMPOSED_REEXPORTS.map(c => `src/${c}`),
        ...APP_CONTRACTS.map(c => `src/${c}`),
      ].sort()
    )
  })
})

describe('a unit’s contract never imports a type derived from the unit list', () => {
  it('derives the registry and composer unions, and leaves the plain contracts alone', () => {
    const derived = unitDerivedNames(realSources())
    for (const name of ['AgentKey', 'JobType', 'JobEnvelope', 'JobOf', 'Subjects', 'AppAbility'])
      expect(
        [...derived.values()].some(names => names.has(name)),
        name
      ).toBe(true)
    expect(derived.get(kitKey('kit-contracts/registry/agents'))).toContain('AgentKey')
    expect(derived.get(kitKey('kit-contracts/registry/jobs'))).toContain('JobType')
    expect(derived.get(kitKey('kit-contracts/registry/features'))).toContain('FeatureName')
    expect(derived.get(kitKey('kit-contracts/registry/permissions'))).toContain('Subjects')
    expect(derived.get('src/jobs.ts')).toContain('JobType')
    expect(derived.get('src/permissions.ts')).toContain('FeatureName')
    expect(derived.get('src/ai/agents.ts')).toContain('agentKeySchema')
    // Re-exported through the plugin API: still the composed union.
    expect(derived.get(kitKey('kit-contracts/plugins/api'))).toContain('JobType')
    for (const name of ['FeatureDefinition', 'JobVariant', 'ContractUnit', 'CORE_JOB_VARIANTS'])
      for (const [file, names] of derived) expect(names.has(name), `${file} ${name}`).toBe(false)
  })

  it('refuses a unit importing a registry type, directly or through a composer', () => {
    const sources = new Map([
      ['src/kit/registry.ts', 'export interface KitRegistry {}\nexport type RegisteredUnits = []'],
      [
        'src/kit/agents.ts',
        "import type { RegisteredUnits } from './registry'\nexport type AgentKey = RegisteredUnits[number]\nexport type Plain = string",
      ],
      ['src/units.ts', 'export const CONTRACT_UNITS = []'],
      [
        'src/jobs.ts',
        "import { CONTRACT_UNITS } from './units'\nexport type JobType = (typeof CONTRACT_UNITS)[number]",
      ],
      [
        'src/plugins/orders/index.ts',
        "import type { AgentKey, Plain } from '../../kit/agents'\nimport type { JobType } from '../../jobs'",
      ],
      ['src/expenses/index.ts', "import type { RegisteredUnits } from '../kit/registry'"],
    ])
    expect(unitContractOffenders(sources)).toEqual([
      'src/plugins/orders/index.ts imports AgentKey from src/kit/agents.ts',
      'src/plugins/orders/index.ts imports JobType from src/jobs.ts',
      'src/expenses/index.ts imports RegisteredUnits from src/kit/registry.ts',
    ])
  })
})
