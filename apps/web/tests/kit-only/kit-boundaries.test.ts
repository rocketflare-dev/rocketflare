/**
 * The boundary lint over THIS checkout (`pnpm kit:boundaries`, docs/plans/hybrid-kit-1-0.md §18
 * Phase A step 2): every file in scope is placed exactly once, the import graph and the binding
 * reads, the imports between kit-ai's contexts and the imports past kit-ui's public modules each
 * match their committed baseline in both directions (no new crossing, no fixed one left
 * recorded), the published plugin UI entries re-export only kit-ui's public modules, and the
 * map's own lists name files that exist. The checker's behaviour on fixtures is
 * `kit-boundaries-lib.test.ts`.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { planChanged, selectTests } from '../../../../scripts/lib/gate-changed.mjs'
import { workspacePackages } from '../../../../scripts/lib/gate-changed-git.mjs'
import {
  type Analysis,
  analyse,
  BASELINE_FILE,
  BINDING_BASELINE_FILE,
  bindingNames,
  bindingReadLine,
  CONTEXT_BASELINE_FILE,
  cloudflareGlobalNames,
  compareBaseline,
  INTERNAL_BASELINE_FILE,
  isPackageEntry,
  parseBaseline,
  vendoredPlugins,
} from '../../../../scripts/lib/kit-boundaries.mjs'
import {
  APP_CONTRACT_FILES,
  KIT_PACKAGES,
  KIT_UI_ENTRIES,
  KIT_UI_ROOT,
  KIT_UI_STYLESHEET,
  PACKAGE_ENTRIES,
  PLUGIN_SHELL_ENTRIES,
  PROTOCOL_ROUTERS,
  SCOPE,
  SPLIT,
} from '../../../../scripts/lib/kit-packages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

let result: Analysis
beforeAll(() => {
  result = analyse(REPO_ROOT)
})

describe('the package map over this checkout', () => {
  it('places every file in scope in exactly one package, the shell, a plugin or a domain', () => {
    expect(result.problems, 'place each file in scripts/lib/kit-packages.mjs').toEqual([])
    expect(result.files.length).toBeGreaterThan(500)
  })

  it('leaves no in-repo import unresolved', () => {
    expect(result.unresolved).toEqual([])
  })

  it('names files that exist in SPLIT and PROTOCOL_ROUTERS, and only known packages', () => {
    const ids = new Set([...KIT_PACKAGES.map(p => p.id), 'shell'])
    for (const s of SPLIT) {
      expect(existsSync(path.join(REPO_ROOT, s.file)), s.file).toBe(true)
      for (const into of s.into) expect(ids.has(into), `${s.file}: ${into}`).toBe(true)
    }
    for (const [file, pkg] of Object.entries(PROTOCOL_ROUTERS)) {
      expect(existsSync(path.join(REPO_ROOT, file)), file).toBe(true)
      expect(result.files.find(f => f.file === file)?.group).toBe(pkg)
    }
  })
})

describe('the contexts inside a package', () => {
  it('place every file of a package that has them in exactly one, in the order they are listed', () => {
    const withContexts = KIT_PACKAGES.filter(p => p.contexts)
    expect(withContexts.map(p => p.id)).toEqual(['kit-ai'])
    for (const p of withContexts) {
      const own = result.files.filter(f => f.group === p.id)
      expect(own.length).toBeGreaterThan(50)
      // A file in no context, or two, is a problem (asserted empty above), so it has no group.
      for (const f of own) expect(f.context, f.file).toBeTypeOf('string')
      expect(new Set(own.map(f => f.context))).toEqual(new Set(p.contexts?.map(c => c.id)))
    }
    expect(KIT_PACKAGES.find(p => p.id === 'kit-ai')?.contexts?.map(c => c.id)).toEqual([
      'spend',
      'inference',
      'knowledge',
      'conversation',
    ])
  })
})

describe("kit-ai's lower contexts", () => {
  it('import no later context but the one edge kept on purpose (configs → reindex)', () => {
    // The tool context and the unit list's tool shape are inference's; the token estimate is
    // spend's; the usage tap is inference's; the egress check is handed its units by the caller.
    // `configs.ts` → `reindex.ts` stays: the re-embed is enqueued before the save answers, and an
    // event would add a delivery hop (`docs/plans/hybrid-kit-1-0-step-5.md`, S9d).
    expect(
      [...new Set(result.contextViolations.map(v => `${v.from} -> ${v.to}`))],
      'move the shared piece to the lower context, or pass it in'
    ).toEqual([
      'apps/web/src/api/services/ai/configs.ts -> apps/web/src/api/services/ai/reindex.ts',
    ])
  })
})

describe('the plugin API barrel is the app’s', () => {
  const entries = new Set<string>(PLUGIN_SHELL_ENTRIES)

  it('classifies the declared shell entries as shell and every other plugins/api file as the SDK', () => {
    for (const file of PLUGIN_SHELL_ENTRIES) {
      expect(result.files.find(f => f.file === file)?.group, file).toBe('shell')
    }
    const sdk = result.files.filter(f => f.file.startsWith('apps/web/src/plugins/api/'))
    for (const f of sdk) if (!entries.has(f.file)) expect(f.group, f.file).toBe('kit-sdk')
  })

  it('lets a plugin import them, and nothing in a kit package', () => {
    const into = result.edges.filter(e => entries.has(e.to))
    expect(into.some(e => e.fromGroup === 'plugin:example-feature')).toBe(true)
    expect(
      result.violations.filter(v => entries.has(v.to) && v.fromGroup.startsWith('plugin:'))
    ).toEqual([])
    const kit = new Set(KIT_PACKAGES.map(p => p.id))
    expect(into.filter(e => kit.has(e.fromGroup)).map(e => `${e.from} -> ${e.to}`)).toEqual([])
  })
})

describe("kit-ui's public modules", () => {
  const kitUi = PACKAGE_ENTRIES['kit-ui']
  const fileOf = (entry: string) =>
    ['.ts', '.tsx', '/index.ts', '/index.tsx']
      .map(ext => `${KIT_UI_ROOT}/${entry}${ext}`)
      .find(f => existsSync(path.join(REPO_ROOT, f)))

  it('each names one kit-ui file, listed once, and the stylesheet exists', () => {
    expect(kitUi.entries).toBe(KIT_UI_ENTRIES)
    expect(new Set(KIT_UI_ENTRIES).size).toBe(KIT_UI_ENTRIES.length)
    for (const entry of KIT_UI_ENTRIES) {
      const file = fileOf(entry)
      expect(file, `${entry} names no file`).toBeDefined()
      expect(result.files.find(f => f.file === file)?.group, entry).toBe('kit-ui')
    }
    expect(existsSync(path.join(REPO_ROOT, KIT_UI_ROOT, KIT_UI_STYLESHEET))).toBe(true)
  })

  it('are what the published plugin UI entries re-export from kit-ui, and nothing else', () => {
    // `@/plugins/api/ui` (the app's), `ui-kit` and `ui-wiring` (the SDK's): what a plugin's UI
    // sees of kit-ui. An import past the list there would publish an internal to every plugin.
    const published = ['ui', 'ui-kit', 'ui-wiring'].map(n => `apps/web/src/plugins/api/${n}.ts`)
    const reached = result.edges.filter(e => published.includes(e.from) && e.toGroup === 'kit-ui')
    expect(reached.length).toBeGreaterThan(0)
    expect(reached.filter(e => !isPackageEntry(e.to, kitUi)).map(e => e.to)).toEqual([])
  })

  it('every module imported from outside kit-ui is listed or recorded in the internal baseline', () => {
    const recorded = parseBaseline(
      readFileSync(path.join(REPO_ROOT, INTERNAL_BASELINE_FILE), 'utf8')
    )
    const { added, fixed } = compareBaseline(result.internalRatcheted, recorded)
    expect(
      { added, fixed },
      'new: import the public module, or list it in KIT_UI_ENTRIES if callers are meant to use it; fixed: run `pnpm kit:boundaries --update`'
    ).toEqual({ added: [], fixed: [] })
  })
})

describe('the app’s contracts reach a kit package only as a value handed in', () => {
  const shared = (f: string) => `packages/shared/src/${f}.ts`
  // The five composers, the files that only re-export what they built, and the app's object.
  const COMPOSED = [
    'ai/agents',
    'jobs',
    'permissions',
    'features',
    'realtime',
    'ai/agent-timeline',
    'index',
    'ai/index',
    'contracts',
  ].map(shared)
  // ...and what they are built from: the unit lists, the barrels, the example agents.
  const APP_SIDE = [
    ...COMPOSED,
    ...['units', 'app', 'plugins/index', 'ai/example-agents'].map(shared),
  ]
  const offenders = (groups: (g: string) => boolean, targets: string[]) =>
    result.edges
      .filter(e => groups(e.fromGroup) && targets.includes(e.to))
      .map(e => `${e.from} -> ${e.to}`)

  it('names files that exist', () => {
    for (const file of APP_SIDE) expect(existsSync(path.join(REPO_ROOT, file)), file).toBe(true)
  })

  it('no kit-cli file imports a composer, the contracts object, a unit list or a barrel', () => {
    // The entry (`apps/cli/src/cli.ts`, the shell) hands `contracts` to `createContext`; a
    // command reads its slice from `ctx.contracts`. The plugin types read `plugins/types`.
    expect(
      result.edges.some(e => e.fromGroup === 'kit-cli' && e.to === shared('kit/contracts'))
    ).toBe(true)
    expect(offenders(g => g === 'kit-cli', APP_SIDE)).toEqual([])
  })

  it('no kit-ui file imports a composer, the contracts object, a unit list or a barrel', () => {
    // The app's `ui/kit.ts` (the shell) hands `contracts` to `createKitUi`; a reader takes its
    // slice from `useContracts()`, and a type comes from `@rocketflare/shared/kit/<module>`.
    expect(
      result.edges.some(e => e.fromGroup === 'kit-ui' && e.to === shared('kit/contracts'))
    ).toBe(true)
    expect(offenders(g => g === 'kit-ui', APP_SIDE)).toEqual([])
  })

  it('no kit file imports a composer or the contracts object', () => {
    // `kit.contracts` rides on the request, the job, task, agent, plugin and command contexts, and
    // on the UI assembly. The composers are the app's own files now, kit-contracts included.
    const kit = (g: string) => g.startsWith('kit-')
    expect(offenders(kit, COMPOSED)).toEqual([])
  })
})

describe('packages/shared/src: the kit’s contracts and the app’s', () => {
  const SHARED = 'packages/shared/src/'
  const sharedFiles = () => result.files.filter(f => f.file.startsWith(SHARED))
  const groupOf = (file: string) => result.files.find(f => f.file === file)?.group

  it('classifies every file as kit-contracts, the app’s, or a plugin’s tree', () => {
    for (const f of sharedFiles()) {
      const placed = f.group === 'kit-contracts' || f.group === 'shell' || f.kind === 'plugin'
      expect(placed, f.file).toBe(true)
    }
  })

  it('leaves exactly the unit lists, the contracts object and what publishes it to the app', () => {
    // The app's domains' contract trees (`src/<domain>/`) are the app's too; they are discovered
    // from the domain list, not listed in the map.
    const kitDirs = new Set(['ai', 'kit', 'plugins'])
    const domainTree = (file: string) => {
      const top = file.slice(SHARED.length).split('/')
      return top.length > 1 && !kitDirs.has(top[0])
    }
    const app = sharedFiles()
      .filter(f => f.group === 'shell' && !domainTree(f.file))
      .map(f => f.file)
      .sort()
    expect(app).toEqual(
      [
        ...['units', 'app', 'contracts', 'ai/example-agents', 'plugins/index'].map(
          f => `${SHARED}${f}.ts`
        ),
        ...APP_CONTRACT_FILES,
      ].sort()
    )
    for (const file of APP_CONTRACT_FILES) expect(groupOf(file), file).toBe('shell')
  })

  it('no kit-contracts file imports a file of the app or of a unit, type-only included', () => {
    // A kit-contracts file is what `packages/kit-contracts` will hold: it must compile with no app.
    // Its own tests (`shared-imports.test.ts`) follow relative imports; this one reads the map.
    const fromKit = result.edges.filter(
      e =>
        e.fromGroup === 'kit-contracts' && e.to.startsWith(SHARED) && e.toGroup !== 'kit-contracts'
    )
    expect(fromKit.map(e => `${e.from} -> ${e.to} [${e.toGroup}]`)).toEqual([])
    // ...and the scan sees kit-contracts' own edges, so an empty list is not an empty graph.
    expect(
      result.edges.some(e => e.fromGroup === 'kit-contracts' && e.toGroup === 'kit-contracts')
    ).toBe(true)
  })
})

describe('the app’s config reaches a kit package only as a type or a loader handed in', () => {
  const SHELL_CONFIG = 'apps/web/src/config.ts'
  const SLICES = {
    'apps/web/src/kit-config/core.ts': 'kit-core',
    'apps/web/src/api/services/ai/config.ts': 'kit-ai',
    'apps/web/src/api/services/agents/config.ts': 'kit-agents',
    'apps/web/src/api/services/mcp/config.ts': 'kit-mcp',
  }
  const groupOf = (file: string) =>
    result.edges.find(e => e.from === file)?.fromGroup ??
    result.edges.find(e => e.to === file)?.toGroup

  it('keeps the composition in the shell and each slice in its own package', () => {
    expect(groupOf(SHELL_CONFIG)).toBe('shell')
    for (const [file, pkg] of Object.entries(SLICES)) expect(groupOf(file), file).toBe(pkg)
    // The composition is visible: the shell's config.ts imports every package's slice.
    const composed = result.edges.filter(e => e.from === SHELL_CONFIG).map(e => e.to)
    for (const file of Object.keys(SLICES)) expect(composed, file).toContain(file)
  })

  it('no kit file imports the shell’s config.ts', () => {
    // Kit code types config as `AppConfig` (`kit-config/registry.ts`, registered by the app's
    // `src/env.ts`) and is handed the loader (`kit.config`) where nothing carries a config yet.
    const offenders = result.edges
      .filter(e => e.fromGroup.startsWith('kit-') && e.to === SHELL_CONFIG)
      .map(e => `${e.from} -> ${e.to}`)
    expect(offenders).toEqual([])
  })
})

describe('the ratchet', () => {
  it('covers the vendored reference plugin and no plugin installed on top', () => {
    // True in the kit and in CI's plugin gate alike: a published plugin added there comes from
    // another repository, so it is never vendored, whatever it imports.
    expect(vendoredPlugins(REPO_ROOT)).toEqual(['example-feature'])
  })

  it('matches the committed baseline: no new crossing, and every fixed one removed', () => {
    const recorded = parseBaseline(readFileSync(path.join(REPO_ROOT, BASELINE_FILE), 'utf8'))
    const { added, fixed } = compareBaseline(result.ratcheted, recorded)
    expect(
      { added, fixed },
      'new: import from an earlier package or move the code; fixed: run `pnpm kit:boundaries --update`'
    ).toEqual({ added: [], fixed: [] })
  })

  it('matches the committed context baseline: no new crossing, and every fixed one removed', () => {
    const recorded = parseBaseline(
      readFileSync(path.join(REPO_ROOT, CONTEXT_BASELINE_FILE), 'utf8')
    )
    const { added, fixed } = compareBaseline(result.contextViolations, recorded)
    expect(
      { added, fixed },
      'new: import from an earlier context, or pass it in; fixed: run `pnpm kit:boundaries --update`'
    ).toEqual({ added: [], fixed: [] })
  })

  it('matches the committed binding-read baseline: no new read, and every fixed one removed', () => {
    const recorded = parseBaseline(
      readFileSync(path.join(REPO_ROOT, BINDING_BASELINE_FILE), 'utf8')
    )
    const { added, fixed } = compareBaseline(result.bindingRatcheted, recorded, bindingReadLine)
    expect(
      { added, fixed },
      'new: take it from the platform, or pass env along unread; fixed: run `pnpm kit:boundaries --update`'
    ).toEqual({ added: [], fixed: [] })
  })
})

describe('the binding names', () => {
  it('are the generated Env’s non-string members plus what the app’s env.ts adds', () => {
    const names = bindingNames(REPO_ROOT)
    for (const n of ['JOBS_QUEUE', 'FILES', 'AI', 'RATE_LIMIT_KV', 'HYPERDRIVE']) {
      expect(names.has(n), n).toBe(true)
    }
    // A var or a secret is config, and the registry's own key is not a binding.
    for (const n of ['APP_NAME', 'DATABASE_URL', 'ANTHROPIC_API_KEY', 'bindings']) {
      expect(names.has(n), n).toBe(false)
    }
  })
})

describe('the Cloudflare names', () => {
  it('are derived from the generated worker types minus the standard libraries', () => {
    const names = cloudflareGlobalNames(REPO_ROOT)
    for (const n of ['R2Bucket', 'KVNamespace', 'DurableObjectState', 'Cloudflare', 'Env']) {
      expect(names.has(n), n).toBe(true)
    }
    for (const n of ['Request', 'Response', 'ReadableStream', 'URL', 'Buffer', 'NodeJS']) {
      expect(names.has(n), n).toBe(false)
    }
  })
})

describe('pnpm gate --changed', () => {
  // The check reads the whole tree, so vitest's import graph never links it to the file that
  // changed. It runs because a change in SCOPE always reaches the web tests (or makes the gate
  // full), and this file reads the repository (`node:fs`), which `selectTests` always runs.
  it("selects this check for a change anywhere in the map's SCOPE or in a package folder", () => {
    const self = path.relative(REPO_ROOT, import.meta.filename)
    const all = [{ file: self, project: 'kit-only' }]
    const sources = { [self]: readFileSync(import.meta.filename, 'utf8') }
    const packages = workspacePackages(REPO_ROOT)
    // A package folder joins the scope the moment it exists (`checkoutScope`), before or after
    // it has a `package.json` the plan knows.
    for (const root of [...SCOPE, 'packages/kit-probe/', 'packages/plugin-probe/']) {
      const changed = [root.endsWith('/') ? `${root}x.ts` : root]
      const plan = planChanged({ changed, existing: changed, packages })
      if ('full' in plan) continue
      expect(plan.test.web, root).toBe(true)
      expect(selectTests({ all, related: [], sources, changed }), root).toEqual({
        'kit-only': [self],
      })
    }
  })
})
