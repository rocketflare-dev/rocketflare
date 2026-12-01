import type { UiFinding } from './lib/ui-lint.d.mts'

export function lintedFiles(root: string, args?: string[]): string[]
export function lintFiles(root: string, files: string[]): { bans: UiFinding[]; reflexes: UiFinding[] }
