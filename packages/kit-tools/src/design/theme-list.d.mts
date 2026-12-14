/** Hand-written types for `theme-list.mjs` (the workspace has no `allowJs`). */
export interface ThemeListEntry {
  readonly name: string
  readonly label?: string
  readonly dark?: boolean
  readonly default?: boolean
}
export function applyThemeList(html: string, themes: readonly ThemeListEntry[]): string
/** Where an app keeps its theme list, relative to its folder (`apps/web`). */
export const THEMES_FILE: string
/** The app's theme list (`src/ui/themes.ts`'s `themes`), checked; null when the app has none. */
export function loadAppThemes(webDir: string): Promise<readonly ThemeListEntry[] | null>
/** The theme names a page's `<html>` carries (`data-themes`), or null when it carries none. */
export function themeListOf(html: string): string[] | null
