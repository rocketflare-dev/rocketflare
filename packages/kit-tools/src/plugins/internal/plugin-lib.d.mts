/**
 * Hand-written types for `plugin-lib.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/plugin-lib.test.ts` is what typechecks against this.
 */
import type { Ledger, PluginUses, PublishedCrossing } from './surface.d.mts'
import type { Surface } from '../../upgrade/internal/upgrade-lib.d.mts'

export const PLUGIN_ID_RE: RegExp
export const RESERVED_PLUGIN_IDS: readonly string[]
export function pluginIdProblem(id: unknown): string | null
export function camelId(id: string): string

export type BarrelKind = 'shared' | 'server' | 'ui' | 'schema' | 'worker' | 'cli'
export interface BarrelDefinition {
  file: string
  /** `null` for the two `export *` barrels (`schema`, `worker`), which declare no tuple. */
  constName: string | null
  suffix: string | null
  /**
   * The "this file is still a module" marker an `export *` barrel falls back to when its last
   * plugin goes. Absent on the four list barrels, which always declare a const.
   */
  empty?: string
  specifier(id: string): string
  /** The file whose presence means the plugin ships this half. */
  half(id: string): string
}
export const BARRELS: Readonly<Record<BarrelKind, BarrelDefinition>>
export const BARREL_KINDS: readonly BarrelKind[]
/** The package subpath each barrel imports for a plugin package with no assembly file for it. */
export const PACKAGE_BARREL_SUBPATHS: Readonly<Record<BarrelKind, string>>
export function barrelExportName(kind: BarrelKind, id: string): string | null
/**
 * Where a barrel line points for a plugin: the fixed layout, or the plugin's scaffold assembly file
 * when its manifest declares one (`scaffold.assembly.server|ui|cli`).
 */
export function barrelTarget(
  kind: BarrelKind,
  id: string,
  manifest?: unknown
): { specifier: string; half: string }
export function barrelLines(kind: BarrelKind, id: string, manifest?: unknown): string[]
export function hasBarrelLine(
  text: string,
  kind: BarrelKind,
  id: string,
  manifest?: unknown
): boolean
export function tupleEntries(text: string, constName: string): string[]
export function addBarrelLine(text: string, kind: BarrelKind, id: string, manifest?: unknown): string
export function removeBarrelLine(
  text: string,
  kind: BarrelKind,
  id: string,
  manifest?: unknown
): string

/** One line a plugin declares for a core file it may not edit itself (D31). */
export interface CoreEdit {
  /** Repo-relative path of the core file, e.g. `apps/web/vite.config.ts`. */
  file: string
  /** Insert after the first line CONTAINING this text; anchored, never a line number. */
  after: string
  /** The line(s) to insert, at the anchor's indentation. */
  lines: string[]
}
export function applyCoreEdits(text: string, edits: CoreEdit[]): string
export function revertCoreEdits(text: string, edits: CoreEdit[]): string
/** `revertCoreEdits`, keeping one copy of every line `hostOwns` claims; returns those it kept. */
export function revertCoreEditsKeeping(
  text: string,
  edits: CoreEdit[],
  hostOwns?: (line: string) => boolean
): { text: string; kept: string[] }
/** True for a vite dev-proxy entry on a path the kit reserves (`/mcp`, `/oauth`, discovery). */
export function kitOwnsCoreLine(file: string, line: string): boolean
/** The `hostOwns` predicate: the kit's copy of the file, a reserved path, or another plugin's edit. */
export function coreLineOwner(
  file: string,
  options?: { kitText?: string | null; otherEdits?: CoreEdit[] }
): (line: string) => boolean
export function partialCoreEdits(text: string, edits: CoreEdit[]): string[]
/** Where a declared core-edit line sits, as itself or as the lines a formatter wrapped it into. */
export function findEditLine(lines: string[], line: string): { start: number; end: number } | null
export function coreEditsByFile(manifest: { coreEdits?: CoreEdit[] }): Map<string, CoreEdit[]>

export type FileRole = 'copy' | 'note' | 'fragment' | 'meta' | 'repo-only' | 'seed' | 'refused'
export const FILE_ROLES: readonly FileRole[]
export function pluginRoots(id: string): string[]
/** A tree plugin's roots, or a plugin package's (`package` set on the manifest or surface). */
export function pluginRootsOf(manifest: { id?: string; package?: unknown } | null | undefined, id?: string): string[]
export const PLUGIN_MANIFEST_FILE: string
export interface FileClassification {
  role: FileRole
  reason?: string
  target?: string
  root?: string
  /** Set when the file belongs to a declared skill (`skills/<dir>/…` → `.claude/skills/<dir>/…`). */
  skill?: string
  /** Set on a `seed`: the declared `hostFiles` path the file falls under. */
  hostFile?: string
}
export function classifyPluginFile(
  relPath: string,
  id: string,
  options?: { skills?: readonly string[]; hostFiles?: readonly HostFile[] }
): FileClassification

