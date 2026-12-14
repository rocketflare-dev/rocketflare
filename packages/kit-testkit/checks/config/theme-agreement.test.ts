import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { applyThemeList } from '@rocketflare/kit-tools/design/theme-list'
import { uiBuildReport } from '@rocketflare/kit-tools/design/ui-build-report'
import { initialTheme } from '@rocketflare/kit-ui/components/shell/ThemeToggle'
import { KIT_THEMES, type KitTheme } from '@rocketflare/kit-ui/kit-ui'
import { describe, expect, it } from 'vitest'
import { WEB_ROOT } from '../../src/fixtures/source-files'

/**
 * The app's themes agree with the files that style them. The themes are the app's own:
 * `ui/themes.ts` is the list (`createKitUi({ themes })`), and the app may rename them, add a third
 * (high contrast) or ship one. The files that cannot import the
 * list (two stylesheets, a classic script) are held here only where a disagreement breaks a theme
 * the app ships: a theme with no DaisyUI theme or no semantic tokens renders unstyled, and a
 * no-flash script that decides otherwise than the switch paints one theme, then another. The kit's
 * own names, and which files name them in the kit, are pinned kit-only
 * (`tests/kit-only/kit-look-pins.test.ts`).
 *
 * A kit check (the always tier): a theme the app ships that renders unstyled, or flashes, fails in
 * every app. The list is read as the build reads it (`uiBuildReport`, the plugin every app's
 * `vite.config.ts` calls, reads `src/ui/themes.ts`); an app with no such file ships the kit's
 * (`KIT_THEMES`). That the built page carries the list is the bundle check's (`check-ui-bundle`,
 * `⚠ [kit-check] theme-list` in an app), which reads `dist/ui/index.html` back.
 */
const SRC = path.join(WEB_ROOT, 'src')
const THEMES_FILE = path.join(SRC, 'ui/themes.ts')
const themes: readonly KitTheme[] = existsSync(THEMES_FILE)
  ? (
      (await import(/* @vite-ignore */ pathToFileURL(THEMES_FILE).href)) as {
        themes: readonly KitTheme[]
      }
    ).themes
  : KIT_THEMES
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8')
const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const NAMES = themes.map(theme => theme.name)

describe("the app's themes", () => {
  it('each is a DaisyUI theme in shared/theme-tokens.css', () => {
    const defined = [
      ...uncommented(read('shared/theme-tokens.css')).matchAll(
        /@plugin\s+"daisyui\/theme"\s*\{[^}]*?\bname:\s*"([^"]+)"/g
      ),
    ].map(m => m[1])
    expect(NAMES.filter(name => !defined.includes(name))).toEqual([])
  })

  it('each has a block of semantic tokens in ui/theme.css', () => {
    const blocks = [
      ...uncommented(read('ui/theme.css')).matchAll(/\[data-theme=["']([^"']+)["']\]\s*\{/g),
    ].map(m => m[1])
    expect(NAMES.filter(name => !blocks.includes(name))).toEqual([])
  })
})

/**
 * `index.html` as the build writes it: through the kit's plugin, which writes the theme list. An
 * app with no `ui/themes.ts` gets no list written (the bundle check warns); the switch then runs
 * on the kit's, so the page is held to that.
 */
const hook = uiBuildReport({ webDir: WEB_ROOT }).transformIndexHtml as {
  handler: (html: string) => Promise<string>
}
const builtHtml = existsSync(THEMES_FILE)
  ? await hook.handler(read('ui/index.html'))
  : applyThemeList(read('ui/index.html'), KIT_THEMES)

/**
 * `theme-init.js` over `index.html` as the build writes it: what the page paints before React, for
 * each saved value and OS preference.
 */
function firstPaint(saved: string | null, prefersDark: boolean): string | null {
  const html = builtHtml
  const tag = /<html\b[^>]*>/.exec(html)?.[0] ?? ''
  const attributes = new Map(
    [...tag.matchAll(/\s([\w-]+)="([^"]*)"/g)].map(m => [m[1] as string, m[2] as string])
  )
  const root = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
  }
  runInNewContext(read('ui/public/assets/theme-init.js'), {
    globalThis: {},
    document: { documentElement: root },
    localStorage: { getItem: () => saved },
    window: { matchMedia: (q: string) => ({ matches: prefersDark && q.includes('dark') }) },
  })
  return root.getAttribute('data-theme')
}

describe('the no-flash script', () => {
  const cases = [...NAMES, null, 'a-theme-no-longer-shipped'].flatMap(saved =>
    [false, true].map(prefersDark => [saved, prefersDark] as const)
  )

  it.each(cases)('paints what the switch starts on (saved %s, prefers dark %s)', (saved, dark) => {
    expect(firstPaint(saved, dark)).toBe(initialTheme(themes, saved, dark))
  })
})
