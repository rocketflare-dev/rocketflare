/**
 * Types for `typecheck-scope.mjs` (plain Node, no `allowJs` in the tsconfig). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/typecheck-scope.test.ts` typechecks against this.
 */
export interface TypecheckScope {
  skip: string[]
  why: string | null
}

export const WORKSPACE_TYPECHECK: string

export function unchangedKitPackages(root: string): string[] | null

export function typecheckScope(input: {
  kitRepository: boolean
  script: string | undefined
  unchanged: string[] | null
  packages: { dir: string; name: string; deps: string[] }[]
}): TypecheckScope

export function typecheckPackages(root: string): { dir: string; name: string; deps: string[] }[]

export function typecheckCommand(skip: string[]): string[]

export function readTypecheckScope(root: string, options: { kitRepository: boolean }): TypecheckScope
