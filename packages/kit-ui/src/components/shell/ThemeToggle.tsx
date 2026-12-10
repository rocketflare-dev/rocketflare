import { MoonIcon, SunIcon } from '@heroicons/react/24/outline'
import { useEffect, useState } from 'react'

/**
 * The two themes, light first. Fixed names, the same in every app (the rename keeps them), and
 * the one list: `index.html`, `public/assets/theme-init.js`, `theme.css` and
 * `shared/theme-tokens.css` cannot import it, so `tests/config/theme-names.test.ts` holds them to it.
 */
export const THEMES = ['rocketflare-light', 'rocketflare-dark'] as const
export type Theme = (typeof THEMES)[number]
const [LIGHT, DARK] = THEMES

const isTheme = (value: string | null): value is Theme =>
  (THEMES as readonly (string | null)[]).includes(value)

/**
 * Normalise whatever is stored to a valid theme so state never starts out of sync with the
 * DOM (an invalid stored value made the first click a visual no-op). Mirrors theme-init.js: a
 * name the app no longer ships falls back to the OS preference.
 */
export function getInitialTheme(): Theme {
  const saved = localStorage.getItem('theme')
  if (isTheme(saved)) return saved
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? DARK : LIGHT
}

/** Light/dark switch. The `data-theme` attribute IS the state; localStorage remembers it. */
export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('theme', theme)
  }, [theme])

  const isLight = theme === LIGHT

  return (
    <button
      type="button"
      onClick={() => setTheme(isLight ? DARK : LIGHT)}
      className="btn btn-ghost btn-sm btn-circle pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      title={`Switch to ${isLight ? 'dark' : 'light'} mode`}
      aria-label={`Switch to ${isLight ? 'dark' : 'light'} mode`}
    >
      {isLight ? <MoonIcon className="w-5 h-5" /> : <SunIcon className="w-5 h-5" />}
    </button>
  )
}