/** `.claude/settings.json` — where a plugin's Claude Code hooks are merged. */
export const CLAUDE_SETTINGS_FILE: string
export const CLAUDE_HOOK_EVENTS: readonly string[]
export const MAX_CLAUDE_HOOK_TIMEOUT: number
/** One declared hook, flattened: `claudeHooks[event][]`. */
export interface ClaudeHook {
  event: string
  matcher?: string
  command: string
  timeout?: number
}
export function parseClaudeHookCommand(command: unknown): { dir: string; script: string } | null
export function claudeHookOwner(command: unknown, ids: readonly string[]): string | null
export function pluginClaudeHooks(manifest: unknown): ClaudeHook[]
export function claudeHookProblems(manifest: unknown): string[]
export function ownedClaudeHooks(
  settings: unknown,
  id: string,
  installedIds?: readonly string[]
): ClaudeHook[]
/** `text` null means "no file" — the input when absent, the output when nothing is left. */
export function setClaudeHooks(
  settingsText: string | null,
  id: string,
  hooks: readonly ClaudeHook[],
  options?: { installedIds?: readonly string[] }
): { text: string | null; added: ClaudeHook[]; removed: ClaudeHook[] }
export function describeClaudeHook(hook: ClaudeHook): string

/** One `hostFiles` entry: seeded at `path` from `from` (a file or a directory) in the plugin repo. */
export interface HostFile {
  path: string
  from: string
}
export function hostFileRoots(id: string): string[]
export function pluginHostFiles(manifest: unknown): HostFile[]
export function hostFileProblems(manifest: unknown): string[]
export function hostFileTarget(
  relPath: string,
  hostFiles: readonly HostFile[]
): { target: string; entry: HostFile } | null

/** `.claude/skills/` — where a plugin's declared skills land in a host. */
export const SKILLS_ROOT: string
export function pluginSkillDirs(manifest: { skills?: unknown } | null | undefined): string[]
export function skillTarget(dir: string): string
export function skillDirProblem(id: string, dir: unknown): string | null
export function skillFrontmatter(
  text: string
): { name: string | null; description: string | null } | null
export function skillFileProblems(dir: string, text: string | null | undefined): string[]
export function undeclaredSkillDirs(
  id: string,
  declared: readonly string[],
  hostDirs: readonly string[],
  installedIds?: readonly string[]
): string[]

/**
 * The binding types provisioning can write. Pinned against
 * `packages/kit-tools/src/provision/internal/plugin-resources.ts`'s `SUPPORTED_PLUGIN_BINDING_TYPES` by
 * `plugin-lib.test.ts` — one is TypeScript, one has to be loadable from a plain `.mjs` script.
 */
export const SUPPORTED_PLUGIN_BINDING_TYPES: readonly [
  'kv',
  'queue',
  'r2',
  'workflow',
  'durable_object',
  'images',
]
/** The subset an account must CREATE; `wrangler deploy` registers the other two from the toml. */
export const CREATED_PLUGIN_BINDING_TYPES: readonly ['kv', 'queue', 'r2']
/** The types whose block names a class exported from the Worker entry (the sixth barrel). */
export const CLASS_PLUGIN_BINDING_TYPES: readonly ['workflow', 'durable_object']
/** The types carrying an account-scoped resource name, which must differ between environments. */
export const NAMED_PLUGIN_BINDING_TYPES: readonly ['kv', 'queue', 'r2', 'workflow']
/** The types whose block is a binding name and nothing else, identical in both tomls. */
export const BARE_PLUGIN_BINDING_TYPES: readonly ['images']
export const DO_STORAGE_KINDS: readonly ['sqlite', 'none']
export function pluginPlatformProblems(manifest: PluginManifest): string[]
export function publicSitesProblems(manifest: {
  publicSites?: { hostsVar?: unknown }
  vars?: unknown[]
}): string[]
export function imagesBindingProblems(
  manifest: { bindings?: Array<{ type?: string }> },
  installedManifests?: ReadonlyArray<{ id?: string; bindings?: Array<{ type?: string }> }>
): string[]

