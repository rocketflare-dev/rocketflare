import { MoonIcon, SunIcon } from '@heroicons/react/24/outline'
import { useEffect, useState } from 'react'
import { KIT_THEMES, type KitTheme, useThemes } from '../../kit-ui'

/**
 * The kit's default theme names, light first.
 * @deprecated Use useThemes() (the app's list, `createKitUi({ themes })`) or KIT_THEMES.
 */
export const THEMES = [KIT_THEMES[0].name, KIT_THEMES[1].name] as const
/** @deprecated Use KitTheme: an app names its own themes. */
export type Theme = (typeof THEMES)[number]

/** The theme a page starts on with nothing saved: the one marked `default`, else the first. */
const defaultTheme = (themes: readonly KitTheme[]): KitTheme =>
  themes.find(theme => theme.default) ?? (themes[0] as KitTheme)

/**
 * The theme a page starts on: the saved name when the list holds it, else the first dark theme
 * for an OS that prefers dark, else the default. Normalising a stale value (a name the app no
 * longer ships) keeps state in step with the DOM. `theme-init.js` decides the same way before
 * React loads, from the list the build writes onto `<html>` (`uiBuildReport`), so the first
 * commit repaints nothing.
 */
export function initialTheme(
  themes: readonly KitTheme[],
  saved: string | null,
  prefersDark: boolean
): string {
  if (themes.some(theme => theme.name === saved)) return saved as string
  const dark = prefersDark ? themes.find(theme => theme.dark) : undefined
  return (dark ?? defaultTheme(themes)).name
}

/** The theme after `current` in the list, the last wrapping to the first. */
export function nextTheme(themes: readonly KitTheme[], current: string): KitTheme {
  const at = themes.findIndex(theme => theme.name === current)
  return themes[(at + 1) % themes.length] as KitTheme
}

const prefersDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false

/**
 * The starting theme over the kit's default list.
 * @deprecated Use initialTheme(themes, saved, prefersDark) with the app's list (useThemes()).
 */
export function getInitialTheme(): Theme {
  return initialTheme(KIT_THEMES, localStorage.getItem('theme'), prefersDark()) as Theme
}

/**
 * The theme switch: steps to the next of the app's themes (`useThemes()`; with the kit's two, a
 * light/dark toggle). The `data-theme` attribute IS the state; localStorage remembers it. A list
 * of one renders nothing but still applies it.
 */
export default function ThemeToggle() {
  const themes = useThemes()
  const [theme, setTheme] = useState(() =>
    initialTheme(themes, localStorage.getItem('theme'), prefersDark())
  )

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('theme', theme)
  }, [theme])

  if (themes.length < 2) return null
  const next = nextTheme(themes, theme)
  const label = `Switch to ${next.label}`

  return (
    <button
      type="button"
      onClick={() => setTheme(next.name)}
      className="btn btn-ghost btn-sm btn-circle pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      title={label}
      aria-label={label}
    >
      {next.dark ? <MoonIcon className="w-5 h-5" /> : <SunIcon className="w-5 h-5" />}
    </button>
  )
}
