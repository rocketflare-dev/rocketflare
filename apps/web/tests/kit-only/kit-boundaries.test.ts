/**
 * The boundary lint over THIS checkout (`pnpm kit:boundaries`, docs/plans/hybrid-kit-1-0.md §18
 * Phase A step 2): every file in scope is placed exactly once, the import graph and the binding
 * reads, the imports between kit-ai's contexts and the imports past each package's entries each
 * match their committed baseline in both directions (no new crossing, no fixed one left
 * recorded); the entry lists cover the twelve packages, each module once, each naming one file;
 * the future subpaths are one per file; the plugin entries agree with the plugin surface
 * (`./surface.mjs`); the published plugin UI entries re-export only kit-ui's public modules; and
 * the map's own lists name files that exist. The checker's behaviour on fixtures is
 * `kit-boundaries-lib.test.ts`.
 *
 * The map's lists name files by their path before the move (`PROTOCOL_ROUTERS`, the declared
 * entries, the recorded crossings). Since the nine moved, each is read where it is now (`nowAt`):
 * the module its stub names, or the place `movedPathOf` gave it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  DECLARED_ENTRIES,
  DECLARED_PACKAGE_ENTRIES,
  LEDGER_ENTRIES,
} from '@rocketflare/kit-tools/plugins/internal/surface'
import { importTarget, kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { importSpecifiers } from '@rocketflare/kit-tools/repository/source-roots'
import { beforeAll, describe, expect, it } from 'vitest'
import { planChanged, selectTests } from '../../../../packages/kit-tools/src/gate/gate-changed.mjs'
import { workspacePackages } from '../../../../packages/kit-tools/src/gate/gate-changed-git.mjs'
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
  isDeclaredForPlugins,
  parseBaseline,
  vendoredPlugins,
} from '../../../../scripts/lib/kit-boundaries.mjs'
import { besideDestination } from '../../../../scripts/lib/kit-layout.mjs'
import {
  APP_CONTRACT_FILES,
  entryTier,
  INTERNAL_ENTRIES,
  isMoved,
  KIT_PACKAGES,
  KIT_UI_ENTRIES,
  KIT_UI_STYLESHEET,
  movedPathOf,
  PACKAGE_ENTRIES,
  PLUGIN_SHELL_ENTRIES,
  PROTOCOL_ROUTERS,
  PUBLISHED_PLUGIN_CROSSINGS,
  packageEntries,
  SCOPE,
  SPLIT,
  subpathOf,
} from '../../../../scripts/lib/kit-packages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

let result: Analysis

/**
 * The kit files a test outside their package imports (a static or dynamic import, a `vi.mock`):
 * the app's tests and every package's (`packages/<id>/tests/`), which the scan does not read.
 */
let testReached: Set<string> | null = null
function testReach(): Set<string> {
  if (testReached) return testReached
  const out = new Set<string>()
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, e.name)
      if (e.isDirectory()) walk(at)
      else if (/\.tsx?$/.test(e.name)) {
        const rel = path.relative(REPO_ROOT, at).split(path.sep).join('/')
        const code = readFileSync(at, 'utf8')
        const specifiers = [
          ...importSpecifiers(code, rel).map(s => s.specifier),
          ...[...code.matchAll(/vi\.(?:mock|doMock|importActual)\(\s*['"]([^'"]+)['"]/g)].map(
            m => m[1] as string
          ),
        ]
        const own = /^packages\/(kit-[a-z-]+)\//.exec(rel)?.[1]
        for (const s of specifiers) {
          const target = importTarget(rel, s, { repoRoot: REPO_ROOT })
          if (target && !(own && target.startsWith(`packages/${own}/`))) out.add(target)
        }
      }
    }
  }
  for (const app of ['web', 'cli', 'evals']) walk(path.join(REPO_ROOT, 'apps', app, 'tests'))
  for (const pkg of readdirSync(path.join(REPO_ROOT, 'packages'))) {
    const tests = path.join(REPO_ROOT, 'packages', pkg, 'tests')
    if (existsSync(tests)) walk(tests)
  }
  testReached = out
  return out
}
beforeAll(() => {
  result = analyse(REPO_ROOT)
})

