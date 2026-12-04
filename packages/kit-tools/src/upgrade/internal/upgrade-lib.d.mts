/**
 * Hand-written types for `upgrade-lib.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `packages/kit-tools/tests/config/upgrade-lib.test.ts` is what typechecks against this.
 */
import type { Names } from '../../setup/internal/rename-lib.d.mts'

export function globToRegExp(glob: string): RegExp
export function matchesAny(relPath: string, globs: readonly string[]): boolean
export function localEditFor(
  manifest: { localEdits?: unknown[] } | null | undefined,
  relPath: string
): { kind: string; reason: string } | null

export type SurfaceKind = 'example' | 'optional-feature' | 'plugin'
export interface PluginSource {
  /** Canonical git URL — never null for a `kind: 'plugin'` surface. */
  repo: string
  subdir?: string
  version?: string
  commit?: string | null
}
export interface Surface {
  id: string
  kind: SurfaceKind
  label: string
  /** Presence of this one file decides whether the surface is in the app at all. */
  anchor: string
  paths: string[]
  registries: string[]
  /** `kind: 'plugin'` only (D31): where the plugin came from. */
  source?: PluginSource
  installedAt?: string
  /**
   * The oldest kit release this plugin supports — one version, no ceiling (D31). `null` when the
   * plugin declared none, which means no kit version is ever checked against it.
   */
  minKit?: string | null
  requires?: {
    surfaces?: string[]
    plugins?: Array<string | { id: string; minVersion?: string | null }>
  }
  /**
   * `kind: 'plugin'` only: per host package, the dependencies this plugin brought into the host
   * (absent before it). Missing on a plugin installed by kit 0.17.1 or earlier — `plugin upgrade` then removes
   * none of its packages.
   */
  addedDependencies?: Record<string, string[]>
  /**
   * `kind: 'plugin'` only: globs over the host files it seeded (`hostFiles`). Not in `paths`,
   * because `remove` deletes those and these are the developer's.
   */
  hostFiles?: string[]
  history?: HistoryEntry[]
}
export interface KitBlock {
  name: string
  repo: string
  version: string
  commit: string | null
}
export interface AppBlock {
  slug: string
  display: string
  domain: string
}
export interface HistoryEntry {
  from: string
  to: string
  at: string
}
export interface Manifest {
  /** Prose for whoever finds this file and wonders what it is. */
  $purpose: string
  /** Prose saying what deleting it costs, and how to recover. */
  $doNotDelete: string
  kit: KitBlock
  /** `null` in the kit itself; the derived names in an adopted copy. */
  app: AppBlock | null
  history: HistoryEntry[]
  surfaces: Surface[]
  /** Plugins a fresh clone installs, and the kit's own CI gates on (D31, decisions 2 and 5). */
  defaultPlugins?: (string | Partial<DefaultPluginEntry>)[]
  /**
   * Surface id → the release that retired it. Released notes still name these, and released
   * history is never rewritten, so both readers of a note accept them (§13).
   */
  retiredSurfaces?: Record<string, string>
  neverPort: string[]
  /**
   * The kit's own tests (globs): deleted by the rename, never ported, and a copy that carries one
   * fails its gate. Absent in a manifest older than 0.15.8 — `KIT_ONLY_PATHS` is the floor.
   */
  kitOnly?: string[]
  /**
   * Who owns each agent guidance file (docs/CONCEPTS.md §13): `kit` replaced whole on upgrade,
   * `app` never written once it exists. Absent before the guidance split.
   */
  guidance?: { kit: string[]; app: string[] }
  manual: string[]
  core: string[]
}

