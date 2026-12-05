export interface Guidance {
  kit: string[]
  app: string[]
}
export function guidanceOwner(rel: string, guidance: Guidance | null | undefined): 'kit' | 'app' | null
export const KIT_IMPORT: '@KIT.md'
export function importsKit(text: string): boolean
export function appFileFor(kitPath: string): string
export function skillAdditionsFor(skillPath: string): string | null
export function frontmatterOf(text: string): string
export interface Block {
  text: string
  kind: 'fence' | 'heading' | 'row' | 'item' | 'para'
  heading: string | null
}
export function blocksOf(text: string): Block[]
export const EDITED_THRESHOLD: number
export function separate(
  local: string,
  kitTexts: readonly (string | null | undefined)[]
): { app: Block[]; edited: Block[]; kit: number }
export function appendSeparated(
  base: string,
  separated: { app: Block[]; edited: Block[] },
  context: { source: string; release: string }
): string