/**
 * Where a file the map names by its path before the move is now: the module its stub names, the
 * place `movedPathOf` gave it in a moved package, or the path itself.
 */
const nowAt = (file: string): string => {
  const stub = result.files.find(f => f.file === file)?.stub
  if (stub) {
    const row = packageEntries(stub.package).find(r => r.subpath === stub.subpath)
    if (row) return row.file
  }
  for (const { id } of KIT_PACKAGES) {
    if (!isMoved(id, REPO_ROOT)) continue
    const to = movedPathOf(id, file)
    if (to && existsSync(path.join(REPO_ROOT, to))) return to
  }
  return file
}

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
    for (const [was, pkg] of Object.entries(PROTOCOL_ROUTERS)) {
      const file = nowAt(was)
      expect(existsSync(path.join(REPO_ROOT, file)), file).toBe(true)
      expect(result.files.find(f => f.file === file)?.group, file).toBe(pkg)
    }
  })
})

describe('the contexts inside a package', () => {
  it('place every file of a package that has them in exactly one, in the order they are listed', () => {
    const withContexts = KIT_PACKAGES.filter(p => p.contexts)
    expect(withContexts.map(p => p.id)).toEqual(['kit-ai'])
    for (const p of withContexts) {
      // Its source files: the manifest and the programs beside `src/` are in no context.
      const own = result.files.filter(f => f.group === p.id && subpathOf(p.id, f.file) !== null)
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
  it('import no later context', () => {
    // The tool context and the unit list's tool shape are inference's; the token estimate is
    // spend's; the usage tap is inference's; the egress check is handed its units by the caller.
    // The re-embed after an embeddings change is the knowledge unit's `onEmbeddingsModelChanged`,
    // which `configs.ts` calls through the unit list instead of importing `reindex.ts`.
    expect(
      [...new Set(result.contextViolations.map(v => `${v.from} -> ${v.to}`))],
      'move the shared piece to the lower context, or pass it in'
    ).toEqual([])
  })
})

describe('the plugin API barrel is the app’s', () => {
  const entries = new Set<string>(PLUGIN_SHELL_ENTRIES)

  it('classifies the declared shell entries as shell and every other plugins/api file as an SDK stub', () => {
    for (const file of PLUGIN_SHELL_ENTRIES) {
      expect(result.files.find(f => f.file === file)?.group, file).toBe('shell')
    }
    // The SDK's own files moved into its package; what is left beside the shell entries is the
    // stub of a published plugin entry (`ui-wiring`), shell by the stub rule.
    const rest = result.files.filter(
      f => f.file.startsWith('apps/web/src/plugins/api/') && !entries.has(f.file)
    )
    expect(rest.length).toBeGreaterThan(0)
    for (const f of rest) expect([f.group, f.stub?.package], f.file).toEqual(['shell', 'kit-sdk'])
  })

  it('lets a plugin import them, and nothing in a kit package', () => {
    const into = result.edges.filter(e => entries.has(e.to))
    // Published tree plugins import them; the reference plugin, a sealed package, imports the
    // kit-sdk forms directly and none of the app's barrel, as every package plugin must.
    expect(into.filter(e => e.fromGroup === 'plugin:example-feature')).toEqual([])
    expect(
      result.violations.filter(v => entries.has(v.to) && v.fromGroup.startsWith('plugin:'))
    ).toEqual([])
    const kit = new Set(KIT_PACKAGES.map(p => p.id))
    expect(into.filter(e => kit.has(e.fromGroup)).map(e => `${e.from} -> ${e.to}`)).toEqual([])
  })
})

describe('the entry lists', () => {
  const ids = KIT_PACKAGES.map(p => p.id)
  const groupOf = (file: string) => result.files.find(f => f.file === file)?.group

  it('cover every one of the twelve packages, both of them', () => {
    expect(ids).toHaveLength(12)
    expect(Object.keys(PACKAGE_ENTRIES).sort()).toEqual([...ids].sort())
    expect(Object.keys(INTERNAL_ENTRIES).sort()).toEqual([...ids].sort())
    expect(PACKAGE_ENTRIES['kit-ui']).toBe(KIT_UI_ENTRIES)
  })

  it('name each module once, on one list, and each names one file of its package', () => {
    for (const id of ids) {
      const all = [...PACKAGE_ENTRIES[id], ...INTERNAL_ENTRIES[id]]
      expect(new Set(all).size, `${id}: a module listed twice, or on both lists`).toBe(all.length)
      // `packageEntries` throws when an entry names no file of the package, or two.
      for (const row of packageEntries(id)) {
        expect(groupOf(row.file), `${id} ${row.subpath}`).toBe(id)
        expect(subpathOf(id, row.file)).toBe(row.subpath)
      }
    }
    expect(KIT_UI_STYLESHEET).toBe('styles/kit.css')
    expect(() => kitFile('kit-ui/styles/kit.css')).not.toThrow()
  })

  it('every module imported from outside its package is listed, or recorded in the internal baseline', () => {
    const recorded = parseBaseline(
      readFileSync(path.join(REPO_ROOT, INTERNAL_BASELINE_FILE), 'utf8')
    )
    const { added, fixed } = compareBaseline(result.internalRatcheted, recorded)
    expect(
      { added, fixed },
      'new: import a public module, or list the module in its package block of PACKAGE_ENTRIES / INTERNAL_ENTRIES; fixed: run `pnpm kit:boundaries --update`'
    ).toEqual({ added: [], fixed: [] })
  })

  it('list as kit-internal only modules another kit package imports', () => {
    // A kit-internal module nobody outside its package reaches any more is private: drop it.
    const reached = new Set(
      result.edges.filter(e => e.fromGroup !== e.toGroup).map(e => `${e.toGroup}\0${e.to}`)
    )
    for (const id of ids) {
      // A kit-internal module is reached by another kit package's code, or by a test outside its
      // package: the test kit's helpers are what the kit's own tests import (Q15 of the Phase B2
      // design), and a module the app's conformance tests or another package's tests import is
      // kit-internal rather than public (tests in their packages).
      const reachedBy = (file: string) => reached.has(`${id}\0${file}`) || testReach().has(file)
      for (const row of packageEntries(id).filter(r => r.tier === 'kit-internal')) {
        expect(reachedBy(row.file), `${id} ${row.subpath}`).toBe(true)
      }
    }
  })

  it('are what the published plugin UI entries re-export from kit-ui, and nothing else', () => {
    // `@/plugins/api/ui` (the app's), `ui-kit` and `ui-wiring` (the SDK's): what a plugin's UI
    // sees of kit-ui. An import past the list there would publish an internal to every plugin.
    const published = ['ui', 'ui-kit', 'ui-wiring'].map(n => `apps/web/src/plugins/api/${n}.ts`)
    const reached = result.edges.filter(e => published.includes(e.from) && e.toGroup === 'kit-ui')
    expect(reached.length).toBeGreaterThan(0)
    expect(reached.filter(e => entryTier('kit-ui', e.to) !== 'public').map(e => e.to)).toEqual([])
  })

  it('record only published-plugin crossings that are still crossings', () => {
    // Each recorded line names a module of a kit package that a plugin may not import: a private
    // or kit-internal module, or a public one that is not a declared plugin entry. Once the kit
    // offers it through a declared entry, the line goes. The release imports the module by the
    // path it had then, which is what the rule judges; the module is read where it is now.
    expect(PUBLISHED_PLUGIN_CROSSINGS.length).toBeGreaterThan(0)
    for (const c of PUBLISHED_PLUGIN_CROSSINGS) {
      const group = groupOf(nowAt(c.target))
      expect(group && ids.includes(group), c.target).toBe(true)
      const allowed =
        entryTier(group as string, nowAt(c.target)) === 'public' && isDeclaredForPlugins(c.target)
      expect(allowed, `${c.plugin} -> ${c.target}: no longer a crossing`).toBe(false)
      expect(c.reason.length).toBeGreaterThan(20)
    }
  })
})

describe('the future subpaths', () => {
  it('give every package file one subpath, under one of its roots', () => {
    for (const { id } of KIT_PACKAGES) {
      const seen = new Map<string, string>()
      for (const f of result.files.filter(
        x =>
          x.group === id &&
          /\.(?:tsx?|mts|mjs)$/.test(x.file) &&
          // A module's hand-written types (`x.d.mts`) share its subpath.
          !x.file.endsWith('.d.mts') &&
          // kit-tools' commands sit beside `src/` (`bin/`), run by path, with no subpath.
          besideDestination(id, x.file) === null &&
          !x.file.startsWith(`packages/${id}/bin/`) &&
          // A moved package's type tests sit beside `src/`, outside its subpaths.
          !(isMoved(id, REPO_ROOT) && !x.file.startsWith(`packages/${id}/src/`))
      )) {
        const sub = subpathOf(id, f.file)
        expect(sub, `${f.file} is under no root of ${id}`).not.toBeNull()
        expect(seen.get(sub as string), `${id} ${sub}: two files`).toBeUndefined()
        seen.set(sub as string, f.file)
      }
    }
  })

  it('map the declared plugin entries to the paths the plugin rule allows after the move', () => {
    // `DECLARED_ENTRIES` (today's paths) under the subpath mapping must be exactly
    // `DECLARED_PACKAGE_ENTRIES` (the paths once moved), so the plugin rule allows the same
    // modules before and after Phase B. A moved package's file at a declared path is its stub.
    const kit = new Set(KIT_PACKAGES.map(p => p.id))
    const images = new Set<string>()
    for (const declared of DECLARED_ENTRIES) {
      const owners = new Set(
        result.files
          .map(f => ({ ...f, group: f.stub?.package ?? f.group }))
          .filter(f => f.group && kit.has(f.group))
          .filter(f => {
            const n = f.file.replace(/\.(?:tsx?|mts|mjs)$/, '')
            return n === declared || f.file.startsWith(`${declared}/`)
          })
          .map(f => [f.group as string, f.file] as const)
          .map(([group, file]) => {
            const exact = file.replace(/\.(?:tsx?|mts|mjs)$/, '') === declared
            const sub = exact
              ? (subpathOf(group, file) as string)
              : (subpathOf(group, `${declared}/__probe.ts`) as string).replace(/\/?__probe$/, '')
            const rel = sub.replace(/^\.\/?/, '')
            return `packages/${group}/src${rel ? `/${rel}` : ''}`
          })
      )
      for (const image of owners) images.add(image)
    }
    const covered = [...images].filter(
      i => ![...images].some(other => other !== i && i.startsWith(`${other}/`))
    )
    expect(covered.sort()).toEqual([...DECLARED_PACKAGE_ENTRIES].sort())
  })
})

describe('the plugin entries agree with the plugin surface', () => {
  // An entry left as a stub at its old path is the module it names.
  const ledgered = () =>
    LEDGER_ENTRIES.map(e => {
      const file = nowAt(e.file)
      return {
        entry: { ...e, file },
        group: result.files.find(f => f.file === file)?.group,
      }
    })

  it('hold every ledgered entry a kit package holds as a public module of it', () => {
    const inPackages = ledgered().filter(l => l.group && l.group !== 'shell')
    expect(
      inPackages.map(l => `${l.group} ${subpathOf(l.group as string, l.entry.file)}`).sort()
    ).toEqual(
      [
        'kit-cli ./plugins/api',
        'kit-cli ./plugins/types',
        'kit-contracts ./plugins/api',
        'kit-sdk ./plugin-types',
        'kit-sdk ./schema-symbols',
        'kit-sdk ./ui-wiring',
        'kit-testkit ./integration',
        'kit-testkit ./unit',
      ].sort()
    )
    for (const l of inPackages) {
      expect(entryTier(l.group as string, l.entry.file), l.entry.import).toBe('public')
      expect(isDeclaredForPlugins(l.entry.file), l.entry.import).toBe(true)
    }
    // The other three are the app's files over the SDK (`PLUGIN_SHELL_ENTRIES`).
    expect(
      ledgered()
        .filter(l => l.group === 'shell')
        .map(l => l.entry.file)
        .sort()
    ).toEqual([...PLUGIN_SHELL_ENTRIES].sort())
  })

  it("make the SDK's public modules the declared entries and what the app's plugin barrels re-export", () => {
    // A plugin imports `@/plugins/api` (the app's barrel); the SDK modules behind it are public
    // because the barrel, an app file, imports them, and the ledgered three are a plugin's by
    // their old paths. One named exception: the upload targets, which the app's server units read.
    // Moved, the SDK is a plugin-facing package (`DECLARED_PACKAGE_ENTRIES`): each public module
    // is a plugin's by its package name too, where in place only the ledgered three were.
    const declared = new Set(
      LEDGER_ENTRIES.map(e => nowAt(e.file)).filter(
        f => result.files.find(x => x.file === f)?.group === 'kit-sdk'
      )
    )
    const viaBarrels = new Set(
      result.edges
        .filter(e => PLUGIN_SHELL_ENTRIES.includes(e.from) && e.toGroup === 'kit-sdk')
        .map(e => e.to)
    )
    const sdk = packageEntries('kit-sdk').filter(r => r.tier === 'public')
    const unexplained = sdk
      .filter(r => !declared.has(r.file) && !viaBarrels.has(r.file))
      .map(r => r.subpath)
    expect(unexplained).toEqual(['./upload-targets'])
    const moved = isMoved('kit-sdk', REPO_ROOT)
    for (const r of sdk) {
      expect(isDeclaredForPlugins(r.file), r.subpath).toBe(moved || declared.has(r.file))
    }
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
      result.edges.some(e => e.fromGroup === 'kit-cli' && e.to === nowAt(shared('kit/contracts')))
    ).toBe(true)
    expect(offenders(g => g === 'kit-cli', APP_SIDE)).toEqual([])
  })

  it('no kit-ui file imports a composer, the contracts object, a unit list or a barrel', () => {
    // The app's `ui/kit.ts` (the shell) hands `contracts` to `createKitUi`; a reader takes its
    // slice from `useContracts()`, and a type comes from `@rocketflare/shared/kit/<module>`.
    expect(
      result.edges.some(e => e.fromGroup === 'kit-ui' && e.to === nowAt(shared('kit/contracts')))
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
    const kitDirs = new Set(['ai', 'kit', 'plugins', 'routes'])
    const domainTree = (file: string) => {
      const top = file.slice(SHARED.length).split('/')
      return top.length > 1 && !kitDirs.has(top[0])
    }
    // A stub left for a published plugin is shell too, and names a public kit-contracts module.
    const stubs = sharedFiles().filter(f => f.stub)
    for (const f of stubs) expect(f.stub?.package, f.file).toBe('kit-contracts')
    const app = sharedFiles()
      .filter(f => f.group === 'shell' && !f.stub && !domainTree(f.file))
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
    for (const [file, pkg] of Object.entries(SLICES)) expect(groupOf(nowAt(file)), file).toBe(pkg)
    // The composition is visible: the shell's config.ts imports every package's slice.
    const composed = result.edges.filter(e => e.from === SHELL_CONFIG).map(e => e.to)
    for (const file of Object.keys(SLICES)) expect(composed, file).toContain(nowAt(file))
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
