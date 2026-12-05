/**
 * The replant's theme carry. A 0.x app's rename wrote its theme names as `<slug>-light` and
 * `<slug>-dark`; 1.0 fixes them as `rocketflare-light` and `rocketflare-dark` in every app. The
 * app's colours, fonts and other tokens are carried declaration by declaration (`mergeCss`, both
 * 0.x sides read with the fixed names):
 *
 * | 0.x                                                   | 1.0                                     |
 * |-------------------------------------------------------|-----------------------------------------|
 * | `shared/theme-tokens.css` (the DaisyUI themes, fonts) | `shared/theme-tokens.css`               |
 * | `ui/index.css` `[data-theme]` blocks and own rules    | `ui/theme.css` (the token blocks), `ui/index.css` (the app's rules) |
 * | `ui/index.html`, `public/assets/theme-init.js`        | the same paths, taken whole when 1.0 left them as the pin had them |
 *
 * A rule the app changed that 1.0 moved into kit-ui's stylesheet is an item (an edit to that
 * stylesheet, or an override in the app's `ui/index.css`). Every other file of the app that names the old theme
 * names (the app's own code; an installed plugin's files are the plugin step's) is one item. The
 * `.login-art*` rules are the brand seam's.
 *
 * A copy that renamed its themes away from `<slug>-*` names them in its `ui/components/
 * ThemeToggle.tsx` (`themePrefixOf`): the app's side is read with that prefix, the kit's at the
 * pin with the slug. `ThemeToggle.tsx` itself is 1.0's kit-ui component with the fixed names: an
 * edit that only renamed the themes is carried by them, any other edit is an item
 * (`carryThemeToggle`). Kit repository only.
 */
import {
  fixThemeNames,
  leftover,
  mergeCss,
  sameText,
  themePrefixOf,
  threeWay,
  unifiedDiff,
} from './carry-lib.mjs'

const UI = 'apps/web/src/ui'
export const TOKENS = 'apps/web/src/shared/theme-tokens.css'
export const INDEX_CSS = `${UI}/index.css`
export const THEME_CSS = `${UI}/theme.css`
export const THEME_TOGGLE = `${UI}/components/ThemeToggle.tsx`
export const WHOLE = Object.freeze([`${UI}/index.html`, `${UI}/public/assets/theme-init.js`])
const notArt = key => !/(^|[\s>,])\.login-art/.test(key)

/**
 * The stylesheets carried, pure. `old`/`pin` hold the 0.x texts of `TOKENS` and `INDEX_CSS` (the
 * app's, the kit's at the pin in the app's names), `now` the 1.0 texts of `TOKENS`, `THEME_CSS`
 * and `INDEX_CSS`. `{ files, applied, leftovers }`.
 */
export function carryTheme({ old, pin, now, slug, prefix = slug }) {
  const fix = t => fixThemeNames(t, slug)
  const fixOld = t => fixThemeNames(t, prefix)
  const files = {}
  const applied = []
  const leftovers = []
  const run = (from, targets, appendTo, filter) => {
    if (
      old[from] === null ||
      old[from] === undefined ||
      pin[from] === null ||
      pin[from] === undefined
    )
      return
    const r = mergeCss({
      base: fix(pin[from]),
      ours: fixOld(old[from]),
      targets: Object.fromEntries(targets.map(p => [p, files[p] ?? now[p]])),
      appendTo,
      filter,
    })
    Object.assign(files, r.texts)
    applied.push(...r.applied.map(a => `${from.split('/').pop()}: ${a}`))
    for (const l of r.leftovers) {
      leftovers.push(
        leftover(
          `css:${from}:${l.key}`,
          from,
          l.removed
            ? `${from}: the app removed \`${l.key}\`, which 1.0 still has: remove or override it by hand`
            : `${from}: the app changed \`${l.key}\`, which 1.0 keeps in kit-ui's stylesheet: override it in ${INDEX_CSS} or copy it out`,
          JSON.stringify(l.changes ?? l, null, 2)
        )
      )
    }
  }
  run(TOKENS, [TOKENS], TOKENS, () => true)
  run(INDEX_CSS, [THEME_CSS, INDEX_CSS], INDEX_CSS, notArt)
  return { files, applied, leftovers }
}

/**
 * The app's 0.x `ThemeToggle.tsx` against the kit's at the pin, both under the fixed names: null
 * when the app changed nothing else (1.0's kit-ui toggle already has the fixed names), else the
 * leftover for the edit.
 */
