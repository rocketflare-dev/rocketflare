/** Hand-written types for `rewrite-lib.mjs` (the workspace has no `allowJs`). */

export type ItemKind =
  | 'internal'
  | 'private'
  | 'gone'
  | 'app-added-to-kit-module'
  | 'ambiguous-split'
  | 'mock-of-sealed'
  | 'unsafe-rename'
  | 'deprecated'
  | 'collision'
  | 'not-carried'
  | 'unresolved'
  | 'parse'
export const ITEM_KINDS: Readonly<Record<ItemKind, string>>

/** One import the rewriter could not settle: an agent's (or a person's) work item. */
export interface RewriteItem {
  id: string
  kind: ItemKind
  file: string
  line: number
  specifier: string
  names?: string[]
  detail: string
  candidates?: string[]
  definedIn?: string
  moveTo?: string
  /** `not-carried`: the own file the import waits for, as the copy has it, and its 1.0 place. */
  ownFile?: string
  place?: string
  mocked?: string
  helper?: string
}

export const MOCK_HELPERS: readonly { prefix: string; helper: string }[]
export function mockHelperFor(file: string): string | null

export interface Reversal {
  scope: string | null
  fixed: [string, string][]
  namespace: { from: string; to: string; tokens: Set<string> } | null
}
export function reversalFor(options: {
  slug: string
  translate: (text: string) => string
  fixedNames: readonly string[]
  namespaceTokens: Iterable<string>
}): Reversal
export function reverseNames(text: string, reversal: Reversal): { text: string; count: number }

export function renameBinding(
  program: unknown,
  from: string,
  to: string,
  importLocal: unknown
): { replacements: { start: number; end: number; text: string }[] } | { unsafe: string }

export function rewriteSource(options: {
  file: string
  oldFile: string
  text: string
  ctx: unknown
}): {
  text: string
  changed: boolean
  counts: { specifiers: number; statements: number; renamed: number; reversed: number }
  items: RewriteItem[]
}
/** What an import item says of a name found at no 1.0 home of its 0.x module (`gone`). */
export function goneDetail(
  name: string,
  answer: { replacement?: string | null; candidates?: readonly string[] } | null | undefined
): string
/** The signature of exported declaration `name` in `text` (with the file's types its head names), or null. */
export function declarationSignature(file: string, text: string, name: string): string | null