/** `[assets] run_worker_first` while an installed plugin serves public sites. */
export const PUBLIC_SITES_WORKER_FIRST: readonly ['/*', '!/assets/*', '!/site-assets/*']
export const PUBLIC_SITES_NOT_FOUND_HANDLING: 'none'
export function pluginAppOwned(manifest: { appOwned?: unknown } | null | undefined): string[]
export function isAppOwnedPath(file: string, owned: readonly string[]): boolean
export function appOwnedProblems(manifest: {
  id?: string
  anchor?: string
  paths?: string[]
  appOwned?: unknown
}): string[]
export function declaresPublicSites(manifest: { publicSites?: unknown } | null | undefined): boolean
export function tomlArrayExtent(text: string, key: string): { start: number; end: number } | null
export function isWorkerFirstAll(text: string): boolean
export function applyWorkerFirstAll(text: string): string
export function revertWorkerFirstAll(text: string): string
export function missingWorkerFirstPatterns(text: string, prefixes: readonly string[]): string[]
export function workerFirstPatterns(prefixes: readonly string[]): string[]
export function markReprovision(text: string): string
export function awaitsReprovision(text: string): boolean
export function settleReprovision(text: string, prefixes: readonly string[]): string
/** `run_worker_first` without the patterns of `dropped` API prefixes (one kept for a kit path). */
export function pruneWorkerFirst(text: string, dropped: string[]): { text: string; removed: string[] }
/** Which of `targets` the `files` still import, as the upgrade leaves them (`read`). */
export function importersOf(
  targets: readonly string[],
  files: readonly string[],
  read: (file: string) => string | Buffer | null
): Map<string, string[]>
/** The kit's own `[triggers] crons` as shipped: the fallback when no kit package can be read. */
export const KIT_CRONS: readonly string[]
/** The cron keys of every `scheduledTasks` object literal in a unit's source. */
export function scheduledTaskKeys(source: string): string[]
/** The crons the kit units under `packages/kit-*\/src` declare, always with KIT_CRONS; null with no kit packages. */
export function kitCronsIn(repoRoot: string): string[] | null
/** The expressions a manifest's `crons` declare. */
export function manifestCrons(manifest: unknown): string[]
/** Does a five-field cron fire more often than once an hour (any minute field but one value)? */
export function isSubHourlyCron(expression: string): boolean
/** The warning for a sub-hourly cron, or null. */
export function subHourlyCronProblem(expression: string): { problem: string; fix: string } | null
/** Crons `before` declared that `after` does not and no other unit, the kit or `protectedCrons` keeps. */
export function droppedCrons(
  before: unknown,
  after: unknown,
  options?: {
    others?: unknown[]
    protectedCrons?: readonly string[]
    kitCrons?: readonly string[]
  }
): string[]
/** `[triggers] crons` without the `dropped` entries. */
export function pruneCrons(text: string, dropped: readonly string[]): { text: string; removed: string[] }
export function restoreWorkerFirst(
  text: string,
  prefixes: readonly string[]
): { text: string; lost: string[] }
export function reprovisionStep(lost: readonly string[]): PlanStep
/** `plugin-<id>-v<n>` — append-only, host-owned, never renumbered. */
export function pluginMigrationTag(pluginId: string, n?: number): string
export function nextPluginMigrationTag(
  existingTags: readonly string[],
  pluginId: string
): string

/** A required peer plugin: an id alone asks for presence, `minVersion` adds a FLOOR. */
export type PluginRequirement = string | { id: string; minVersion?: string | null }
export interface PluginRequires {
  surfaces?: string[]
  plugins?: PluginRequirement[]
}
export interface PluginManifest {
  id: string
  label?: string
  version?: string
  repo?: string
  subdir?: string
  anchor?: string
  /**
   * The oldest kit release this plugin supports — ONE version, no ceiling, and a TOP-LEVEL key.
   *
   * It replaces `requires.kit`, which was a semver range and therefore a prediction about kits
   * that did not exist yet. Which future kit still fits is measured by `uses` against the kit's
   * ledger instead of guessed at here.
   */
  minKit?: string
  /**
   * What this plugin uses of the host surface: `{ [entry]: [symbol names] }`.
   *
   * **Derived, never hand-written** — `pnpm plugin export` writes it from the plugin's own
   * imports. It is one side of the set difference that replaced `requires.pluginApi`.
   */
  uses?: PluginUses
  /**
   * `{ "<entry>#<name>": "<hash>" }`: the kit's row hash, at export, of every symbol in `uses` and
   * every type those reach. Written by `pnpm plugin export` beside `uses` where the kit's plugin
   * ledger exists; absent on every release exported before it (checked by name only).
   */
  hashes?: Record<string, string>
  paths?: string[]
  registries?: string[]
  /** Skill directories shipped at `skills/<dir>/`, each `<id>` or `<id>-*`; land in `.claude/skills/`. */
  skills?: string[]
  /** Claude Code hooks merged into `.claude/settings.json`, each running a script in a declared skill. */
  claudeHooks?: Record<string, Array<{ matcher?: string; command: string; timeout?: number }>>
  /** Files seeded once into `docs/<id>/`, `apps/web/public/<id>/` or `apps/web/src/host/<id>/`. */
  hostFiles?: HostFile[]
  /** D42: the events its shared entry declares, each `<id>.<name>` (never `kit.`). */
  events?: string[]
  requires?: PluginRequires
  dependencies?: Record<string, Record<string, string>>
  bindings?: Array<{
    type: string
    binding?: string
    /** The account-scoped half; absent on a `durable_object`, which creates no resource. */
    name?: string
    consumer?: boolean
    /** `workflow` / `durable_object`: the class the sixth barrel re-exports into `worker.ts`. */
    className?: string
    /** `durable_object` only, and required there — it picks new_sqlite_classes vs new_classes. */
    storage?: string
  }>
  crons?: Array<string | { cron: string; task?: string }>
  apiPrefixes?: string[]
  vars?: Array<string | { key?: string; name?: string; example?: string; secret?: boolean }>
  workerExports?: string[]
  schema?: { tables?: string[]; rlsExcluded?: string[] }
  migrations?: string[]
}

