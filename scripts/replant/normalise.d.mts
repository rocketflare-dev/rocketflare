/** Hand-written types for `normalise.mjs` (the workspace has no `allowJs`). */

export const FORMATTED_FILE_RE: RegExp
export const HANDLE_FILES: Readonly<{ hash: string; cli: string }>
export const WIRED_PACKAGE_FILES: readonly string[]
export const SETTINGS_FILE: string
export const LAUNCH_MANIFEST: string

/** The pin's rename library and upgrade library, as imported from the kit's git. */
export interface PinLib {
  rename: any
  upgrade: any | null
  dir: string
  cleanup(): void
}
export function loadPinRename(kitDir: string, pin: string): Promise<PinLib>
export function pinTranslator(
  lib: Pick<PinLib, 'rename' | 'upgrade'>,
  names: unknown,
  context?: { kitOnly?: readonly string[]; kitVersion?: string | null }
): (rel: string, text: string) => string

export function normaliserConfig(workbenchConfig: unknown): Record<string, unknown>
export interface FormatEntry {
  key: string
  rel: string
  text: string | null
}
export interface Formatter {
  formatAll(entries: readonly FormatEntry[]): Map<string, string | null>
}
export function createFormatter(options: { biome: string; config: Record<string, unknown> }): Formatter
export function whitespaceFold(text: string): string