export function isKitManifest(manifest: Manifest | null): boolean
export const KIT_ONLY_PATHS: readonly string[]
/** Tooling a ported script imports: ported verbatim whatever a copy's `neverPort` says. */
export const ALWAYS_PORTED_TOOLING: readonly string[]
export const KIT_ONLY_PROJECT: string
export const UPGRADE_ROOT_ENV: string
export const UPGRADE_DELEGATED_ENV: string
export const UPGRADER_FILES: Readonly<{ script: string; lib: string }>
export function upgraderHandoff(scripts: {
  local: string
  target: string | null
}): 'same' | 'delegate' | 'too-old'
export function kitOnlyGlobs(
  manifest: Pick<Manifest, 'kitOnly'> | null | undefined,
  extra?: readonly string[] | null
): string[]
export function commandNamesKitOnly(command: unknown, globs: readonly string[]): boolean
export function stripKitOnlyWiring(
  packageJsonText: string,
  globs?: readonly string[]
): {
  text: string
  removed: string[]
  edited: string[]
}
export function stripKitOnlyHooks(
  settingsText: string,
  globs: readonly string[]
): { text: string; removed: string[] }
export function absentSurfaces(manifest: Manifest, presentPaths: readonly string[]): string[]

export interface Deployability {
  deployable: boolean
  reason: string
}
/** `tomls` is `{ path: text }`. See the implementation for why the default is "deploy". */
export function isDeployable(
  manifest: Manifest | null,
  tomls: Record<string, string>
): Deployability
export const PLACEHOLDER_RE: RegExp

export type FileClass =
  | 'added'
  | 'added-collides'
  | 'modified'
  | 'deleted'
  | 'skipped-surface-absent'
  | 'skipped-plugin-owned'
  | 'skipped-locally-deleted'
  | 'skipped-kit-only'
  | 'skipped-app-owned'
  | 'migration-derived'
  | 'manual-toml'
  | 'manual-env'
  | 'manual'
  | 'binary'
  | 'verbatim'
  | 'replaced'
  | 'guidance-split'
export const CLASSES: readonly FileClass[]

/** The app's unit lists: never ported, created empty where missing. */
export const APP_OWNED_PATHS: readonly string[]
export const EMPTY_APP_LISTS: Readonly<Record<string, string>>
export function missingAppLists(exists: (path: string) => boolean): Array<{ path: string; text: string }>
/** The `manual` globs the kit's own manifest dropped between `from` and the target release. */
export function retiredManual(
  fromManifest: { manual?: string[] } | null | undefined,
  targetManifest: { manual?: string[] } | null | undefined
): string[]
/**
 * Example surfaces the target release adds: in the target manifest, in neither the copy's nor the
 * base release's (a copy's deleted entry is in the base, so it stays deleted).
 */
export function arrivingExamples(
  localManifest: Pick<Manifest, 'surfaces'> | null | undefined,
  targetManifest: Pick<Manifest, 'surfaces'> | null | undefined,
  baseManifest?: Pick<Manifest, 'surfaces'> | null
): Manifest['surfaces']

export type Change = 'added' | 'modified' | 'deleted' | 'binary'
export interface ClassifyContext {
  manifest: Manifest
  /** Surface ids whose anchor file is missing locally. */
  absent?: readonly string[]
  existsLocally?: boolean
  change?: Change
  includeKitTooling?: boolean
  /** Extra kit-only globs — `upgrade.mjs` passes the TARGET kit's `kitOnly` list. */
  kitOnly?: readonly string[]
  /** The TARGET kit's `guidance` lists; null = the split has not reached the target. */
  guidance?: { kit: string[]; app: string[] } | null
  /** Whether the copy has a path (file or directory) — or the kit adds it in this hop. */
  has?: (path: string) => boolean
}
export interface Classification {
  class: FileClass
  /** Whether the file BODY goes through the rename token map. Paths always do. */
  translate: boolean
  reason: string
  surface?: string
}
export function classifyPath(relPath: string, ctx: ClassifyContext): Classification

