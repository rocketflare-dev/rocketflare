/**
 * Hand-written types for `kit-with.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/kit-with.test.ts` typechecks against this.
 */

export interface DeclaredRelation {
  table: string
  name: string
  target: string | null
}

export interface WithUse {
  table: string
  path: string[]
  line: number
  unreadable?: true
}

export interface RankedFile {
  file: string
  text: string
  rank: number
}

export interface WithViolation {
  file: string
  line: number
  table: string
  path: string[]
  reason: string
}

export function declaredRelations(file: string, text: string): DeclaredRelation[]
export function withUses(file: string, text: string): WithUse[]
export function withViolations(input: {
  files: RankedFile[]
  declarations: RankedFile[]
}): WithViolation[]
