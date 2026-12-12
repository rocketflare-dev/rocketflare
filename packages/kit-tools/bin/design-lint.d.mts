import type { UiFinding } from '../src/design/ui-lint.d.mts'

export function lintedFiles(root: string, args?: string[]): string[]
export function designLint(root: string, argv: string[], write: (text: string) => void): 0 | 1
export function lintFiles(root: string, files: string[]): { bans: UiFinding[]; reflexes: UiFinding[] }