export interface DiffBlock {
  header: string
  raw: string
}
export function splitDiff(patchText: string): DiffBlock[]
/** A reject without its hunks that only remove lines the copy no longer has; null text = none left. */
export function dropAppliedRemovals(
  rejText: string,
  fileText: string
): { text: string | null; dropped: number }
export class BinaryPatchError extends Error {}
export function translateBlock(
  block: DiffBlock,
  /** null: the kit itself — nothing is translated. */
  names: Names | null,
  options?: { translate?: boolean }
): string
export function countLines(text: string): number
export function stripIndexLines(text: string): string
export interface TranslateResult {
  patch: string
  kept: number
  skipped: Array<{ header: string } & Partial<Classification> & { path?: string }>
}
export function translatePatch(
  patchText: string,
  names: Names,
  decide: (header: string) => (Classification & { path?: string }) | undefined
): TranslateResult
export const APPLYABLE: ReadonlySet<FileClass>

export interface NoteFrontmatter {
  version: string
  previous: string | null
  date: string
  breaking: boolean
  migrations: string[]
  areas: string[]
  touches_surfaces: string[]
  requires_surfaces: string[]
  manual: boolean
  /** The `kit:upgrade` steps a breaking change ships for app code: `decision:<id>`, `codemod:<id>`. */
  app_steps?: string[]
  /** The replant release's note alone: copies replant onto it, never port it. */
  replant?: true
}
export interface ParsedNote {
  data: Record<string, unknown> & Partial<NoteFrontmatter>
  body: string
}
export function parseNote(text: string): ParsedNote | null

/** One `exports` entry: a ledger row a change names, and what the change did to it. */
export interface ExportDeclaration {
  row: string
  change: string
  member?: string
  use?: string
}
export const EXPORT_ROW_RE: RegExp
export const FRAGMENT_EXPORT_CHANGES: readonly ('compatible' | 'breaking' | 'removed')[]
export const NOTE_EXPORT_CHANGES: readonly string[]
/** The shape of a note's (`fragment: false`) or fragment's `exports`; absent is fine. */
export function exportsProblems(
  data: Record<string, unknown>,
  options?: { fragment?: boolean; say?: (message: string) => string }
): string[]
/** Every `exports` entry of the parts, each with `file`: the part's name. */
export function exportDeclarations(
  parts: readonly { name: string; text: string }[] | null | undefined
): (ExportDeclaration & { file: string })[]

/** Where a plan run copies each release note in range, relative to its work dir. */
export const NOTES_SUBDIR: 'notes'
/**
 * The repo-relative path a plan run writes a release note to (`<workDir>/notes/X.Y.Z.md`) — the
 * one a copy can read. `noteFile` is the kit's `docs/upgrades/X.Y.Z.md`, absent in a copy until
 * `--apply` writes it.
 */
export function notePath(workDir: string, noteFile: string): string
/** The "Release notes" lines of the text report; a dry run names the note at the kit ref. */
export function noteReportLines<N extends { version: string; file: string }>(
  notes: readonly N[],
  applicable: readonly N[],
  options: { workDir: string; dryRun?: boolean; toRef: string }
): string[]
export const NOTE_HEADINGS: readonly string[]

/** What `noteProblems` needs from its caller; see the implementation for why each is optional. */
export interface NoteCheckOptions {
  /** How the note is named in every sentence — a path, usually. */
  file?: string
  /** The filename's version stem; `null` for `unreleased.md` (no version, no date to check). */
  version?: string | null
  /** Checked only when given; the baseline note expects the string `'null'`. */
  expectPrevious?: string
  /** `null` skips the surface check rather than reporting every id as unknown. */
  surfaceIds?: readonly string[] | null
  /** `.rocketflare.json`'s `retiredSurfaces`: removed on purpose, still named by older notes. */
  retiredSurfaceIds?: Record<string, string>
  manifestFile?: string
}

/**
 * Everything wrong with one porting note, as sentences — the ONE statement of the note schema,
 * read by `release-check.mjs` and by `release-notes.test.ts`.
 */
/** A note's length guide: past it the tools warn, they never fail. */
export const NOTE_LINES_GUIDE: number
export function noteLengthWarning(text: string, file?: string): string | null
export function noteProblems(text: string, options?: NoteCheckOptions): string[]

