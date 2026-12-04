/**
 * `packages/shared` may import only zod, its own siblings, type-only `@casl/ability` and
 * `@ag-ui/core` — and so may the kit package its contracts move into (`CONTRACT_PACKAGES` in
 * `packages/kit-tools/src/repository/source-roots.mjs`: `packages/kit-contracts`), once it exists. The reason is that this package bundles into the browser AND loads in the CLI, so
 * anything with a platform API in it — a driver, a server framework, a React runtime — breaks one
 * of the two consumers. It was documentation-only; this is the check.
 *
 * `@ag-ui/core` is on the list because it satisfies the reason (zod schemas, one dependency, no
 * platform APIs) and because AG-UI is a wire format: the server and the UI must validate against
 * the SAME runtime schema, which a loose mirror cannot give. A fifth dependency needs the same
 * written justification, in `packages/shared/CLAUDE.md` and the root `CLAUDE.md`.
 *
 * The second half of this file is a different rule with the same shape: **`src/plugins/**` may not
 * import one of the five composers AT RUNTIME**. Those five read the plugin barrel to open
 * their closed sets, so a plugin module importing one back closes a cycle through
 * `plugins/index.ts` — and two zod modules in a cycle do not fail to compile, they crash at module
 * evaluation with one side holding `undefined`. Nothing but a source scan can see it, because with
 * no plugins installed the cycle does not exist yet: the file that would close it has not been
 * written.
 *
 * A whole-declaration `import type { X } from '../features'` is erased before anything evaluates,
 * so it cannot close that cycle and is allowed: a published plugin written that way keeps working.
 * The reference plugin needs no composer at all — its contract module imports the plugin contract
 * entry (`plugins/api.ts`), which re-exports the one `FeatureDefinition` from `kit/features.ts` and
 * reaches no app-side file (the closure rule below). `import { type X } from` is
 * NOT: eliding every specifier leaves an empty import clause, and whether that is dropped or kept
 * as a bare side-effect import is the toolchain's decision, not ours. (`tsconfig.base.json` sets
 * `isolatedModules: true` and does NOT set `verbatimModuleSyntax`, under which `tsc` drops it —
 * but esbuild, which is what actually bundles the Worker and the UI, decides separately, and the
 * rule should not rest on that.)
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { importTarget, kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import {
  CONTRACT_PACKAGES,
  listPackages,
  PACKAGE_SCOPE,
} from '@rocketflare/kit-tools/repository/source-roots'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const SHARED_ROOT = path.join(REPO_ROOT, 'packages/shared')

/** `packages/shared` and every contracts package present in `repoRoot`, absolute. */
function contractRoots(repoRoot: string = REPO_ROOT): string[] {
  const present = listPackages(repoRoot, { kinds: ['kit'] }).filter(p =>
    CONTRACT_PACKAGES.includes(p.name)
  )
  return [path.join(repoRoot, 'packages/shared'), ...present.map(p => path.join(repoRoot, p.dir))]
}

/**
 * Bare specifiers a contracts package's `src/**` may name, and the file each is confined to. The
 * kit's contracts package (`packages/kit-contracts`) is the strict one: zod, type-only
 * `@casl/ability` and `@ag-ui/core` in one file, and nothing else, not even another kit package.
 */
type Allowed = Record<string, { files?: string[]; typeOnly?: true }>
const CONTRACTS_ALLOWED: Allowed = {
  zod: {},
  '@casl/ability': { typeOnly: true },
  '@ag-ui/core': { files: ['src/ai/agui.ts'] },
}

/**
 * `packages/shared`, the app's side: the same list, plus the contracts packages by name, which
 * its composers build on and its stubs re-export.
 */
const SHARED_ALLOWED: Allowed = {
  ...CONTRACTS_ALLOWED,
  ...Object.fromEntries(CONTRACT_PACKAGES.map(name => [`${PACKAGE_SCOPE}${name}`, {}])),
}

/** The list a file under contracts root `root` is held to. */
const allowedFor = (root: string): Allowed =>
  path.basename(root) === 'shared' ? SHARED_ALLOWED : CONTRACTS_ALLOWED

