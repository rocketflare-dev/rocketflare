/** Hand-written types for `example-copies.mjs` (the workspace has no `allowJs`). */

/** One file `pnpm examples add` writes: the package file, the app file, the text. */
export interface CopiedFile {
  from: string
  to: string
  /** The example root it sits in (`EXAMPLE_ROOTS`). */
  root: import('./examples-copy.mjs').ExampleRootName
  text: string
}

export function copiedIdOf(surface: unknown): string | null
export function rewriteForApp(
  file: string,
  text: string,
  root: string,
  names?: object | null
): { text: string; problems: string[] }
export function exampleCopy(
  root: string,
  surface: { id: string; copyFrom?: string },
  names?: object | null
): { id: string | null; files: CopiedFile[]; problems: string[] }
export function isEdited(
  current: string,
  copied: string,
  format?: (text: string) => string
): boolean
