import { describe, expect, it } from 'vitest'
import { themeTokensByName } from '../../src/design/internal/contrast.mjs'

describe('the tokens of each theme of a list, by name', () => {
  const css = `
    :root { --ink: #111111; }
    @plugin "daisyui/theme" { name: "acme-day"; --color-base-100: #ffffff; }
    /* [data-theme="acme-contrast"] { --text-primary: #ff0000; } */
    [data-theme="acme-day"] { --text-primary: var(--ink); }
    [data-theme="acme-contrast"] { --text-primary: #000000; --surface-app: #ffffff; }
    [data-theme="acme-day"] { --text-primary: #222222; }
    [data-theme="not-listed"] { --text-primary: #333333; }
  `

  it('merges every block of a name in source order, whatever the name', () => {
    const themes = themeTokensByName(css, ['acme-day', 'acme-contrast', 'acme-missing'])
    expect(themes['acme-day']).toEqual({
      name: 'acme-day',
      tokens: { '--color-base-100': '#ffffff', '--text-primary': '#222222' },
      root: { '--ink': '#111111' },
    })
    expect(themes['acme-contrast']?.tokens).toEqual({
      '--text-primary': '#000000',
      '--surface-app': '#ffffff',
    })
    expect(themes['acme-missing']).toMatchObject({ name: null, tokens: {} })
    expect(Object.keys(themes)).toEqual(['acme-day', 'acme-contrast', 'acme-missing'])
  })
})
