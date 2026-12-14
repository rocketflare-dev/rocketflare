import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'
import { applyThemeList } from '../../src/design/theme-list.mjs'
import { uiBuildReport } from '../../src/design/ui-build-report.mjs'

const HTML = `<!DOCTYPE html>
<!-- <html data-theme="commented"> -->
<html lang="en">
  <head><script src="/assets/theme-init.js"></script></head>
  <body><div id="root"></div></body>
</html>
`

const KIT = [
  { name: 'rocketflare-light', label: 'light mode', default: true },
  { name: 'rocketflare-dark', label: 'dark mode', dark: true },
]

const htmlTag = (html: string) => /\n<html\b[^>]*>/.exec(html)?.[0].trim()

describe("the app's theme list on <html>", () => {
  it('writes the default, every name and the dark theme', () => {
    expect(htmlTag(applyThemeList(HTML, KIT))).toBe(
      '<html lang="en" data-theme="rocketflare-light" data-themes="rocketflare-light rocketflare-dark" data-theme-dark="rocketflare-dark">'
    )
  })

  it('replaces what the page already says, leaving the rest of the page alone', () => {
    const stale = HTML.replace(
      '<html lang="en">',
      '<html lang="en" data-theme="old-light" data-themes="old-light" data-theme-dark="old-dark">'
    )
    const out = applyThemeList(stale, [
      { name: 'acme-day', label: 'day' },
      { name: 'acme-night', label: 'night', dark: true, default: true },
      { name: 'acme-contrast', label: 'high contrast' },
    ])
    expect(htmlTag(out)).toBe(
      '<html lang="en" data-theme="acme-night" data-themes="acme-day acme-night acme-contrast" data-theme-dark="acme-night">'
    )
    expect(out).toContain('<!-- <html data-theme="commented"> -->')
    expect(out.replace(/\n<html\b[^>]*>/, '')).toBe(stale.replace(/\n<html\b[^>]*>/, ''))
  })

  it('writes no dark theme when none is dark, the default being the first when none is marked', () => {
    expect(
      htmlTag(
        applyThemeList(HTML, [
          { name: 'a', label: 'a' },
          { name: 'b', label: 'b' },
        ])
      )
    ).toBe('<html lang="en" data-theme="a" data-themes="a b">')
  })

  it('refuses a page with no <html> tag, and a list the switch would refuse', () => {
    expect(() => applyThemeList('<body></body>', KIT)).toThrow(/no <html>/)
    expect(() => applyThemeList(HTML, [])).toThrow(/empty/)
    expect(() => applyThemeList(HTML, [{ name: 'a b', label: 'a' }])).toThrow(/not a theme name/)
    expect(() =>
      applyThemeList(HTML, [
        { name: 'a', label: 'a' },
        { name: 'a', label: 'b' },
      ])
    ).toThrow(/twice/)
  })
})

/**
 * The list reaches the page through `uiBuildReport`, the plugin every app's `vite.config.ts` has
 * called since 1.0 (the bundle check fails a build without its report): an app whose config
 * predates the theme seam, or was edited, still gets it.
 */
describe("uiBuildReport writes the app's theme list onto index.html", () => {
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  /** An app folder holding `files` (path → text). */
  const app = (files: Record<string, string>) => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'theme-list-'))
    made.push(webDir)
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(webDir, rel)), { recursive: true })
      writeFileSync(path.join(webDir, rel), text)
    }
    return webDir
  }
  const transform = async (plugin: Plugin, html: string): Promise<string> => {
    const hook = plugin.transformIndexHtml as
      | ((html: string) => Promise<string>)
      | { handler: (html: string) => Promise<string> }
    return typeof hook === 'function' ? hook(html) : hook.handler(html)
  }

  it('reads src/ui/themes.ts and writes it, in dev as in the build', async () => {
    const webDir = app({
      'src/ui/themes.ts': [
        "import type { KitTheme } from '@rocketflare/kit-ui/kit-ui'",
        'export const themes: readonly KitTheme[] = [',
        "  { name: 'acme-day', label: 'day', default: true },",
        "  { name: 'acme-night', label: 'night', dark: true },",
        ']',
      ].join('\n'),
    })
    const plugin = uiBuildReport({ webDir })
    expect(plugin.apply).toBeUndefined()
    expect(htmlTag(await transform(plugin, HTML))).toBe(
      '<html lang="en" data-theme="acme-day" data-themes="acme-day acme-night" data-theme-dark="acme-night">'
    )
  })

  it('reads a list Node cannot load alone through Vite, as the config would (plain Node)', () => {
    // An enum is TypeScript Node does not strip: the plugin falls back to Vite's module runner.
    const webDir = app({
      'src/ui/base-themes.ts': [
        'export enum Base { Day = "acme-day" }',
        'export const BASE = [{ name: Base.Day, label: "day" }]',
      ].join('\n'),
      'src/ui/themes.ts': [
        "import { BASE } from './base-themes'",
        "export const themes = [...BASE, { name: 'acme-contrast', label: 'high contrast' }]",
      ].join('\n'),
    })
    const module = pathToFileURL(
      path.resolve(import.meta.dirname, '../../src/design/theme-list.mjs')
    )
    const out = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { loadAppThemes } = await import(${JSON.stringify(module.href)})
console.log(JSON.stringify(await loadAppThemes(${JSON.stringify(webDir)})))`,
      ],
      { encoding: 'utf8' }
    )
    expect(JSON.parse(out).map((t: { name: string }) => t.name)).toEqual([
      'acme-day',
      'acme-contrast',
    ])
  })

  it('leaves the page alone when the app has no theme list', async () => {
    expect(await transform(uiBuildReport({ webDir: app({}) }), HTML)).toBe(HTML)
  })
})
