/** Hand-written types for `examples-copy.mjs` (the workspace has no `allowJs`). */

export const EXAMPLES_DIR: string
export const EXAMPLES_PACKAGE: string

export type ExampleRootName = 'web' | 'shared' | 'cli' | 'evals' | 'tests'

export const EXAMPLE_ROOTS: readonly { root: ExampleRootName; from: string; to: string }[]

export const EXAMPLE_SPECIFIER_TABLE: readonly {
  package: string
  app: string
  roots?: readonly ExampleRootName[]
}[]

export function exampleRootOf(
  file: string
): { root: ExampleRootName; id: string; rest: string; destination: string } | null

export function appSpecifierFor(specifier: string, root: ExampleRootName): string | null
