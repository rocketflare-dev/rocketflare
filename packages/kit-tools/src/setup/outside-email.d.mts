/** Hand-written types for `outside-email.mjs` (no `allowJs`); keep in step with the module. */

export function externalEmailWarnings(input: {
  sources: Record<string, Record<string, string>>
  hostsVars: readonly string[]
}): string[]
export function declaresExternalRole(text: string): boolean
export function tomlStrings(text: string): Record<string, string>
export function checkoutEmailWarnings(root: string): string[]
