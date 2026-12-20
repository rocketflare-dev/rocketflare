/**
 * Hand-written types for `sdk-reference.mjs` (no `allowJs`). Keep in step with its exports;
 * `packages/kit-tools/tests/config/sdk-reference.test.ts` typechecks against this.
 */

export const SDK_PACKAGE_DIR: string
export const SDK_REFERENCE_DIR: string
export const TESTKIT_PACKAGE_DIR: string
export const TESTKIT_REFERENCE_DIR: string

/** A specifier to a repo path (extension optional), or null for a package outside the repo. */
export type ResolveSpecifier = (importer: string, specifier: string) => string | null

/** One package with a reference: where it is, where its pages go, and what chooses its `KIT.md` names. */
export interface ReferencePackage {
  packageDir: string
  outDir: string
  /** The folders whose imports of the package choose its `KIT.md` names. */
  sources: readonly string[]
  /** The folder of each `packages/plugin-*` whose imports count too. */
  pluginSources: string
  /** Whether test files count among `sources`. */
  tests: boolean
  /** A shorter specifier root an app's tests also write (`@testkit`). */
  alias?: string
  /** Only a guide that names the package (or its alias) chooses names. */
  guidesNamingIt?: boolean
  /** A declaration several subpaths re-export is listed once in the block, under the last. */
  onceEach?: boolean
}

/** The kit SDK, then the test kit. */
export const REFERENCE_PACKAGES: readonly ReferencePackage[]

/** `[[file, text]]`, each file relative to `root`: the pages of every public subpath, `llms.txt`, and `KIT.md` when it has the index markers. */
export function sdkReferenceOutputs(
  root: string,
  options?: { packageDir?: string; outDir?: string; resolve?: ResolveSpecifier }
): Array<[string, string]>

/** `[[file, text]]` for every package: its pages and `llms.txt` (naming the others'), then `KIT.md` with one block for all. */
export function referenceOutputs(
  root: string,
  options?: { packages?: readonly ReferencePackage[]; resolve?: ResolveSpecifier }
): Array<[string, string]>

/** The always-loaded guidance file that carries the short index, and its markers. */
export const KIT_MD: string
export const INDEX_BEGIN: string
export const INDEX_END: string

/** One export and where its section is: `page` the file's stem, `from`/`to` its lines. */
export interface IndexEntry {
  name: string
  kind: string
  summary: string
  /** `<declaring file>#<name>`: one declaration re-exported by several subpaths shares it. */
  key?: string
  page: string
  from: number
  to: number
}

/** One package's part of the `KIT.md` block: `chosen` holds `<page stem>\0<name>`. */
export interface IndexSection {
  pkgName: string
  outDir: string
  alias?: string
  onceEach?: boolean
  entries: readonly IndexEntry[]
  chosen: ReadonlySet<string>
}

/** `kitMd` with its index block rewritten, a root line per package, or null with no markers. */
export function withIndexBlock(kitMd: string, sections: readonly IndexSection[]): string | null