/** The installed plugins a move to kit `version` would leave unsupported (vendored ones exempt). */
export function unsupportedForKit(
  plugins: Array<{
    id: string
    source?: { repo?: string; subdir?: string } | null
    minKit?: string | null
  }>,
  at: { kitRepo?: string | null; version?: string | null }
): Array<{ id: string; minKit?: string | null }>

/**
 * A plugin's declared floor. **Top level only** — a fallback to `requires.minKit` would disagree
 * with `.github/workflows/plugin-ci.yml`, which reads the top-level key and nothing else.
 */
export function floorOf(m: { minKit?: string | null } | null | undefined): string | null

export function checkRequirements(input: {
  requires?: PluginRequires
  /** The plugin's floor. Omitted or null, no kit version is checked against it. */
  minKit?: string | null
  /** What the plugin uses of the host surface; with `ledger`, the observed compatibility check. */
  uses?: PluginUses | null
  /** The kit's ledger. Omitted or null, the surface is not checked — the CALLER owns that. */
  ledger?: Ledger | null
  kitVersion: string
  presentSurfaces?: readonly string[]
  installedPlugins?: ReadonlyArray<{ id: string; version?: string | null }>
  vendored?: boolean
}): string[]
export function parsePluginRequirement(entry: PluginRequirement): {
  id: string
  minVersion: string | null
}
/**
 * Re-exported from `upgrade-lib.mjs`, which owns the one implementation (two that disagreed about
 * a normalised URL is exactly the bug this removed).
 */
export { isVendored } from '../../upgrade/internal/upgrade-lib.d.mts'

export function buildPluginSurface(
  manifest: PluginManifest,
  source: {
    repo: string
    subdir?: string
    commit?: string | null
    at: string
    /** Per host package, the names this install brought in (`newlyAddedDependencies`). */
    addedDependencies?: Record<string, string[]>
  }
): Surface
export function surfaceDirectories(surface: Surface): string[]
export function pluginCodeDirectories(surface: Surface): string[]
export function pluginAnchor(manifest: { id: string; anchor?: string }): string
export function manifestPathProblems(
  manifest: object | null | undefined,
  id?: string
): { field: string; path: string; problem: string }[]
export function archiveSql(id: string, tables: readonly string[]): string

export interface AddPlan {
  manifest: PluginManifest
  source: { repo: string; subdir?: string; ref?: string | null; commit?: string | null }
  host: { label: string; kitVersion: string; recordsIn: string; translated: boolean }
  vendored: boolean
  problems: string[]
  /** Hash drift that does not stop the install: a changed shape, a deprecated row. */
  hashWarnings?: string[]
  /** How the plugin was compared with the kit's API table (by hash, or by name and why). */
  apiNotes?: string[]
  files: Array<{ path: string } & FileClassification>
  byRoot: Record<string, number>
  barrels: BarrelKind[]
  /** Dependencies the host, or a peer plugin, already pins at another range. */
  clashes?: readonly DependencyClash[]
  /** Each host file the install seeds (`seed`) or finds already there (`keep`). */
  hostSeeds?: ReadonlyArray<{ target: string; state: 'seed' | 'keep' }>
  /** Whether `.claude/settings.json` exists; false prints "which is created" beside the hooks. */
  settingsExists?: boolean
  verify?: string | null
}
export function renderAddPlan(plan: AddPlan): string[]

