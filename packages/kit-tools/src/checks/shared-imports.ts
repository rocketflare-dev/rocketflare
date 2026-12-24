/**
 * The contracts-imports scanner (`shared-imports`, a kit check). `packages/shared` may import only
 * zod, its own siblings, type-only `@casl/ability` and `@ag-ui/core` — and so may the kit's
 * contracts package (`CONTRACT_PACKAGES` in `../repository/source-roots.mjs`:
 * `packages/kit-contracts`), held to the strict list. The reason is that both bundle into the
 * browser AND load in the CLI, so anything with a platform API in it breaks one of the two.
 *
 * Its other rules have the same shape: `packages/shared/src/plugins/**` never imports one of the
 * composers AT RUNTIME (a cycle through the plugin barrel, which crashes at module evaluation);
 * the kit's generic contracts never reach the app's unit lists; a unit's contract never imports a
 * type derived from the unit list (the tuple would refer to itself).
 *
 * One factory over a checkout (`sharedImportsScan(repoRoot)`), every rule a function of it. The
 * check over the checkout is `packages/kit-testkit/checks/config/shared-imports.test.ts`; the
 * rules over fixtures, and the kit's own layout, `apps/web/tests/kit-only/shared-imports-rules.test.ts`.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'
import { kitFile } from '../repository/kit-files.mjs'
import { CONTRACT_PACKAGES, listPackages, PACKAGE_SCOPE } from '../repository/source-roots.mjs'

/**
 * The scanner over `repoRoot`. `extraShared` names packages `packages/shared` may import beyond
 * the kit's list (the app's `kit-checks.ts`, `sharedImports`: a package → why).
 */
export function sharedImportsScan(
  repoRoot: string,
  extraShared: Readonly<Record<string, string>> = {}
) {
  const REPO_ROOT = repoRoot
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
    // The app's own additions (its `kit-checks.ts`, `sharedImports`): a package → why.
    ...Object.fromEntries(Object.keys(extraShared).map(name => [name, {}])),
  }

  /** The list a file under contracts root `root` is held to. */
  const allowedFor = (root: string): Allowed =>
    path.basename(root) === 'shared' ? SHARED_ALLOWED : CONTRACTS_ALLOWED

  /**
   * An installed plugin package (`@rocketflare/plugin-<id>`). `plugin add` writes its import in the
   * plugin barrel, and the dependency in the manifest (`file` null). `units.ts`, where the app
   * registers the roles a plugin offers, may name its `/contracts` entry and no other.
   */
  const PLUGIN_PACKAGE = /^@[^/]+\/plugin-[a-z][a-z0-9-]*$/
  const PLUGIN_BARREL = 'src/plugins/index.ts'
  const ROLES_FILE = 'src/units.ts'
  const pluginPackageAllowed = (
    root: string,
    module: string,
    file: string | null,
    specifier?: string
  ) =>
    path.basename(root) === 'shared' &&
    PLUGIN_PACKAGE.test(module) &&
    (file === null ||
      file === PLUGIN_BARREL ||
      (file === ROLES_FILE && specifier === `${module}/contracts`))

  /**
   * The modules that read the plugin barrel. Each one owns a set a plugin extends — agent keys, job
   * variants, CASL subjects, feature keys, the `access.changed` query-key roots — so each one is
   * already downstream of `plugins/index.ts`.
   */
  const COMPOSERS = ['ai/agents.ts', 'jobs.ts', 'permissions.ts', 'features.ts', 'realtime.ts']

  /**
   * Files that only RE-EXPORT what a composer built: `ai/agent-timeline.ts`, which publishes the
   * `agentRunTimelineSchema` `ai/agents.ts` composes.
   * Each is downstream of the unit lists exactly as a composer is, so the same two rules hold for
   * them: no plugin imports one at runtime, and no generic file reaches one.
   */
  const COMPOSED_REEXPORTS = ['ai/agent-timeline.ts']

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
        // `pnpm plugin remove --apply` deletes a plugin's files and the gate runs BEFORE any `git add`,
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
    /** As written, subpath included. */
    specifier: string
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
            found.push({ root, file, module: packageOf(module), specifier: module, typeOnly })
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
          specifier: m[1] as string,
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
        s =>
          !(s.module in allowedFor(s.root)) &&
          !pluginPackageAllowed(s.root, s.module, s.file, s.specifier)
      )
      .map(s => `${s.file} imports ${s.module}`)

  /** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */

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
   * A repo path's key in the contracts tree: `packages/shared/src/<path>` is `src/<path>`, a contracts
   * package's file is keyed by its path under `packages/` (its name, then `src/<path>`).
   */
  const treeKey = (repoPath: string) =>
    repoPath.startsWith('packages/shared/')
      ? repoPath.slice('packages/shared/'.length)
      : repoPath.slice('packages/'.length)

  /** A kit module's key in the contracts tree, by its kit key (`kit-contracts/registry/jobs`). */
  const kitKey = (key: string) => treeKey(kitFile(key, { repoRoot: REPO_ROOT }))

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

  /** The composer a resolved relative import names, or null. `./<name>` and `./<name>.ts` are the same file. */
  function composerOf(target: string): string | null {
    const bare = (c: string) => `src/${c.replace(/\.ts$/, '')}`
    return (
      [...COMPOSERS, ...COMPOSED_REEXPORTS, ...APP_CONTRACTS].find(
        c =>
          target === `src/${c}` ||
          target === bare(c) ||
          // a barrel is imported by its directory: `../../<dir>` is `src/<dir>/index.ts`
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

  /** `src/<name>` → the file it names: `src/<name>.ts` or `src/<name>/index.ts`, whichever exists in `files`. */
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
      for (const name of s.exports.keys())
        if (exportedTaint(file, name)) tainted.get(file)?.add(name)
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
        out.set(
          treeKey(path.relative(REPO_ROOT, path.join(root, f)).split(path.sep).join('/')),
          text
        )
      }
    }
    return out
  }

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

  return {
    contractRoots,
    sharedSources,
    specifiers,
    unlisted,
    allowedFor,
    CONTRACTS_ALLOWED,
    SHARED_ALLOWED,
    pluginPackageAllowed,
    COMPOSERS,
    COMPOSED_REEXPORTS,
    APP_CONTRACTS,
    FIXTURE,
    packageOf,
    specifiersIn,
    contractsTarget,
    treeKey,
    kitKey,
    isKitRegistry,
    isRegistryModule,
    relativeImports,
    composerOf,
    composerOffenders,
    resolveIn,
    isAppOwned,
    isUnitContract,
    closureOf,
    kitClosureOffenders,
    summarise,
    unitDerivedNames,
    unitContractOffenders,
    isStub,
    isStubFile,
    realSources,
    appReachOffenders,
    SHARED_ROOT,
  }
}
