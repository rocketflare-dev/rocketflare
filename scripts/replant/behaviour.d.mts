import type { Item } from './state.mjs'

export const SIDE_NAV_NOTE: string
export function ownPluginIds(items: readonly Item[]): string[]
export function unitOfFile(file: string): string | null
export function navFindings(
  file: string,
  text: string,
  unit?: string | null
): {
  badges: { key: string | null; path: string | null; line: number }[]
  roots: { what: string; root: string; line: number }[]
  groups: { line: number; action: boolean; section: boolean }[]
}
export function scannedFiles(wt: string, ownPlugins: readonly string[]): string[]
export function behaviourItems(
  files: readonly string[],
  read: (file: string) => string | null
): { id: string; kind: string; paths: string[]; source: Record<string, unknown> }[]
export function scanBehaviour(
  wt: string,
  stateItems: readonly Item[]
): { id: string; kind: string; paths: string[]; source: Record<string, unknown> }[]