/**
 * What a step costs somebody (D31). `declarative` never appears in a plan — the tooling does it —
 * so the only two a reader ever sees are `agent` (an instruction PLUS a check) and `human` (a
 * decision the tooling stops for).
 */
export type StepKind = 'declarative' | 'agent' | 'human'
export const STEP_KINDS: readonly StepKind[]
export interface PlanStep {
  kind: StepKind
  /** Stable across runs, so a caller can key on it (`secret-value:APPROVALS_TOKEN`). */
  id: string
  title: string
  /** The exact command, or the exact edit, with nothing left to infer. */
  command: string
  /** What is observably true afterwards. */
  expect: string
  /** What proves it — a command for an `agent` step, a judgement for a `human` one. */
  assert: string
}
export function planSteps(
  manifest: PluginManifest,
  options?: { fragments?: readonly string[]; clashes?: readonly DependencyClash[] }
): PlanStep[]
export function removeSteps(
  manifest: PluginManifest,
  options?: {
    archive?: boolean
    migrationTag?: string | null
    lostPatterns?: readonly string[]
  }
): PlanStep[]
export function renderSteps(steps: readonly PlanStep[], heading?: string): string[]
/** The version of every `pnpm plugin … --json` document and of `plan.json`: their first key. */
export const PLUGIN_JSON_OUTPUT_FORMAT: 1
export function addPlanJson(plan: AddPlan): Record<string, unknown>
export function renderList(
  surfaces: readonly Surface[],
  options?: {
    sidecarIds?: readonly string[]
    api?: ReadonlyMap<string, string>
    /** A shape column (`package, sealed` …, else `tree`), shown when any entry is given. */
    kinds?: ReadonlyMap<string, string>
    /** The app's own tree plugins: their source column reads `this app's own`. */
    appOwned?: ReadonlySet<string>
  }
): string[]

/** Why an installed tree plugin is the app's own, or null (see the module). */
export function appOwnedTreeReason(
  surface: Surface,
  options?: { kitRepo?: string | null; remotes?: readonly string[] }
): string | null

// ---------------------------------------------------------------- the catalogue

/** The repositories `plugin list --available` reads, at their newest tag. */
export const PLUGIN_CATALOGUES: readonly { repo: string; commercial: boolean }[]
export const PLUGIN_CATALOGUE_URL: string
export function repoDisplayName(repo: string): string
export function readmeLede(text: string | null | undefined): string | null
export interface CatalogueEntry {
  id: string
  label: string
  version: string | null
  subdir: string
  description: string
  /** `package` for a plugin package (`plugin.json` beside `package.json`); absent for one copied in. */
  shape?: 'package'
  /** The release tag this entry was read at (the catalogue's own, or the plugin's `<id>-vX.Y.Z`). */
  tag?: string
}
export function catalogueEntries(
  files: readonly string[],
  read: (rel: string) => string | null
): CatalogueEntry[]
/** The files the catalogue reads, so a mirror can fetch them in one round trip. */
export function catalogueReads(files: readonly string[]): string[]
export interface LicenceTerms {
  file: string
  url: string | null
}
export function licenceTerms(
  files: readonly string[],
  read: (rel: string) => string | null,
  where: { repo: string; ref: string }
): LicenceTerms | null
export interface Catalogue {
  repo: string
  /** The newest lockstep `X.Y.Z` tag, else the first per-plugin one. */
  tag: string
  commercial: boolean
  licence?: LicenceTerms | null
  plugins: CatalogueEntry[]
}
export function renderCatalogue(
  catalogues: readonly Catalogue[],
  installed?: readonly Surface[]
): string[]
export function catalogueJson(
  catalogues: readonly Catalogue[],
  installed?: readonly Surface[]
): Record<string, unknown>

// ---------------------------------------------------------------- the audit

/** One finding, in the shape an agent can act on: file, where in it, what, and the exact edit. */
export interface Diagnostic {
  file: string
  /** 1-based, and present only when the complaint is AT a place in that file. */
  line?: number | null
  problem: string
  fix: string
}
export function renderDiagnostic(d: Diagnostic): string
export function jsonKeyLine(source: string, keyPath: string): number | null

/** Everything wrong with a manifest, each naming the FIELD and its legal values. */
export function pluginSecretProblems(
  manifest: unknown,
  options?: { allowedSecretNames?: readonly string[] }
): Array<{ field: string; problem: string; fix: string }>
export function pluginDeclaredSecrets(
  manifest: unknown
): Array<{ key: string; description: string | null }>
export function pluginManifestProblems(
  manifest: unknown,
  options?: { allowedSecretNames?: readonly string[] }
): Array<{ field: string; problem: string; fix: string }>
/** The dev wiring a manifest declares, as plan lines. */
export function devPlanLines(manifest: unknown): string[]

