import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import ThemeToggle, {
  getInitialTheme,
  THEMES,
} from '../../src/components/shell/internal/ThemeToggle'

/**
 * A saved theme the app no longer ships (an app renamed before the theme names were fixed saved
 * `<slug>-light` / `<slug>-dark`) falls back to the OS preference once, and the fixed name is
 * saved from then on. Two halves agree on it: `theme-init.js` sets `data-theme` before the first
 * paint, and `ThemeToggle` starts from the same answer, so React never repaints a different
 * theme over the script's (no flash), then saves it.
 */
const [LIGHT, DARK] = THEMES
const THEME_INIT = readFileSync(
  path.resolve(__dirname, '../../../../apps/web/src/ui/public/assets/theme-init.js'),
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

/** What the page does before any module loads: the HTML's default, then the classic script. */
function loadPage() {
  document.documentElement.setAttribute('data-theme', LIGHT)
  new Function(THEME_INIT)()
  return document.documentElement.getAttribute('data-theme')
}

afterEach(() => {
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

        // The fixed name replaces the old one as soon as the toggle mounts…
        expect(localStorage.getItem('theme')).toBe(os)

        // …and a toggle saves the other fixed name.
        const other = os === LIGHT ? DARK : LIGHT
        fireEvent.click(screen.getByRole('button'))
        expect(document.documentElement.getAttribute('data-theme')).toBe(other)
        expect(localStorage.getItem('theme')).toBe(other)

        // The next load takes the saved fixed name over the OS preference.
        expect(loadPage()).toBe(other)
      })
    }
  }

  it('a saved fixed name wins over the OS preference in both halves', () => {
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
