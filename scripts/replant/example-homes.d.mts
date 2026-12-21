/** Hand-written types for `example-homes.mjs` (the workspace has no `allowJs`). */

export interface ExampleHome {
  /** The app file `pnpm examples add` writes. */
  path: string
  example: string
  /** The package file it copies. */
  from: string
  root: string
}
export function treeSurfaces(kitDir: string, tree: Map<string, { oid: string }>): unknown[]
export function copiedExampleKept(
  surface: { id: string; replaces?: string[] },
  kept: (id: string) => boolean
): boolean
export function examplesToAdd(
  surfaces: readonly unknown[],
  mine: readonly { id: string; anchor?: string }[] | undefined,
  has: (path: string) => boolean
): string[]
export function exampleHomes(options: {
  kitDir: string
  kitTarget: Map<string, { oid: string }>
  ids?: readonly string[] | null
}): {
  size: number
  homeOf(old: string, gitTo: string | null): ExampleHome | null
  appText(from: string): string | null
}
