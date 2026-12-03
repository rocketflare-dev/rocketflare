/**
 * Hand-written types for `b1-lib.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `apps/web/tests/kit-only/codemod-b1.test.ts` typechecks against this.
 */

export const MODULE_EXT: RegExp
export function destinationOf(
  id: string,
  file: string,
  roots?: Record<string, readonly (readonly [string, string])[]>
): string | null
export const COMPANIONS: readonly (readonly [string, string, string])[]
export function companionOf(
  file: string,
  companions?: readonly (readonly [string, string, string])[]
): { pkg: string; dest: string } | null
export function programName(dest: string, pkgDir: string): string | null
export function typecheckScript(programs?: readonly string[]): string
export function withoutPrograms(script: string, programs: readonly string[]): string
export function destinationClashes(
  moves: readonly { file: string; dest: string }[]
): [string, string[]][]
export function isPluginTree(file: string): boolean
export function leavesStub(pkg: string, file: string): boolean
export function isRelative(specifier: string): boolean
export function relativeSpecifier(fromFile: string, toFile: string, original: string): string
export function packageSpecifier(id: string, subpath: string, scope?: string): string

export interface ImportEnd {
  file: string
  dest: string
  pkg: string | null
}
export type RewriteKind = 'unchanged' | 'relative' | 'package' | 'private' | 'escape'
export function rewriteImport(args: {
  importer: ImportEnd
  target: ImportEnd
  specifier: string
  tierOf: (pkg: string, file: string) => 'public' | 'kit-internal' | null
  subpathOf: (pkg: string, file: string) => string | null
}): { specifier: string; kind: RewriteKind }

export function applyReplacements(
  source: string,
  replacements: readonly { start: number; end: number; text: string }[]
): string
export function requote(literal: string, value: string): string

export function packageGraph(
  pairs: readonly { from: string; to: string }[]
): Map<string, Set<string>>
export function findCycles(graph: Map<string, Set<string>>): string[][]
export function dependencyOrder(graph: Map<string, Set<string>>): string[]

export function externalName(specifier: string): string | null
export function exportsMap(
  entries: readonly { subpath: string; file: string }[],
  pkgDir: string,
  extra?: Record<string, string>
): Record<string, string>
export function packageJson(args: {
  id: string
  version: string
  exports: Record<string, string>
  deps: readonly string[]
  external: Record<string, string>
  peers: readonly string[]
  sideEffects: boolean | string[]
  node: boolean
  programs?: readonly string[]
  reactTypes?: Record<string, string>
}): Record<string, unknown>
export function tsconfigFor(args: {
  types: string[]
  jsx: boolean
  extraInclude?: string[]
}): Record<string, unknown>
export function stubSource(
  specifier: string,
  options: { hasDefault?: boolean; reason: string }
): string

export function cssLiterals(text: string): { value: string; how: string }[]
export function isCssGlob(value: string): boolean
export function rewriteStylesheet(
  text: string,
  rewrite: (literal: { value: string; how: string }) => string | null
): string
export function packageSourceGlob(dest: string, pkgDir: string, original: string): string
export function rewriteInclude(
  include: readonly string[],
  folderOf: (folder: string) => string | null
): string[]
/** The one folder a recursive glob over `oldFolder` names after the move, or null. */
export function gatheredFolder(
  oldFolder: string,
  files: readonly { file: string; dest: string }[]
): string | null

export interface AloneRegistrations {
  schema: readonly (readonly [string, string])[]
  config: readonly (readonly [string, string])[]
}
export const ALONE_REGISTRATIONS: Readonly<Record<string, AloneRegistrations>>
export function aloneRegistrationsOf(
  id: string,
  deps: Iterable<string>
): AloneRegistrations | null
export const ALONE_REGISTRY_FILE: string
/** Per package: the `[key, type]` bindings it registers when compiled alone. */
export const ALONE_BINDINGS: Readonly<Record<string, readonly (readonly [string, string])[]>>
export function aloneRegistrySource(
  id: string,
  reg: AloneRegistrations | null,
  bindings?: readonly (readonly [string, string])[]
): string | null