/**
 * The value names a `worker-exports.ts` exports. `opaque` when it carries an `export *`, whose
 * names cannot be known without resolving the module — both directions are skipped for one.
 */
export function workerExportNames(
  source: string,
  fileName?: string
): { names: string[]; opaque: boolean }

/** Structural evidence that a test file proves cross-tenant isolation. */
export interface IsolationEvidence {
  /** `describe('… isolation …')` or the equivalent. */
  named: boolean
  /** Names a SECOND organisation (`otherTenant`, `tenantB`…). */
  secondTenant: boolean
  /** How many tenants the file creates. */
  tenantsCreated: number
  ok: boolean
}
export function isolationEvidence(
  source: string,
  fileName?: string,
  options?: { imported?: Map<string, number> }
): IsolationEvidence
/** The tenant-making helpers a test-support source defines: name → organisations per call. */
export function tenantMakers(
  source: string,
  fileName?: string,
  imported?: Map<string, number>
): Map<string, number>
export function relativeImports(
  source: string,
  fileName?: string
): { specifier: string; names: [string, string][] }[]
/** `isolationEvidence`, following the test's relative imports to its helpers (`hops` deep). */
export function isolationEvidenceFollowing(
  file: string,
  read: (file: string) => string | null,
  options?: { within?: (file: string) => boolean; hops?: number }
): IsolationEvidence

/**
 * Where an install's `subdir` comes from, in precedence order.
 *
 * `||` and not `??`: a manifest shipping `"subdir": ""` is nullish-coalescing's blind spot, and it
 * beat an explicit `--subdir` — recording the surface as root-relative and breaking the next
 * `plugin upgrade`, which diffs against that path.
 */
/**
 * Whether a source DECLARES `name` as a property or method rather than mentioning it. Comments are
 * stripped first — a doc comment saying a hook is absent otherwise satisfies a substring search.
 */
export function declaresProperty(source: string, name: string, fileName?: string): boolean

export interface UnresolvedPluginImport {
  file: string
  line: number | null
  specifier: string
  message: string
}

export function loadProjectCompilerOptions(
  tsconfigPath: string,
  options?: { ts?: typeof import('typescript6') }
): import('typescript6').CompilerOptions

export function findProjectTsconfig(filePath: string, repoRoot?: string): string

export function unresolvedPluginImports(
  files: string[] | Record<string, string>,
  options?: {
    repoRoot?: string
    tsconfigPath?: string
    compilerOptions?: Record<string, unknown>
  }
): UnresolvedPluginImport[]

/** Places in the repository a plugin could reach into; anything else is a third-party package. */
export const PLUGIN_HOST_ROOTS: readonly string[]
export function isPluginFile(repoPath: string): boolean
export const HOST_FILES_DIR: string
export function hostDirIdOf(repoPath: string): string | null
/** The host module an import reaches past the declared entries, or null when it is allowed. */
export function pluginImportCrossing(
  importer: string,
  specifier: string,
  line?: number
): { target: string; message: string } | null
/** True for a plugin package's registry file, `packages/plugin-<id>/src/registry.test-d.ts`. */
export function isPluginRegistryFile(file: string): boolean
/** The import rule as one message, or null. */
export function pluginImportIssue(importer: string, specifier: string, line?: number): string | null
export interface PluginImportFinding {
  file: string
  line: number
  specifier: string
  target: string
  message: string
  /** The published crossing covering this release: reported, never failed. Null is a failure. */
  recorded: PublishedCrossing | null
}
export function pluginImportFindings(
  files: readonly string[],
  read: (file: string) => string,
  options?: {
    pluginId?: string
    version?: string | null
    crossings?: readonly PublishedCrossing[]
  }
): PluginImportFinding[]
export interface DeprecatedServerMember {
  name: string
  replacement: string
  fix: string
}
export const DEPRECATED_SERVER_MEMBERS: readonly DeprecatedServerMember[]
export function deprecatedServerMembers(source: string): DeprecatedServerMember[]

