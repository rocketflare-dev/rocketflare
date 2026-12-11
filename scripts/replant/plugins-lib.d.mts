/** Hand-written types for `plugins-lib.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { BarrelKind } from '../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'

export const REVERSED_FILE: RegExp
export const FORMATTED_FILE: RegExp
export function pluginItemId(id: string): string
export function pluginFileBytes(options: {
  path: string
  bytes: Buffer
  reversal: unknown
  isBinary: (b: Buffer) => boolean
  rewritten?: string | null
}): { bytes: Buffer; changed: boolean; reversed: number; rewrite?: boolean }
export function barrelEdits(options: {
  id: string
  manifest: unknown
  has: (path: string) => boolean
  read: (path: string) => string | null
  addBarrelLine: (text: string, kind: BarrelKind, id: string, manifest?: unknown) => string
}): { kind: BarrelKind; file: string; before: string | null; after: string | null; missing?: true }[]
export function surfaceRecord<S extends object>(surface: S, origin: string): S
export function releaseTagsOf(tags: readonly string[], id: string): { tag: string; version: string }[]
export function compareVersion(a: string, b: string): number
export function packageRelease(options: {
  id: string
  tags: readonly string[]
  kit: string
  shapeAt: (tag: string) => { package: boolean; tree: boolean; range?: string | null }
}): { tag: string; version: string; range: string } | { problem: string }
export function divergence(
  files: readonly {
    plugin?: { status?: string }
    edit?: { added?: number; removed?: number }
  }[]
): { files: number; edited: number; added: number; lines: number }
export function probeStatements(
  sql: string,
  tables: ReadonlyMap<string, readonly string[]>
): { text: string; line: number; plugin: string | null; destructive: string | null }[]
export function checkByPlugin(
  report: { failures?: readonly unknown[]; warnings?: readonly unknown[] } | null | undefined,
  ids: readonly string[]
): Map<string, { failures: string[]; warnings: string[] }>
export function pluginSourceMap(
  dirs: readonly string[],
  remoteOf: (dir: string) => string | null
): Map<string, string>
export function unrecordedPluginDirs(
  paths: Iterable<string>,
  surfaces: readonly { id: string }[]
): string[]
/** The copy's files of a plugin a dry `plugin add --json` names as taken; [] when any other is. */
export function carriedScaffoldPaths(json: string, copyPaths: ReadonlySet<string>): string[]
/** A plugin's import-rewrite items after `plugin convert`: a pair convert repeats folded into convert's, the rest at the package path. */
export function settleRewriteItems<
  T extends {
    id: string
    kind: string
    paths: string[]
    title?: string
    detail?: { line?: number; specifier?: string; left?: unknown; rewrite?: string[] }
  },
>(
  items: readonly T[],
  placed: readonly { from: string; to?: string | null }[],
  left: readonly { file?: string; line?: number; specifier?: string }[]
): { items: T[]; dropped: string[] }
/** A plugin's `plugin-convert-left` items leaving one import the same way, as one item listing its sites. */
export function groupConvertLeft<
  T extends { id: string; kind: string; paths: string[]; title?: string; detail?: object },
>(items: readonly T[], id: string): T[]
/** The plugin packages' dependencies the worktree has not linked (`<dep> (packages/plugin-<id>)`). */
export function packageInstallGaps(wt: string, ids: readonly string[]): string[]
/** What a `plugin-convert-left` item can be pointed at: public-form candidates, a self-path hint. */
export function convertLeftHelp(
  left: { kind?: string; file?: string; to?: string | null; specifier?: string } | null | undefined,
  text: string | null,
  options?: { homeOf?: (p: string) => string | null }
): { candidates: string[]; forms: string[]; hint: string | null }
/** A package's typecheck output as its errors by worktree path. */
export function typecheckErrorsByFile(output: string, packageDir: string): Map<string, string[]>
/** A plugin package's typecheck failure, split by the open items that own its files. */
export function splitTypecheck(
  byFile: ReadonlyMap<string, string[]>,
  openItems: readonly { id: string; state?: string; paths?: string[] }[]
): {
  paths: string[]
  errors: Record<string, string[]>
  attached: Map<string, Map<string, string[]>>
}
/** A package's typecheck errors routed by the plugin package that owns each file. */
export function routeTypecheck(
  byFile: ReadonlyMap<string, string[]>,
  id: string
): { own: Map<string, string[]>; others: Map<string, Map<string, string[]>> }
/** Re-point the open items whose paths `plugin convert` moved; the ids re-pointed. */
export function repointConverted(
  items: { id: string; kind?: string; state?: string; paths?: string[]; source?: object }[],
  id: string,
  placed: readonly { from: string; to?: string | null }[]
): string[]
/** Whether `p` is one of plugin `id`'s docs in the host (`docs/plugins/<id>/`). */
export function isPluginDoc(id: string, p: string): boolean
