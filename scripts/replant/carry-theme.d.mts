/** Hand-written types for `carry-theme.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const TOKENS: string
export const INDEX_CSS: string
export const THEME_CSS: string
export const THEME_TOGGLE: string
/** kit-ui's stylesheet, whose `:where(:root)` block holds the kit's fallbacks. */
export const KIT_CSS: string
export const WHOLE: readonly string[]
type Texts = Record<string, string | null | undefined>
/** The app's 0.x ThemeToggle.tsx: null when only its theme names changed, else the item. */
export function carryThemeToggle(args: {
  old: string | null | undefined
  pin: string | null | undefined
  slug: string
  prefix?: string
  inventory?: string | null
}): Leftover | null
export function carryTheme(args: { old: Texts; pin: Texts; now: Texts; slug: string; prefix?: string }): {
  files: Record<string, string>
  applied: string[]
  leftovers: Leftover[]
}
/** One of index.html / theme-init.js: the app's text, an item, or nothing (the build's theme attributes dropped). */
export function carryWhole(args: {
  path: string
  old: string | null
  pin: string | null
  now: string | null
  slug: string
  prefix?: string
  inventory?: string | null
}): { write: string | null; leftover: Leftover | null }
/** The contrast floors on the fallbacks alone, settled with the app's own theme.css values where they do. */
export function fallbackFloors(args: {
  tokens: string | null | undefined
  theme: string | null | undefined
  kitCss: string | null | undefined
}): { text: string | null; added: string[]; failing: string[] }
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
