import { testKitUi } from '@rocketflare/kit-testkit/integration'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import ThemeToggle, { initialTheme, nextTheme } from '../../src/components/shell/ThemeToggle'
import {
  createKitUi,
  KIT_THEMES,
  type KitTheme,
  KitUiProvider,
  ThemeListError,
} from '../../src/kit-ui'

/** The kit's default list, as an app that hands no `themes` gets it: a light default, then a dark. */
const LIGHT = KIT_THEMES.find(t => !t.dark)?.name as string
const DARK = KIT_THEMES.find(t => t.dark)?.name as string

const theme = () => document.documentElement.getAttribute('data-theme')

describe('ThemeToggle over the kit default list', () => {
  it('defaults to the light theme and toggles to the dark one, persisting to localStorage', () => {
    render(<ThemeToggle />)

    expect(theme()).toBe(LIGHT)

    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }))

    expect(theme()).toBe(DARK)
    expect(localStorage.getItem('theme')).toBe(DARK)

    fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }))

    expect(theme()).toBe(LIGHT)
    expect(localStorage.getItem('theme')).toBe(LIGHT)
  })

  it('restores a saved theme from localStorage on mount', () => {
    localStorage.setItem('theme', DARK)
    render(<ThemeToggle />)
    expect(theme()).toBe(DARK)
  })

  it('ignores an unknown stored theme instead of desyncing from the DOM', () => {
    localStorage.setItem('theme', 'some-old-theme')
    render(<ThemeToggle />)
    expect(theme()).toBe(LIGHT)
    expect(localStorage.getItem('theme')).toBe(LIGHT)
  })
})

/** An app's own list: its own names, a third theme, a dark default. */
const OWN: readonly KitTheme[] = [
  { name: 'acme-day', label: 'day' },
  { name: 'acme-night', label: 'night', dark: true, default: true },
  { name: 'acme-contrast', label: 'high contrast' },
]

function withThemes(themes: readonly KitTheme[]) {
  const kitUi = testKitUi({ themes })
  return ({ children }: { children: ReactNode }) => (
    <KitUiProvider value={kitUi}>{children}</KitUiProvider>
  )
}

describe("ThemeToggle over the app's own list", () => {
  it('starts on the default, then steps through every theme in order', () => {
    render(<ThemeToggle />, { wrapper: withThemes(OWN) })
    expect(theme()).toBe('acme-night')

    fireEvent.click(screen.getByRole('button', { name: 'Switch to high contrast' }))
    expect(theme()).toBe('acme-contrast')
    expect(localStorage.getItem('theme')).toBe('acme-contrast')

    fireEvent.click(screen.getByRole('button', { name: 'Switch to day' }))
    expect(theme()).toBe('acme-day')

    fireEvent.click(screen.getByRole('button', { name: 'Switch to night' }))
    expect(theme()).toBe('acme-night')
  })

  it('drops a saved name of the kit default list the app no longer ships', () => {
    localStorage.setItem('theme', DARK)
    render(<ThemeToggle />, { wrapper: withThemes(OWN) })
    expect(theme()).toBe('acme-night')
  })

  it('renders nothing for a list of one, and still applies it', () => {
    const { container } = render(<ThemeToggle />, {
      wrapper: withThemes([{ name: 'acme', label: 'Acme' }]),
    })
    expect(container).toBeEmptyDOMElement()
    expect(theme()).toBe('acme')
  })
})

describe('the theme a page starts on', () => {
  it('is the saved one when the list holds it, whatever the OS prefers', () => {
    for (const prefersDark of [false, true])
      expect(initialTheme(OWN, 'acme-contrast', prefersDark)).toBe('acme-contrast')
  })

  it('is the first dark theme for an OS that prefers dark, else the default', () => {
    expect(initialTheme(KIT_THEMES, null, true)).toBe(DARK)
    expect(initialTheme(KIT_THEMES, 'gone', false)).toBe(LIGHT)
    expect(initialTheme(OWN, null, false)).toBe('acme-night')
  })

  it('is the default under a dark preference when no theme is dark', () => {
    const plain = [
      { name: 'a', label: 'a' },
      { name: 'b', label: 'b' },
    ]
    expect(initialTheme(plain, null, true)).toBe('a')
  })

  it('steps to the next theme, the last wrapping to the first', () => {
    expect(nextTheme(OWN, 'acme-day').name).toBe('acme-night')
    expect(nextTheme(OWN, 'acme-contrast').name).toBe('acme-day')
  })
})

describe('createKitUi({ themes })', () => {
  const base = testKitUi()

  it('defaults to the kit list', () => {
    expect(base.themes).toEqual(KIT_THEMES)
  })

  it.each([
    ['an empty list', []],
    [
      'a name twice',
      [
        { name: 'a', label: 'a' },
        { name: 'a', label: 'b' },
      ],
    ],
    ['a name no attribute list can carry', [{ name: 'a b', label: 'a' }]],
    [
      'two defaults',
      [
        { name: 'a', label: 'a', default: true },
        { name: 'b', label: 'b', default: true },
      ],
    ],
  ] as const)('refuses %s', (_, themes) => {
    expect(() =>
      createKitUi({
        units: [],
        nav: base.appNav,
        quickLinks: [],
        settings: base.settings,
        contracts: base.contracts,
        themes: themes as readonly KitTheme[],
      })
    ).toThrow(ThemeListError)
  })
})