/**
 * An installed plugin package (`@rocketflare/plugin-<id>`), which `packages/shared` names in its
 * plugin barrel alone: `plugin add` writes the import there and the dependency in its manifest.
 */
const PLUGIN_PACKAGE = /^@[^/]+\/plugin-[a-z][a-z0-9-]*$/
const PLUGIN_BARREL = 'src/plugins/index.ts'
const pluginPackageAllowed = (root: string, module: string, file: string | null) =>
  path.basename(root) === 'shared' &&
  PLUGIN_PACKAGE.test(module) &&
  (file === null || file === PLUGIN_BARREL)

/**
 * The modules that read the plugin barrel. Each one owns a set a plugin extends — agent keys, job
 * variants, CASL subjects, feature keys, the `access.changed` query-key roots — so each one is
 * already downstream of `plugins/index.ts`.
 */
const COMPOSERS = ['ai/agents.ts', 'jobs.ts', 'permissions.ts', 'features.ts', 'realtime.ts']

/**
 * Files that only RE-EXPORT what a composer built: the package's two barrels, and
 * `ai/agent-timeline.ts`, which publishes the `agentRunTimelineSchema` `ai/agents.ts` composes.
 * Each is downstream of the unit lists exactly as a composer is, so the same two rules hold for
 * them: no plugin imports one at runtime, and no generic file reaches one.
 */
const COMPOSED_REEXPORTS = ['index.ts', 'ai/index.ts', 'ai/agent-timeline.ts']

/**
 * The app's contracts object (`contracts.ts`), which every composer destructures: built from the
 * unit lists, so it is app-owned and held to the composers' two rules.
 */
const APP_CONTRACTS = ['contracts.ts']

function sharedSources(root: string = SHARED_ROOT): string[] {
  // `--others --exclude-standard` too, so a file is scanned the moment it is written rather
  // than only once it is staged.
  const out = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'src'],
    { cwd: root, encoding: 'utf8' }
  )
  return (
    out
      .split('\n')
      .filter(f => f.endsWith('.ts'))
      // `git ls-files` reads the INDEX, so a file deleted on disk and not yet staged is still listed.
      // `pnpm plugin remove --apply` deletes three directories and the gate runs BEFORE any `git add`,
      // so without this filter the scan dies with ENOENT on a file the tool correctly removed.
      .filter(f => existsSync(path.join(root, f)))
      .sort()
  )
}

interface Specifier {
  /** The contracts root the file is under (`packages/shared`, `packages/kit-contracts`). */
  root: string
  file: string
  /** The package root — `@casl/ability/extra` counts as `@casl/ability`; the allow-list is per package. */
  module: string
  typeOnly: boolean
}

/** `@scope/name/sub` -> `@scope/name`; `name/sub` -> `name`. */
function packageOf(specifier: string): string {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] as string)
}

