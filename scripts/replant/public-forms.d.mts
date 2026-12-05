/** Hand-written types for `public-forms.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export interface PublicForm {
  id: string
  names: readonly string[]
  use: string
  ledger: readonly string[]
  from: string
}
export const PUBLIC_FORMS: readonly PublicForm[]
/** The public forms for the names an import item names. */
export function publicFormsOf(
  names: readonly string[] | undefined,
  table?: readonly PublicForm[]
): { id: string; names: string[]; use: string }[]
