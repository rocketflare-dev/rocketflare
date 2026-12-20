/**
 * Hand-written types for `sdk-reference.mjs` (no `allowJs`). Keep in step with its exports;
 * `packages/kit-tools/tests/config/sdk-reference.test.ts` typechecks against this.
 */

export const SDK_PACKAGE_DIR: string
export const SDK_REFERENCE_DIR: string

/** `[[file, text]]`, each file relative to `root`: the pages of every public subpath. */
export function sdkReferenceOutputs(
  root: string,
  options?: {
    packageDir?: string
    outDir?: string
    /** A specifier to a repo path (extension optional), or null for a package outside the repo. */
    resolve?: (importer: string, specifier: string) => string | null
  }
): Array<[string, string]>
