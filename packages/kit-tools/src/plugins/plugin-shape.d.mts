/**
 * Hand-written types for `plugin-shape.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `packages/kit-tools/tests/config/plugin-check-shape.test.ts` typechecks against this.
 */

export type ShapeRule =
  | 'fat-route'
  | 'fat-page'
  | 'platform'
  | 'role-name'
  | 'actorless'
  | 'deprecated-member'

export const SHAPE_RULES: readonly ShapeRule[]

export function isTestFile(file: string): boolean

export interface ShapeProblem {
  severity: 'warn'
  rule: ShapeRule
  pluginId: string
  file: string
  line: number | null
  problem: string
  fix: string
}

export function shapeProblems(
  pluginId: string,
  sources: { file: string; text: string }[],
  options?: {
    kitBindings?: Set<string>
    ownBindings?: Set<string>
    actorForms?: { entry: string; symbol: string; replacement: string }[]
  }
): ShapeProblem[]

/** Where a parsed source names roles: source offsets of comparisons and of role-name lists. */
export function roleUses(program: unknown, text: string): { comparisons: number[]; lists: number[] }

export const EXCEPTABLE_RULES: readonly ShapeRule[]

export interface ShapeException {
  rule: ShapeRule
  file: string
  reason: string
}
export function shapeExceptionProblems(
  manifest: unknown
): { field: string; problem: string; fix: string }[]
export function shapeExceptionsOf(manifest: unknown): ShapeException[]
