/**
 * Hand-written types for `sdk-reference.mjs` (no `allowJs`). Keep in step with its exports;
 * `packages/kit-tools/tests/config/sdk-reference.test.ts` typechecks against this.
 */

export const SDK_PACKAGE_DIR: string
export const SDK_REFERENCE_DIR: string

/** `[[file, text]]`, each file relative to `root`: the pages of every public subpath, `llms.txt`, and `KIT.md` when it has the index markers. */
export function sdkReferenceOutputs(
  root: string,
  options?: {
    packageDir?: string
    outDir?: string
    /** A specifier to a repo path (extension optional), or null for a package outside the repo. */
    resolve?: (importer: string, specifier: string) => string | null
  }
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
  page: string
  from: number
  to: number
}

/** `kitMd` with its index block rewritten from `chosen` (`<page stem>\0<name>`), or null with no markers. */
export function withIndexBlock(
  kitMd: string,
  pkgName: string,
  outDir: string,
  entries: readonly IndexEntry[],
  chosen: ReadonlySet<string>
): string | null