export function carryThemeToggle({ old, pin, slug, prefix = slug, inventory = null }) {
  if (old === null || old === undefined || pin === null || pin === undefined) return null
  const ours = fixThemeNames(old, prefix)
  const base = fixThemeNames(pin, slug)
  if (sameText(ours, base)) return null
  return leftover(
    THEME_TOGGLE,
    THEME_TOGGLE,
    `${THEME_TOGGLE}: the app changed the theme toggle beyond its theme names; 1.0's is kit-ui's (packages/kit-ui/src/components/shell/internal/ThemeToggle.tsx): re-make the change through a seam, or patch kit-ui`,
    unifiedDiff(base, ours, { from: 'the kit at the pin', to: 'the app' }),
    inventory ? { inventory } : {}
  )
}

export const seam = {
  id: 'theme',
  title: 'the theme: tokens and stylesheets under the fixed theme names',
  run(ctx) {
    const slug = ctx.names.slug
    // The app's own theme names, where it renamed them away from `<slug>-*`.
    const prefix = themePrefixOf(ctx.old(THEME_TOGGLE)) ?? slug
    const fix = t => fixThemeNames(t, slug)
    const fixOld = t => fixThemeNames(t, prefix)
    const r = carryTheme({
      old: { [TOKENS]: ctx.old(TOKENS), [INDEX_CSS]: ctx.old(INDEX_CSS) },
      pin: { [TOKENS]: ctx.pin(TOKENS), [INDEX_CSS]: ctx.pin(INDEX_CSS) },
      now: {
        [TOKENS]: ctx.now(TOKENS),
        [THEME_CSS]: ctx.now(THEME_CSS),
        [INDEX_CSS]: ctx.now(INDEX_CSS),
      },
      slug,
      prefix,
    })
    const writes = Object.entries(r.files).map(([path, text]) => ({ path, text }))
    const notes = r.applied.length ? [...r.applied] : ['no token or rule of the app’s to apply']
    if (prefix !== slug)
      notes.push(
        `the app's theme names are \`${prefix}-light\`/\`${prefix}-dark\` (its ThemeToggle.tsx), read as the fixed names`
      )
    const leftovers = [...r.leftovers]
    const toggle = carryThemeToggle({
      old: ctx.old(THEME_TOGGLE),
      pin: ctx.pin(THEME_TOGGLE),
      slug,
      prefix,
      inventory: ctx.inventoryId(THEME_TOGGLE),
    })
    if (toggle) leftovers.push(toggle)
    for (const p of WHOLE) {
      const ours = ctx.old(p)
      const base = ctx.pin(p)
      const theirs = ctx.now(p)
      if (ours === null || theirs === null || sameText(fixOld(ours), fix(base))) continue
      if (sameText(fix(base), theirs)) {
        writes.push({ path: p, text: fixOld(ours), format: false })
        notes.push(`${p}: the app's, taken whole with the fixed theme names`)
      } else {
        const proposal = threeWay({ base: fix(base), ours: fixOld(ours), theirs })
        leftovers.push(
          leftover(
            p,
            p,
            `${p}: the app edited it and 1.0 changed it too: re-apply the app's edit`,
            unifiedDiff(fix(base), fixOld(ours), { from: 'the kit at the pin', to: 'the app' }),
            {
              inventory: ctx.inventoryId(p),
              proposal: { path: p, text: proposal.text, conflicts: proposal.conflicts },
            }
          )
        )
      }
    }
    // An installed plugin's files are the plugin step's: it fixes their theme names by rule.
    const pluginFiles = new Set(
      (ctx.inventory?.files ?? []).filter(f => f.class === 'plugin').map(f => f.path)
    )
    const handled = new Set([TOKENS, INDEX_CSS, THEME_TOGGLE, ...WHOLE, ...pluginFiles])
    const re = new RegExp(
      `(?<![\\w-])${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(light|dark)(?![\\w-])`
    )
    const naming = ctx
      .oldPaths()
      .filter(
        p =>
          !handled.has(p) &&
          !p.startsWith('apps/web/migrations/') &&
          /\.(css|html|js|mjs|ts|tsx|json)$/.test(p)
      )
      .filter(p => re.test(ctx.old(p) ?? ''))
      .filter(p => !sameText(fixOld(ctx.old(p)), ctx.pin(p) === null ? null : fix(ctx.pin(p))))
    if (naming.length) {
      leftovers.push(
        leftover(
          'other-files',
          naming,
          `${naming.length} other file(s) name the old theme names (\`${prefix}-light\`/\`${prefix}-dark\`): the app's own code is fixed by the import rewrite (an installed plugin's files are the plugin step's); tests/config/theme-names.test.ts holds them after`
        )
      )
    }
    const covers = ctx
      .carryIds('theme')
      .filter(id => !leftovers.some(l => l.paths.includes(ctx.pathOfId(id))))
    return { writes, leftovers, notes, covers }
  },
}