/** Every bare (non-relative) module specifier in one package, with whether it is type-only. */
function specifiersIn(root: string): Specifier[] {
  const found: Specifier[] = []
  for (const file of sharedSources(root)) {
    const source = ts.createSourceFile(
      file,
      readFileSync(path.join(root, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true
    )
    const visit = (node: ts.Node) => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const module = node.moduleSpecifier.text
        if (!module.startsWith('.')) {
          const typeOnly = ts.isImportDeclaration(node)
            ? Boolean(node.importClause?.isTypeOnly)
            : node.isTypeOnly
          found.push({ root, file, module: packageOf(module), typeOnly })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    found.push(
      ...[...source.text.matchAll(/\bimport\(\s*['"]([^'".][^'"]*)['"]\s*\)/g)].map(m => ({
        root,
        file,
        module: packageOf(m[1] as string),
        typeOnly: false,
      }))
    )
  }
  return found
}

/** Every bare specifier in `packages/shared` and each contracts package of `repoRoot`. */
const specifiers = (repoRoot: string = REPO_ROOT) => contractRoots(repoRoot).flatMap(specifiersIn)

/** The specifiers the allow-list refuses, `<file> imports <module>`. */
const unlisted = (repoRoot: string = REPO_ROOT) =>
  specifiers(repoRoot)
    .filter(
      s => !(s.module in allowedFor(s.root)) && !pluginPackageAllowed(s.root, s.module, s.file)
    )
    .map(s => `${s.file} imports ${s.module}`)

describe('packages/shared imports', () => {
  it('names only allow-listed packages', () => {
    expect(unlisted()).toEqual([])
  })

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
      expect(unlisted(root)).toEqual([
        'src/elsewhere.ts imports @rocketflare/plugin-orders',
        'src/core.ts imports @rocketflare/kit-core',
        'src/members.ts imports postgres',
        'src/plugin.ts imports @rocketflare/plugin-orders',
        'src/self.ts imports @rocketflare/kit-contracts',
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps each restricted dependency in the file that justifies it', () => {
    const offenders = specifiers()
      .filter(s => {
        const files = allowedFor(s.root)[s.module]?.files
        return files && !files.includes(s.file)
      })
      .map(s => `${s.file} imports ${s.module}`)
    expect(offenders).toEqual([])
  })

  it('keeps `@casl/ability` type-only', () => {
    const offenders = specifiers()
      .filter(s => allowedFor(s.root)[s.module]?.typeOnly && !s.typeOnly)
      .map(s => `${s.file} imports ${s.module} at runtime`)
    expect(offenders).toEqual([])
  })

  it('finds the imports it is scanning for, in each contracts package', () => {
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
  })

  it('declares in each manifest only what its list allows', () => {
    // A runtime or peer dependency the list does not name would let an import of it through
    // pnpm's resolution even where the scan above is not looking (a generated or untracked file).
    for (const root of contractRoots()) {
      const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
      const declared = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
      const allowed = allowedFor(root)
      expect(
        declared.filter(d => !(d in allowed) && !pluginPackageAllowed(root, d, null)),
        path.relative(REPO_ROOT, root)
      ).toEqual([])
    }
  })
})

// ---- the plugin runtime-import rule ------------------------------------------------------------

interface RelativeImport {
  /** Resolved against the importing file, so `./types` from `src/plugins/` is `src/plugins/types`. */
  target: string
  /**
   * The WHOLE declaration is type-only (`import type { X } from`), which is the only spelling that
   * is unconditionally erased. An inline `import { type X } from` is deliberately NOT type-only
   * here: its import clause can survive empty as a side-effect import, which is a runtime edge.
   */
  typeOnly: boolean
}

/**
 * Where a specifier lands in the contracts tree (see `realSources`): a relative path from `file`,
 * or a contracts package by name, at its subpath under the package's own `<name>/src/`. Null for
 * anything else.
 */
function contractsTarget(file: string, specifier: string): string | null {
  if (specifier.startsWith('.')) {
    return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
  }
  for (const name of CONTRACT_PACKAGES) {
    const pkg = `${PACKAGE_SCOPE}${name}`
    if (specifier === pkg) return `${name}/src/index`
    if (specifier.startsWith(`${pkg}/`)) return `${name}/src/${specifier.slice(pkg.length + 1)}`
  }
  return null
}

/**
 * A repo path's key in the contracts tree: `packages/shared/src/x.ts` is `src/x.ts`, a contracts
 * package's file is keyed by its path under `packages/` (its name, then `src/x.ts`).
 */
const treeKey = (repoPath: string) =>
  repoPath.startsWith('packages/shared/')
    ? repoPath.slice('packages/shared/'.length)
    : repoPath.slice('packages/'.length)

/** A kit module's key in the contracts tree, by its kit key (`kit-contracts/registry/jobs`). */
const kitKey = (key: string) => treeKey(kitFile(key))

/**
 * The kit's generic registry and builders: `src/kit/` while the contracts sat in
 * `packages/shared`, kit-contracts' `registry/` since.
 */
const isKitRegistry = (key: string) =>
  key.startsWith('src/kit/') ||
  CONTRACT_PACKAGES.some(name => key.startsWith(`${name}/src/registry/`))

/** The registry module itself (`KitRegistry`, `RegisteredUnits`). */
const isRegistryModule = (key: string) =>
  key === 'src/kit/registry.ts' ||
  CONTRACT_PACKAGES.some(name => key === `${name}/src/registry/registry.ts`)

/**
 * Every relative import in one source text (and every import of a contracts package by name),
 * resolved to a path in the contracts tree.
 */
function relativeImports(file: string, text: string): RelativeImport[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: RelativeImport[] = []
  const visit = (node: ts.Node) => {
    const target =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
        ? contractsTarget(file, node.moduleSpecifier.text)
        : null
    if (target && (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) {
      found.push({
        target,
        typeOnly: ts.isImportDeclaration(node)
          ? Boolean(node.importClause?.isTypeOnly)
          : node.isTypeOnly,
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** The composer a resolved relative import names, or null. `./x` and `./x.ts` are the same file. */
function composerOf(target: string): string | null {
  const bare = (c: string) => `src/${c.replace(/\.ts$/, '')}`
  return (
    [...COMPOSERS, ...COMPOSED_REEXPORTS, ...APP_CONTRACTS].find(
      c =>
        target === `src/${c}` ||
        target === bare(c) ||
        // a barrel is imported by its directory: `../../ai` is `src/ai/index.ts`
        (c.endsWith('index.ts') && target === bare(c).replace(/\/index$/, ''))
    ) ?? null
  )
}

/** `<file> imports <composer> at runtime` for every RUNTIME composer import in one source text. */
function composerOffenders(file: string, text: string): string[] {
  return relativeImports(file, text)
    .filter(i => !i.typeOnly)
    .map(i => composerOf(i.target))
    .filter((c): c is string => c !== null)
    .map(c => `${file} imports ${c} at runtime`)
}

const FIXTURE = 'src/plugins/orders/index.ts'

describe('packages/shared/src/plugins never imports a composer at runtime', () => {
  const pluginFiles = () => sharedSources().filter(f => f.startsWith('src/plugins/'))

  it('recognises a composer however it is spelled, and nothing else', () => {
    expect(composerOf('src/features')).toBe('features.ts')
    expect(composerOf('src/ai/agents')).toBe('ai/agents.ts')
    expect(composerOf('src/ai/agents.ts')).toBe('ai/agents.ts')
    expect(composerOf('src/ai/prompts')).toBeNull()
    expect(composerOf('src/plugins/types')).toBeNull()
    // ...and the files that only re-export what one built, a barrel by its directory too.
    expect(composerOf('src/ai/agent-timeline')).toBe('ai/agent-timeline.ts')
    expect(composerOf('src/ai')).toBe('ai/index.ts')
    expect(composerOf('src')).toBe('index.ts')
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

  it('holds for every plugin file that exists', () => {
    const offenders = pluginFiles().flatMap(file =>
      composerOffenders(file, readFileSync(path.join(SHARED_ROOT, file), 'utf8'))
    )
    expect(
      offenders,
      'A plugin module that imports a composer AT RUNTIME closes a cycle through ' +
        'plugins/index.ts, and one side of it reads `undefined` at module evaluation. If you only ' +
        'need the type, use a whole-declaration `import type { X } from` — never ' +
        '`import { type X } from`, whose empty import clause may survive as a side-effect import.'
    ).toEqual([])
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

// ---- the kit's generic contracts (`src/kit/`) --------------------------------------------------
//
// Two rules keep the kit's contracts separable from the app that composes them (CONCEPTS §16,
// `packages/shared/CLAUDE.md`):
//
// 1. A generic contract file never reaches the app's unit lists. `src/kit/**` imports `zod`,
//    type-only `@casl/ability`, its own files and leaf siblings — and its whole relative import
//    closure must stay clear of `units.ts`, `app.ts`, the plugin barrel, a plugin's or a domain's
//    tree, the example-agents unit and the five composers (which read the unit lists).
// 2. A unit's contract literal never imports a type derived from the unit list — the kit's
//    registry-derived unions (`AgentKey`, `JobType`… in `src/kit/`) or the composers' own (the same
//    types over `CONTRACT_UNITS`). The unit tuple would then refer to itself: TS2456, or the list
//    silently widening to `any`.
//
// A third rule no scan can see is documented instead: generic code never switches exhaustively over
// a registered union; it takes tables keyed by it.

/** `src/x` → the file it names: `src/x.ts` or `src/x/index.ts`, whichever exists in `files`. */
function resolveIn(files: ReadonlySet<string>, target: string): string | null {
  const bare = target.replace(/\.ts$/, '')
  for (const candidate of [`${bare}.ts`, `${bare}/index.ts`]) {
    if (files.has(candidate)) return candidate
  }
  return null
}

/** The top-level directories of `src/` that are app DOMAINS (anything but the kit's own folders). */
const KIT_DIRS = new Set(['ai', 'kit', 'plugins', 'routes'])

/** App-owned shared files: the unit lists, the units themselves, and the composers that read them. */
function isAppOwned(file: string): boolean {
  if (
    ['src/units.ts', 'src/app.ts', 'src/plugins/index.ts', 'src/ai/example-agents.ts'].includes(
      file
    )
  )
    return true
  if ([...COMPOSERS, ...COMPOSED_REEXPORTS, ...APP_CONTRACTS].some(c => file === `src/${c}`))
    return true
  if (/^src\/plugins\/[^/]+\//.test(file)) return true
  const top = /^src\/([^/]+)\//.exec(file)?.[1]
  return top !== undefined && !KIT_DIRS.has(top)
}

/** A unit's contract files: a plugin's tree, a domain's tree, the example-agents unit. */
function isUnitContract(file: string): boolean {
  if (file === 'src/ai/example-agents.ts') return true
  if (/^src\/plugins\/[^/]+\//.test(file)) return true
  const top = /^src\/([^/]+)\//.exec(file)?.[1]
  return top !== undefined && !KIT_DIRS.has(top)
}

/**
 * The relative import closure of `roots` over `sources` (file → text): every file reachable,
 * type-only imports included — a type-only edge still puts the app's registry in the program.
 */
function closureOf(sources: ReadonlyMap<string, string>, roots: readonly string[]): Set<string> {
  const files = new Set(sources.keys())
  const seen = new Set<string>()
  const queue = [...roots]
  while (queue.length > 0) {
    const file = queue.pop() as string
    if (seen.has(file)) continue
    seen.add(file)
    for (const i of relativeImports(file, sources.get(file) ?? '')) {
      const next = resolveIn(files, i.target)
      if (next && !seen.has(next)) queue.push(next)
    }
  }
  return seen
}

/** `<kit file> reaches <app file>` for every app-owned file in the kit's import closure. */
function kitClosureOffenders(sources: ReadonlyMap<string, string>): string[] {
  const kit = [...sources.keys()].filter(isKitRegistry)
  return kit.flatMap(root =>
    [...closureOf(sources, [root])].filter(isAppOwned).map(f => `${root} reaches ${f}`)
  )
}

interface ModuleSummary {
  /** Local declarations → the identifiers their declaration mentions. */
  locals: Map<string, Set<string>>
  /** Local name → where an import binds it from. */
  imports: Map<string, { from: string; name: string }>
  /** Exported name → its source: a local declaration, or a re-export. */
  exports: Map<string, { local: string } | { from: string; name: string }>
  /** `export * from` targets. */
  stars: string[]
}

function identifiersIn(node: ts.Node, into: Set<string>): Set<string> {
  if (ts.isIdentifier(node)) into.add(node.text)
  ts.forEachChild(node, child => {
    identifiersIn(child, into)
  })
  return into
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap(e => (ts.isOmittedExpression(e) ? [] : bindingNames(e.name)))
}

/** What one module declares, imports and exports, by name. Relative specifiers only. */
function summarise(file: string, text: string, files: ReadonlySet<string>): ModuleSummary {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const summary: ModuleSummary = {
    locals: new Map(),
    imports: new Map(),
    exports: new Map(),
    stars: [],
  }
  const target = (spec: ts.Expression | undefined) => {
    if (!spec || !ts.isStringLiteral(spec)) return null
    const at = contractsTarget(file, spec.text)
    return at ? resolveIn(files, at) : null
  }
  const isExported = (node: ts.Node) =>
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some(m => m.kind === ts.SyntaxKind.ExportKeyword)
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const from = target(statement.moduleSpecifier)
      const bindings = statement.importClause?.namedBindings
      if (from && bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          summary.imports.set(el.name.text, { from, name: (el.propertyName ?? el.name).text })
        }
      }
    } else if (ts.isExportDeclaration(statement)) {
      const from = target(statement.moduleSpecifier)
      const clause = statement.exportClause
      if (!clause && from) summary.stars.push(from)
      if (clause && ts.isNamedExports(clause)) {
        for (const el of clause.elements) {
          const name = (el.propertyName ?? el.name).text
          summary.exports.set(el.name.text, from ? { from, name } : { local: name })
        }
      }
    } else {
      const declared: [string, ts.Node][] = []
      if (
        (ts.isTypeAliasDeclaration(statement) ||
          ts.isInterfaceDeclaration(statement) ||
          ts.isFunctionDeclaration(statement) ||
          ts.isClassDeclaration(statement)) &&
        statement.name
      ) {
        declared.push([statement.name.text, statement])
      } else if (ts.isVariableStatement(statement)) {
        for (const d of statement.declarationList.declarations) {
          for (const name of bindingNames(d.name)) declared.push([name, d])
        }
      } else if (ts.isModuleDeclaration(statement)) {
        continue
      }
      for (const [name, node] of declared) {
        const refs = identifiersIn(node, new Set())
        refs.delete(name)
        summary.locals.set(name, refs)
        if (isExported(statement)) summary.exports.set(name, { local: name })
      }
    }
  }
  return summary
}

/**
 * Every `(module, exported name)` whose type or value is derived from a unit list: seeded by the
 * registry (`RegisteredUnits`) and by the lists the composers read, then closed over local
 * references, imports and re-exports until nothing changes.
 */
const UNIT_LIST_SEEDS = new Set([
  'RegisteredUnits',
  'KitRegistry',
  'CONTRACT_UNITS',
  'SHARED_UNITS',
  'sharedUnits',
  'SHARED_PLUGINS',
  'sharedPlugins',
  'SHARED_DOMAINS',
  'sharedDomains',
])

function unitDerivedNames(sources: ReadonlyMap<string, string>): Map<string, Set<string>> {
  const files = new Set(sources.keys())
  const summaries = new Map([...sources].map(([f, t]) => [f, summarise(f, t, files)]))
  const tainted = new Map([...summaries.keys()].map(f => [f, new Set<string>()]))
  // Local declarations first; exported names are read through `exportedTaint`.
  const localTaint = new Map([...summaries.keys()].map(f => [f, new Set<string>()]))
  const exportedTaint = (file: string, name: string, depth = 0): boolean => {
    const s = summaries.get(file)
    if (!s || depth > 20) return false
    const e = s.exports.get(name)
    if (e && 'local' in e) return refTainted(file, e.local, depth + 1)
    if (e && 'from' in e) return exportedTaint(e.from, e.name, depth + 1)
    return s.stars.some(star => exportedTaint(star, name, depth + 1))
  }
  const refTainted = (file: string, name: string, depth: number): boolean => {
    if (UNIT_LIST_SEEDS.has(name)) return true
    if (localTaint.get(file)?.has(name)) return true
    const imported = summaries.get(file)?.imports.get(name)
    return imported ? exportedTaint(imported.from, imported.name, depth + 1) : false
  }
  let changed = true
  while (changed) {
    changed = false
    for (const [file, s] of summaries) {
      for (const [name, refs] of s.locals) {
        if (localTaint.get(file)?.has(name)) continue
        if ([...refs].some(ref => refTainted(file, ref, 0))) {
          localTaint.get(file)?.add(name)
          changed = true
        }
      }
    }
  }
  for (const [file, s] of summaries) {
    for (const name of s.exports.keys()) if (exportedTaint(file, name)) tainted.get(file)?.add(name)
  }
  return tainted
}

/** `<unit file> imports <name> from <module>` for every unit-derived name a unit file imports. */
function unitContractOffenders(sources: ReadonlyMap<string, string>): string[] {
  const files = new Set(sources.keys())
  const derived = unitDerivedNames(sources)
  return [...sources]
    .filter(([file]) => isUnitContract(file))
    .flatMap(([file, text]) => {
      const { imports } = summarise(file, text, files)
      return [...imports.values()]
        .filter(i => isRegistryModule(i.from) || derived.get(i.from)?.has(i.name))
        .map(i => `${file} imports ${i.name} from ${i.from}`)
    })
}

/**
 * A file that only re-exports a contracts package's module: the stub left at a moved module's old
 * place for published plugins. The module itself stands in for it in the contracts tree.
 */
const STUB_LINE = new RegExp(
  `^export (?:\\*|\\{ default \\}) from '${PACKAGE_SCOPE.replace('/', '\\/')}(?:${CONTRACT_PACKAGES.join('|')})(?:/[^']*)?'$`
)
/** True when `file` under `root` is a stub (see `isStub`). */
const isStubFile = (root: string, file: string) =>
  isStub(readFileSync(path.join(root, file), 'utf8'))

function isStub(text: string): boolean {
  const lines = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(l => l.replace(/\/\/.*$/, '').trim())
    .filter(Boolean)
  return lines.length > 0 && lines.every(l => STUB_LINE.test(l))
}

/**
 * The contracts tree as one, key → text: `packages/shared/src` as `src/<path>`, and each contracts
 * package's `src/` as `<name>/src/<path>` once it exists, so a relative import resolves inside its
 * own package and a package import lands in it (`contractsTarget`). A stub is left out: the
 * module it re-exports stands in for it.
 */
function realSources(): Map<string, string> {
  const out = new Map<string, string>()
  for (const root of contractRoots()) {
    for (const f of sharedSources(root)) {
      const text = readFileSync(path.join(root, f), 'utf8')
      if (isStub(text)) continue
      out.set(treeKey(path.relative(REPO_ROOT, path.join(root, f)).split(path.sep).join('/')), text)
    }
  }
  return out
}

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

  it('names only zod and type-only @casl/ability from src/kit', () => {
    // A sibling is reached by a relative path in place and by its package's name once moved; a
    // stub left at a moved module's old place re-exports the package and holds nothing else.
    const sibling = (module: string) =>
      CONTRACT_PACKAGES.some(name => module === `${PACKAGE_SCOPE}${name}`)
    const offenders = specifiers()
      .filter(s => isKitRegistry(treeKey(path.relative(REPO_ROOT, path.join(s.root, s.file)))))
      .filter(s => !isStubFile(s.root, s.file))
      .filter(s => !(s.module === 'zod' || (s.module === '@casl/ability' && s.typeOnly)))
      .filter(s => !sibling(s.module))
      .map(s => `${s.file} imports ${s.module}`)
    expect(offenders).toEqual([])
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

  it('holds for every kit file that exists', () => {
    expect(
      kitClosureOffenders(realSources()),
      'A file under packages/shared/src/kit/ is the kit’s generic contract code: it must compile ' +
        'with no app registered, so it may not import the unit lists, a unit, or a composer — even ' +
        'type-only and even through a sibling. Take what you need as an argument or a type parameter.'
    ).toEqual([])
  })
})

/**
 * The same rule over the whole package: every file that is not app-owned could move into
 * `src/kit/` unchanged, because nothing it reaches — type-only edges included — reads a unit list.
 * What stays app-side is the unit lists and units, the five composers, and the files that only
 * re-export what a composer built; a contract that embeds a composed schema is a builder output
 * (`buildAgentContracts`, `buildFeatureContracts`), never a module importing a composer.
 */
function appReachOffenders(sources: ReadonlyMap<string, string>): string[] {
  return [...sources.keys()]
    .filter(f => !isAppOwned(f))
    .flatMap(root =>
      [...closureOf(sources, [root])].filter(isAppOwned).map(f => `${root} reaches ${f}`)
    )
}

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

  it('holds for every file that exists', () => {
    expect(
      appReachOffenders(realSources()),
      'A shared file outside the app side reaches a unit list. If it embeds a composed schema ' +
        '(`agentKeySchema`, `featureNameSchema`, a job envelope…), build it in the matching ' +
        '`src/kit/` builder and have the composer export it; if it only carries a key, use the ' +
        '`…BaseSchema`.'
    ).toEqual([])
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

  it('holds for every plugin, domain and example unit that exists', () => {
    expect(
      unitContractOffenders(realSources()),
      'A unit’s contract literal is part of the unit tuple every closed union is derived from; ' +
        'mentioning one of those unions makes the tuple refer to itself (TS2456, or a list that ' +
        'widens to `any`). Use the plain contracts (`FeatureDefinition`, `JobVariant`, the base ' +
        'schemas) instead.'
    ).toEqual([])
  })
})
