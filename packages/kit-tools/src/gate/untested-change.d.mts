/** Hand-written types for `untested-change.mjs` (the workspace has no `allowJs`). */
export interface DiffEntry {
  file: string
  status: string
  oldMode: string
  newMode: string
}

export function isDocument(file: string): boolean
export function pluginContent(
  files: string[],
  read: (file: string) => string | null
): (file: string) => string | null
export function isVersionBump(file: string, before: string, after: string): boolean
export function namesDocument(file: string, text: string, document: string): boolean
export function needsEveryTest(input: {
  entries: DiffEntry[]
  before: (file: string) => string | null
  after: (file: string) => string | null
  files: string[]
}): string | null
export function parseRawDiff(raw: string): DiffEntry[] | null
export function pullRequestChange(
  root: string,
  env: Record<string, string | undefined>
): { base: string; files: string[] } | { why: string }
export function localChange(
  root: string,
  base: string
): { base: string; files: string[] } | { why: string }
