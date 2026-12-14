import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import ThemeToggle, { initialTheme } from '../../src/components/shell/ThemeToggle'
import { KIT_THEMES } from '../../src/kit-ui'

/**
 * A saved theme the app no longer ships (a renamed theme, or a name an app saved before it
 * changed its list) falls back to the OS preference once, and a listed name is
 * saved from then on. Two halves agree on it: `theme-init.js` sets `data-theme` before the first
 * paint, and `ThemeToggle` starts from the same answer, so React never repaints a different
 * theme over the script's (no flash), then saves it.
 */
const THEMES = KIT_THEMES.map(t => t.name)
const [LIGHT, DARK] = THEMES as [string, string]
const getInitialTheme = () =>
  initialTheme(
    KIT_THEMES,
    localStorage.getItem('theme'),
    window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  )
const THEME_INIT = readFileSync(
  path.resolve(__dirname, '../../../kit-testkit/kit-app/web/src/ui/public/assets/theme-init.js'),
  'utf8'
)

const original = Object.getOwnPropertyDescriptor(window, 'matchMedia')

function prefersDark(dark: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: dark && query === '(prefers-color-scheme: dark)',
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }),
  })
}

/**
 * What the page does before any module loads: `<html>` as the build writes it (`applyThemeList`:
 * the default, every name, the dark one), then the classic script.
 */
function loadPage() {
  document.documentElement.setAttribute('data-theme', LIGHT)
  document.documentElement.setAttribute('data-themes', THEMES.join(' '))
  document.documentElement.setAttribute('data-theme-dark', DARK)
  new Function(THEME_INIT)()
  return document.documentElement.getAttribute('data-theme')
}

afterEach(() => {
  document.documentElement.removeAttribute('data-themes')
  document.documentElement.removeAttribute('data-theme-dark')
  if (original) Object.defineProperty(window, 'matchMedia', original)
  else delete (window as { matchMedia?: unknown }).matchMedia
  document.documentElement.removeAttribute('data-theme')
})

describe('a saved theme name the app no longer ships', () => {
  for (const old of ['acme-light', 'acme-dark']) {
    for (const dark of [false, true]) {
      const os = dark ? DARK : LIGHT
      it(`'${old}' under an OS that prefers ${dark ? 'dark' : 'light'} → ${os}, then saved`, () => {
        localStorage.setItem('theme', old)
        prefersDark(dark)

        // Before React: the script alone decides, and it ignores the old name.
        expect(loadPage()).toBe(os)
        expect(localStorage.getItem('theme')).toBe(old)

        // React starts from the same theme, so the first commit repaints nothing.
        expect(getInitialTheme()).toBe(os)
        const observer = new MutationObserver(() => {})
        observer.observe(document.documentElement, {
          attributeFilter: ['data-theme'],
          attributeOldValue: true,
        })
        render(<ThemeToggle />)
        // Every value the attribute held across the mount, and the one it ends on.
        const held = observer.takeRecords().map(r => r.oldValue)
        observer.disconnect()
        expect([...held, document.documentElement.getAttribute('data-theme')]).toEqual(
          held.map(() => os).concat(os)
        )

        // The listed name replaces the old one as soon as the toggle mounts…
        expect(localStorage.getItem('theme')).toBe(os)

        // …and a toggle saves the other listed name.
        const other = os === LIGHT ? DARK : LIGHT
        fireEvent.click(screen.getByRole('button'))
        expect(document.documentElement.getAttribute('data-theme')).toBe(other)
        expect(localStorage.getItem('theme')).toBe(other)

        // The next load takes the saved listed name over the OS preference.
        expect(loadPage()).toBe(other)
      })
    }
  }

  it('a saved listed name wins over the OS preference in both halves', () => {
    for (const saved of THEMES) {
      for (const dark of [false, true]) {
        localStorage.setItem('theme', saved)
        prefersDark(dark)
        expect(loadPage()).toBe(saved)
        expect(getInitialTheme()).toBe(saved)
      }
    }
  })
})
