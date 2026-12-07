/** Hand-written types for `public-forms.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export interface PublicForm {
  id: string
  names: readonly string[]
  use: string
  ledger: readonly string[]
  modules?: readonly string[]
  from: string
}
export interface FoundForm {
  id: string
  names: string[]
  use: string
  candidates: string[]
}
export const PUBLIC_FORMS: readonly PublicForm[]
/** The public forms for the names an import item names. */
export function publicFormsOf(
  names: readonly string[] | undefined,
  table?: readonly PublicForm[]
): FoundForm[]
/** A ledger row (`kit-sdk/./db#allTables`) as an import candidate (`@rocketflare/kit-sdk/db#allTables`). */
export function formSpec(row: string): string
/** The public forms of every name a 0.x module gave: an import of it left with no names. */
export function publicFormsOfModule(
  specifier: string | null | undefined,
  table?: readonly PublicForm[]
): FoundForm[]