export const TOOL_NAME_RE: RegExp
export const CORE_TOOL_NAMES: readonly string[]
export function isReservedPluginPath(path: string): boolean
export function reservedMountPaths(source: string): string[]
export function stringConstants(source: string): Map<string, string>
export interface DeclaredTool {
  name: string | null
  title: string | null
  description: string | null
}
export function declaredTools(source: string, constants?: Map<string, string>): DeclaredTool[]
export interface ToolProblem {
  severity: 'fail' | 'warn'
  pluginId: string
  file: string
  tool: string
  kind: string
  problem: string
  fix: string
}
export function toolProblems(
  declarations: readonly { pluginId: string; file: string; tools: readonly DeclaredTool[] }[]
): ToolProblem[]
export interface DeclaredToolEgress {
  name: string | null
  /** The `defineTool({ … })` call writes an `egress:` key. */
  answers: boolean
  /** The literal `egress` / `readsContent` values, `null` when not a literal or absent. */
  egress?: boolean | null
  readsContent?: boolean | null
  /** `requiresApproval: true`. */
  approval?: boolean
  /** An `egressGuard` source rule or an `egressAccepted` reason answers it. */
  answered?: boolean
}
export interface UnitToolDeclaration {
  pluginId: string
  kind?: string
  file: string
  tools: DeclaredToolEgress[]
}
/** Every `defineTool` declaration in each plugin's and domain's own source tree. */
export function unitToolDeclarations(
  root: string,
  units: readonly { kind: string; id: string }[]
): UnitToolDeclaration[]
/** The static half of the egress check: which `defineTool` calls answer `egress`. */
export function declaredToolEgress(
  source: string,
  constants?: Map<string, string>
): DeclaredToolEgress[]
/** What `apps/web/scripts/tool-egress.ts` prints: each tool as its builder returned it. */
export interface ToolEgressReport {
  tools: {
    kind: string
    unit: string
    tool: string
    egress?: boolean
    readsContent?: boolean
    requiresApproval?: boolean
    /** A source rule or a recorded acceptance answers it (absent from an older kit's report). */
    answered?: boolean
  }[]
  unreadable: { kind: string; unit: string; error: string }[]
  /** Each unit as the check called it (absent from a report by an older kit). */
  units?: { kind: string; unit: string; builder: boolean; returned: number | null }[]
}
/** A plugin server entry declares `tools` or `agentTools`. */
export function declaresToolBuilder(source: string): boolean
export interface EgressProblem {
  severity: 'fail'
  unit: string
  tool: string
  file: string
  kind: 'egress' | 'egress-unverifiable'
  problem: string
  fix: string
}
/**
 * One failure per tool with no `egress` answer — from the values, and statically for every defined
 * tool the values did not show — plus one per plugin with a builder neither read could see into.
 */
export function egressProblems(
  report: ToolEgressReport | null,
  declarations?: readonly {
    pluginId: string
    kind?: string
    file: string
    tools: readonly DeclaredToolEgress[]
  }[],
  builders?: readonly { pluginId: string; builder: boolean }[]
): EgressProblem[]
/** One finding of the value check's `governance` list (`inventory.ts`, `governanceFindings`). */
export interface GovernanceFinding {
  kind: 'trifecta' | 'autonomy'
  unit: string
  unitKind?: 'core' | 'plugin' | 'domain'
  agent?: string
  message: string
}
export interface GovernanceProblem {
  /** `fail` for the trifecta, `warn` for an agent's ceiling. */
  severity: 'warn' | 'fail'
  /** `<unit>:trifecta` or `<unit>:autonomy:<agent>`. */
  id: string
  file: string
  problem: string
  fix: string
}
export function governanceProblems(
  report: (Partial<ToolEgressReport> & { governance?: readonly GovernanceFinding[] }) | null,
  declarations?: readonly UnitToolDeclaration[]
): GovernanceProblem[]
/** The trifecta over the tools only the static `defineTool` read saw. */
export function staticTrifectaFindings(
  report: (Partial<ToolEgressReport> & { governance?: readonly GovernanceFinding[] }) | null,
  declarations?: readonly UnitToolDeclaration[]
): GovernanceFinding[]
export interface UploadBodyProblem {
  severity: 'warn'
  pluginId: string
  file: string
  line: number
  kind: 'upload-body-cap'
  problem: string
  fix: string
}
/** A route reading a form body in a plugin that declares nothing lifting the 1 MB body cap. */
export function uploadBodyProblems(
  pluginId: string,
  sources: readonly { file: string; text: string }[]
): UploadBodyProblem[]

export function resolveSubdir(input: {
  flag?: string | null
  manifest?: string | null
  source?: string | null
}): string