/** The app-side steps a note may name in `app_steps`, keyed `<kind>:<id>`. */
export const APP_STEPS: Readonly<Record<string, string>>
/** Every `app_steps` entry the notes name, in order, once each. */
export function appStepsOf(notes: readonly { text?: string }[] | null | undefined): string[]
/** A sentence per `breaking: true` part that names no known app-side step. */
export function breakingWithoutAppStep(
  parts: readonly { name: string; text: string }[] | null | undefined
): string[]

/** Porting-note fragments: `<notesDir>/unreleased/<slug>.md`, one per pull request. */
export const FRAGMENTS_SUBDIR: 'unreleased'
export const FRAGMENT_README: 'README.md'
export const FRAGMENT_NAME_RE: RegExp
/** The frontmatter a fragment may carry; the release writes `version`, `previous` and `date`. */
export const FRAGMENT_KEYS: readonly string[]
export function fragmentsDir(notesDir?: string): string
export function isFragmentPath(relPath: string, notesDir?: string): boolean
/** Do these changed paths carry a porting note: `unreleased.md` or any fragment? */
export function recordsPortingNote(changed: readonly string[] | undefined, notesDir?: string): boolean
/** `order` as a sort rank (absent 0, `first` -Infinity, `last` +Infinity); null when invalid. */
export function fragmentRank(order: unknown): number | null
/** The text under one `## ` heading, trimmed; null when the heading is absent. */
export function sectionOf(body: string, heading: string): string | null
/** Everything wrong with one fragment: the note schema plus the fragment's own rules. */
export function fragmentProblems(
  text: string,
  options?: Omit<NoteCheckOptions, 'version' | 'expectPrevious'>
): string[]
export function compareVersions(a: string, b: string): -1 | 0 | 1
export const VERSION_RE: RegExp

/** Anchored `## <version>` — `includes('## 0.6.1')` also matches `## 0.6.10`. */
export function hasChangelogSection(text: string, version: string): boolean

/** One porting note's line in a `CHANGELOG.md` section. */
export interface ChangelogEntry {
  /** The plugin's id — rendered only when a release covers more than one (D31). */
  id?: string | null
  summary: string
  /** Repo-root-relative path of the note, as the link target. */
  note: string
}
export function changelogSection(
  version: string,
  date: string,
  entries: readonly ChangelogEntry[]
): string
export function prependChangelogSection(text: string, section: string): string

/** What needs a porting note: `apps/` or `packages/` source, tests and markdown excluded. */
export const BEHAVIOUR_PATH_RE: RegExp
export const BEHAVIOUR_EXEMPT_RE: RegExp
export function behaviourFiles(
  changed: readonly string[] | undefined,
  /** `within` scopes the predicate to a subdirectory — the plugin monorepo (D31). */
  options?: { within?: string }
): string[]

/**
 * True when a plugin ships inside the kit itself (`source.repo` is the kit's, no subdirectory).
 * The ONE implementation; `plugin-lib.mjs` re-exports it.
 */
export function isVendored(
  source: { repo?: string | null; subdir?: string | null } | null | undefined,
  kitRepo: string | null | undefined
): boolean

/** One `defaultPlugins` entry, normalised (D31, decision 5). */
export interface DefaultPluginEntry {
  id: string | null
  repo: string | null
  ref: string | null
  subdir: string
}
export function defaultPluginEntries(manifest: Manifest | null): DefaultPluginEntry[]

/** The shape check over a normalised list — no I/O. Shared with the bootstrap and both workflows. */
export function defaultPluginEntryProblems(
  entries: readonly DefaultPluginEntry[] | undefined
): string[]

/** What an injected resolver answers about one default plugin. */
export interface ResolvedDefaultPlugin {
  ok: boolean
  reason?: string
  /** The plugin's declared floor — one bare `X.Y.Z`, read from the TOP level only. */
  minKit?: string | null
  /**
   * A `requires.kit` range the source still declares, carried out so the caller can name the
   * field and its replacement. Never used as a floor: there is no range machinery left to read it.
   */
  legacyRange?: string | null
  version?: string | null
}

