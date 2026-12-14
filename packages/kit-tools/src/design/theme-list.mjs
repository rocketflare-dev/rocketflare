/**
 * The app's theme list, written onto `index.html`'s `<html>` (`src/ui/themes.ts`, the list it hands
 * `createKitUi({ themes })`): the no-flash script (`public/assets/theme-init.js`) is a classic
 * script that cannot import, so it reads the list from the page. Three attributes: `data-theme`,
 * the default (the page's theme before any script runs); `data-themes`, every name,
 * space-separated; `data-theme-dark`, the theme an OS that prefers dark starts on (none when no
 * theme is dark). The list is checked as `createKitUi` checks it, so a build cannot write one the
 * switch would refuse.
 *
 * `uiBuildReport` (`./ui-build-report.mjs`), the plugin every app's `vite.config.ts` calls, writes
 * it in dev and in the build ({@link loadAppThemes}); the bundle check reads the built page back
 * ({@link themeListOf}). No line of the app's Vite config carries it, so an app that edits that
 * file cannot drop it.
 */
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** Where an app keeps its theme list, relative to its folder (`apps/web`). */
export const THEMES_FILE = 'src/ui/themes.ts'

const THEME_NAME = /^[A-Za-z][\w-]*$/
const COMMENT = /<!--[\s\S]*?-->/g
const HTML_TAG = /<html\b[^>]*>/gi
const THEME_ATTRIBUTE = /\s+data-theme(?:s|-dark)?\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi

function checked(themes) {
  if (!Array.isArray(themes) || themes.length === 0)
    throw new Error('the theme list is empty: ship at least one theme (ui/themes.ts)')
  const seen = new Set()
  for (const theme of themes) {
    if (typeof theme?.name !== 'string' || !THEME_NAME.test(theme.name))
      throw new Error(
        `'${theme?.name}' is not a theme name: a letter, then letters, digits, '-' or '_'`
      )
    if (seen.has(theme.name)) throw new Error(`the theme '${theme.name}' is listed twice`)
    seen.add(theme.name)
  }
  if (themes.filter(theme => theme.default).length > 1)
    throw new Error('more than one theme is marked `default`')
  return themes
}

/** `html` with the theme list on its first `<html>` tag outside a comment, replacing any there. */
export function applyThemeList(html, themes) {
  const list = checked(themes)
  const fallback = list.find(theme => theme.default) ?? list[0]
  const dark = list.find(theme => theme.dark)
  const comments = [...html.matchAll(COMMENT)].map(m => [m.index, m.index + m[0].length])
  const match = [...html.matchAll(HTML_TAG)].find(
    m => !comments.some(([start, end]) => m.index >= start && m.index < end)
  )
  if (!match) throw new Error('index.html has no <html> tag to carry the theme list')
  const attributes = [
    `data-theme="${fallback.name}"`,
    `data-themes="${list.map(theme => theme.name).join(' ')}"`,
    ...(dark ? [`data-theme-dark="${dark.name}"`] : []),
  ].join(' ')
  const tag = match[0].replace(THEME_ATTRIBUTE, '').replace(/\s*(\/?)>$/, ` ${attributes}$1>`)
  return html.slice(0, match.index) + tag + html.slice(match.index + match[0].length)
}

/**
 * The app's theme list (`src/ui/themes.ts`'s `themes`), or null when the app has none. Node reads
 * the file first (its type-only imports are stripped); a list built from a value Node cannot load
 * (a `.tsx` module, an `@/` path) is read through Vite's module runner, as the Vite config itself
 * would read it. Read afresh each call, so dev follows an edit.
 */
export async function loadAppThemes(webDir) {
  const file = path.join(webDir, THEMES_FILE)
  if (!existsSync(file)) return null
  let mod
  try {
    mod = await import(`${pathToFileURL(file).href}?t=${statSync(file).mtimeMs}`)
  } catch {
    const { runnerImport } = await import('vite')
    mod = (
      await runnerImport(file, {
        configFile: false,
        root: webDir,
        logLevel: 'silent',
        resolve: { alias: { '@': path.join(webDir, 'src') } },
      })
    ).module
  }
  if (!Array.isArray(mod?.themes)) throw new Error(`${THEMES_FILE} exports no \`themes\` list`)
  return checked(mod.themes)
}

/** The theme names `html`'s first `<html>` tag outside a comment carries (`data-themes`), or null. */
export function themeListOf(html) {
  const comments = [...html.matchAll(COMMENT)].map(m => [m.index, m.index + m[0].length])
  const tag = [...html.matchAll(HTML_TAG)].find(
    m => !comments.some(([start, end]) => m.index >= start && m.index < end)
  )?.[0]
  const value = tag && /\sdata-themes\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)
  if (!value) return null
  return (value[1] ?? value[2] ?? value[3] ?? '').split(/\s+/).filter(Boolean)
}