/** A workspace `package.json` as read off disk — only the two sections a range can live in. */
export interface HostPackageJson {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

/** `have` admits only versions `range` admits too (`^2.3.0` within `^2.2.4`). */
export function rangeWithin(have: string, range: string): boolean
/** Per host package, the declared dependencies the host lacks or holds outside the declared range. */
export function dependenciesToInstall(
  manifest: PluginManifest,
  packageJsons?: Record<string, HostPackageJson | null>
): Record<string, Record<string, string>>
/** A `package.json` text with each named dependency set to the given range, where it is listed. */
export function pinDeclaredRanges(source: string, ranges?: Record<string, string>): string

/** A declared dependency the host package does not have, or has outside the declared range. */
export interface DependencyIssue {
  pkg: string
  name: string
  /** What the plugin declares. */
  range: string
  /** What the host has — `null` when the package is absent altogether. */
  have: string | null
}
export function missingDependencies(
  manifest: PluginManifest,
  packageJsons?: Record<string, HostPackageJson | null>
): DependencyIssue[]

/** A dependency two things want at different ranges. */
export interface DependencyClash {
  pkg: string
  name: string
  /** What the plugin being installed wants. */
  range: string
  /** Who already holds a different one — a `package.json` path, or a peer plugin. */
  holder: string
  theirs: string
}
export function dependencyClashes(
  manifest: PluginManifest,
  context?: {
    packageJsons?: Record<string, HostPackageJson | null>
    installed?: ReadonlyArray<{ id: string; dependencies?: Record<string, Record<string, string>> }>
  }
): DependencyClash[]
export function describeClash(clash: DependencyClash): string

/** One declared dependency whose declaration an upgrade changes, and what the upgrade does to it. */
export interface DependencyChange {
  pkg: string
  name: string
  change: 'added' | 'changed' | 'removed'
  /** The range the installed version declared, or null (added). */
  from: string | null
  /** The range the new version declares, or null (removed). */
  to: string | null
  /** What the host `package.json` holds now, or null. */
  have: string | null
  /** install (pnpm add + the declared range) · none (already satisfied / absent) · remove · keep. */
  action: 'install' | 'none' | 'remove' | 'keep'
  reason: string | null
}
export interface DependencyDelta {
  changes: DependencyChange[]
  /** Per host package, name → the range to install. */
  install: Record<string, Record<string, string>>
  /** Per host package, the names to remove. */
  remove: Record<string, string[]>
  /** Installs that would sit outside another installed plugin's declared range: refused. */
  clashes: DependencyClash[]
}
/** The dependency changes between a plugin's installed manifest and the one an upgrade brings. */
export function dependencyDelta(
  before: PluginManifest | null | undefined,
  after: PluginManifest | null | undefined,
  context?: {
    packageJsons?: Record<string, HostPackageJson | null>
    installed?: ReadonlyArray<{ id: string; dependencies?: Record<string, Record<string, string>> }>
    /**
     * Per host package, the names some plugin brought in (`addedByPlugins`). A removed declaration
     * is removed from the host only when its name is here; null (the plugin has no record) keeps
     * every one.
     */
    addedByPlugins?: Record<string, string[]> | null
  }
): DependencyDelta
/** The `addedDependencies` record after `delta` is applied: installs into a host that lacked the package join, removals leave. */
export function nextAddedDependencies(
  record: Record<string, string[]> | null | undefined,
  delta: Pick<DependencyDelta, 'changes'> | null | undefined
): Record<string, string[]>
/** Per host package, the names in `install` the host does not declare at all. */
export function newlyAddedDependencies(
  install?: Record<string, Record<string, string>>,
  packageJsons?: Record<string, HostPackageJson | null>
): Record<string, string[]>
/** The union of every plugin surface's `addedDependencies`; null when `id`'s surface has no record. */
export function addedByPlugins(
  surfaces?: ReadonlyArray<{ id: string; addedDependencies?: Record<string, string[]> }>,
  id?: string
): Record<string, string[]> | null
export function renderDependencyDelta(delta: DependencyDelta): string[]
/** A `package.json` text without the named dependencies, in either section. */
export function withoutDependencies(source: string, names?: readonly string[]): string

/** A table two installed plugins both declare, reported once per plugin involved. */
export interface TableClash {
  table: string
  /** The plugin this entry is filed against. */
  id: string
  /** The other plugins declaring the same name, sorted. */
  others: string[]
}
export const EVENT_NAME_RE: RegExp
export function eventNameProblem(pluginId: string, name: unknown): string | null
export function eventClashes(
  manifests?: readonly ({ id?: string; events?: unknown } | null | undefined)[]
): { event: string; id: string; others: string[] }[]
export function undeclaredManifestEvents(events?: readonly unknown[], sharedSource?: string): string[]
export function tableClashes(
  manifests?: ReadonlyArray<PluginManifest | null | undefined>
): TableClash[]