/**
 * Why `version` must not be released — one sentence per problem. Pure; `resolve` does the I/O.
 * A vendored entry (`kitRepo`, no subdir) is exempt from the floor check.
 */
export function defaultPluginProblems(
  entries: readonly DefaultPluginEntry[],
  version: string,
  resolve: (entry: DefaultPluginEntry) => ResolvedDefaultPlugin | null,
  options?: { kitRepo?: string | null }
): string[]

/** The first release whose upgrader hands a run over; a copy below it is told to stop at `HANDOVER_STOP`. */
export const HANDOVER_VERSION: string
export const HANDOVER_STOP: string
/** True when an upgrader script predates the hand-over (it never names `UPGRADE_ROOT_ENV`). */
export function upgraderLeftBehind(scriptText: string | null | undefined): boolean

export interface SiteRepair {
  from: string
  to: string
  count: number
}
/** Kit-website links an older name map rewrote into the app's domain, put back from `kitText`. */
export function kitSiteRepairs(
  copyText: string,
  kitText: string,
  names: Pick<Names, 'domain'> | null
): { text: string; repaired: SiteRepair[] }

export const LOOK_FILES: readonly string[]
export function lookOf(relPath: string, text: string | null | undefined): string | null
export function lookDivergence(files: {
  local: Record<string, string | null | undefined>
  base: Record<string, string | null | undefined>
}): string[]
export function lookManualReason(diverged: readonly string[]): string
export function matchingRelease(
  localText: string | null | undefined,
  candidates: readonly { ref: string; text: string }[],
  options?: { normalise?: ((text: string) => string) | null }
): string | null
export function withOwnLook(relPath: string, text: string, ours: string): string
export function ownLookForAddedFile(
  relPath: string,
  kitText: string | null,
  local: Readonly<Record<string, string | null>> | null
): string | null
export function keepOwnLookTokens(
  files: { tokensCss: string | null; themeCss: string | null },
  defaults: { tokensCss: string | null; themeCss: string | null }
): {
  tokensCss: string | null
  themeCss: string | null
  added: { file: string; kind: string; prop: string; value: string }[]
  failing: string[]
}
export interface UpgradeStop {
  below: string
  at: string
  why: string
}
export function upgradeStops(): UpgradeStop[]
export function stopBefore(
  from: string | null | undefined,
  to: string | null | undefined,
  stops?: readonly UpgradeStop[]
): UpgradeStop | null
/** The release a copy replants onto rather than ports; its note says `replant: true`. */
export const REPLANT_RELEASE: string
/** Where a copy learns how to replant: the one place to update when the replant skill ships. */
export const REPLANT_GUIDE: string
/** The line a copy below the replant release is on (`0.x`). */
export function preReplantLine(): string
/** Is `from → to` a crossing of the replant release? Non-`X.Y.Z` sides never are. */
export function crossesReplant(from: string | null | undefined, to: string | null | undefined): boolean
/** The newest `X.Y.Z` in `tags` below the replant release, or null. */
export function newestBeforeReplant(tags: readonly string[] | null | undefined): string | null
/** Does this note or fragment say `replant: true`? */
export function isReplantNote(text: string | null | undefined): boolean
/** The plain-words paragraph that opens the replant release's note. */
export function replantNotice(version?: string): string
/** The upgrader's refusal to cross the replant release, as lines. */
export function replantRefusal(args: {
  from: string
  to: string
  newestOld?: string | null
}): string[]
export const MANIFEST_DEFAULT_KEYS: readonly string[]
export function manifestDefaults(
  local: Record<string, unknown> | null | undefined,
  target: Record<string, unknown> | null | undefined
): Record<string, unknown>
export function exampleRecipes(local: unknown, target: unknown): Record<string, unknown>
