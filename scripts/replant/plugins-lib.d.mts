/** Hand-written types for `plugins-lib.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { BarrelKind } from '../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'

export const REVERSED_FILE: RegExp
export const FORMATTED_FILE: RegExp
export const BARREL_FIRST: string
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
export function packageMajor(options: {
  id: string
  installed: string | null
  tags: readonly string[]
  shapeAt: (tag: string) => { package: boolean; tree: boolean }
}): { tag: string; version: string; command: string } | null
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
export function withBarrelFirst(file: string, text: string, testsRoot: string): string | null
