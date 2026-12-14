/**
 * The kit's contrast floors (WCAG 2.x relative luminance), in ONE place: the UI gate
 * (`packages/kit-testkit/checks/config/contrast.test.ts`) asserts them over the tokens the app ships, and
 * `node packages/kit-tools/bin/design-docs.mjs --contrast` over the same tokens with `docs/design/brand.css`
 * layered on, so the brand step can nudge a palette until it passes before the app adopts it.
 *
 * The floors: text ≥ 4.5:1 on every surface it sits on, each DaisyUI colour ≥ 4.5:1 against its
 * `-content`, each semantic colour readable as text on the panel and on its own tone surface,
 * `--border-control` and `--focus-ring` ≥ 3:1, the shell's rail, series, selection and flare
 * (`SHELL_PAIRS`), and `--color-secondary` equal to `--text-secondary` (DaisyUI's
 * `text-secondary` utility must mean the token).
 *
 * Pure: it takes CSS text and returns data. `themeTokensByName` finds each theme of a list by its
 * name (the app's `ui/themes.ts`: any names, any number); `themeTokens`, the brand step's, finds a
 * light and a dark by the name's `-light` / `-dark` suffix, so any prefix matches.
 */

/** CSS without its comments. */
export function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** `--name: value;` pairs of one block body, in source order. */
export function declarations(body) {
  const out = {}
  for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
    out[name] = value.trim()
  return out
}

/** `light` / `dark` for a theme name, by its suffix, else null. */
export function themeKind(name) {
  if (typeof name !== 'string') return null
  if (/-light$/.test(name)) return 'light'
  if (/-dark$/.test(name)) return 'dark'
  return null
}

/**
 * The tokens of each theme: every `@plugin "daisyui/theme"` block and every `[data-theme="…"]`
 * block, merged in source order (later wins) — which is the order the browser resolves them in,
 * since the app's `index.css` semantic blocks come after the DaisyUI theme it imports. `root` on
 * each theme is the `:root` declarations, the same object for both: what a `var()` in a theme
 * falls back to when the theme does not declare the name itself.
 */
export function themeTokens(css) {
  const { root, blocks } = themeBlocks(css)
  const out = { light: { name: null, tokens: {}, root }, dark: { name: null, tokens: {}, root } }
  for (const block of blocks) {
    const kind = themeKind(block.name)
    if (!kind) continue
    out[kind].name ??= block.name
    Object.assign(out[kind].tokens, declarations(block.body))
  }
  return out
}

/**
 * The tokens of each named theme, whatever its name (an app's own list: `ui/themes.ts`), merged
 * as `themeTokens` merges them; a name with no block has `name: null` and no tokens.
 */
export function themeTokensByName(css, names) {
  const { root, blocks } = themeBlocks(css)
  const out = {}
  for (const name of names) out[name] = { name: null, tokens: {}, root }
  for (const block of blocks) {
    const theme = Object.hasOwn(out, block.name) ? out[block.name] : null
    if (!theme) continue
    theme.name = block.name
    Object.assign(theme.tokens, declarations(block.body))
  }
  return out
}

/** The `:root` declarations and every theme block of `css`, in source order. */
function themeBlocks(css) {
  const clean = stripComments(css)
  const root = {}
  for (const m of clean.matchAll(/(?:^|[}\s;]):root\s*\{([^}]*)\}/g))
    Object.assign(root, declarations(m[1]))
  const blocks = [
    ...[...clean.matchAll(/@plugin\s+"daisyui\/theme"\s*\{([^}]*)\}/g)].map(m => ({
      index: m.index,
      name: /name:\s*"([\w-]+)"/.exec(m[1])?.[1],
      body: m[1],
    })),
    ...[...clean.matchAll(/\[data-theme="([\w-]+)"\]\s*\{([^}]*)\}/g)].map(m => ({
      index: m.index,
      name: m[1],
      body: m[2],
    })),
  ].sort((a, b) => a.index - b.index)
  return { root, blocks }
}

// ------------------------------------------------------------------ Colours

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))

function hex(value) {
  const s = value.replace('#', '')
  const full = s.length === 3 ? [...s].map(c => c + c).join('') : s
  return [0, 2, 4].map(i => Number.parseInt(full.slice(i, i + 2), 16))
}

const toLinear = c => {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const fromLinear = l => {
  const v = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055
  return clamp(Math.round(v * 255), 0, 255)
}

/** OKLCH (L 0–1, C, H degrees) → sRGB 0–255, clamped into gamut. */
function oklchToRgb(L, C, H) {
  const h = (H * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ].map(fromLinear)
}

/** sRGB 0–255 → OKLCH [L 0–1, C, H degrees]. */
export function rgbToOklch(rgb) {
  const [r, g, b] = rgb.map(toLinear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const C = Math.sqrt(A * A + B * B)
  let H = (Math.atan2(B, A) * 180) / Math.PI
  if (H < 0) H += 360
  return [L, C, C < 1e-4 ? 0 : H]
}

/** `oklch(L% C H)` text for an sRGB colour, rounded so the same input always prints the same. */
export function oklchText(rgb) {
  const [L, C, H] = rgbToOklch(rgb)
  const n = (v, d) => Number(v.toFixed(d)).toString()
  return `oklch(${n(L * 100, 2)}% ${n(C, 4)} ${n(H, 2)})`
}

const number = (s, percentOf = 1) =>
  s.endsWith('%') ? (Number.parseFloat(s) / 100) * percentOf : Number.parseFloat(s)

/**
 * sRGB 0–255 for a token value, or null when it is not a colour this module reads: `#rgb`,
 * `#rrggbb`, `rgb(r g b)` / `rgb(r, g, b)`, `oklch(L C H)` and `color-mix(in srgb|oklch, A p%, B)`.
 * The kit's own tokens are `oklch()` on the brand hue, hex for the state colours, and
 * `color-mix(in srgb, …)`.
 */
export function parseColour(value) {
  const v = String(value).trim()
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) return hex(v)
  const rgb =
    /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)\s*(?:[/,]\s*[\d.]+%?\s*)?\)$/i.exec(v)
  if (rgb) return rgb.slice(1, 4).map(c => clamp(Math.round(number(c, 255)), 0, 255))
  const ok =
    /^oklch\(\s*([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+)(?:deg)?\s*(?:\/\s*[\d.]+%?\s*)?\)$/i.exec(v)
  if (ok) return oklchToRgb(number(ok[1]), number(ok[2], 0.4), Number.parseFloat(ok[3]))
  const mix = /^color-mix\(\s*in\s+(srgb|oklch)\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*(.+?)\s*\)$/i.exec(v)
  if (mix) {
    const a = parseColour(mix[2])
    const b = parseColour(mix[4])
    if (!a || !b) return null
    const p = Number(mix[3]) / 100
    if (mix[1].toLowerCase() === 'srgb') return a.map((c, i) => Math.round(c * p + b[i] * (1 - p)))
    const [la, ca, ha] = rgbToOklch(a)
    const [lb, cb, hb] = rgbToOklch(b)
    let dh = ha - hb
    if (dh > 180) dh -= 360
    if (dh < -180) dh += 360
    return oklchToRgb(la * p + lb * (1 - p), ca * p + cb * (1 - p), hb + dh * p)
  }
  return null
}

const VAR_REF = /var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/

/**
 * A token's value with every `var(--other)` in it replaced by that token's own value, followed
 * through as many aliases as it takes, as the browser would on one theme: the theme's `tokens`
 * first, then `root`. `{ value }`, or `{ error }` for a cycle or a name nothing declares (and no
 * `var()` fallback covers).
 */
export function resolveToken(name, tokens, root = {}) {
  const lookup = n => (n in tokens ? tokens[n] : root[n])
  const walk = (value, path) => {
    let out = String(value)
    for (let m = VAR_REF.exec(out); m; m = VAR_REF.exec(out)) {
      const [whole, ref, fallback] = m
      let replacement
      if (path.includes(ref)) throw new Error(`${[...path, ref].join(' → ')} is a cycle`)
      if (lookup(ref) !== undefined) replacement = walk(lookup(ref), [...path, ref])
      else if (fallback !== undefined) replacement = walk(fallback.trim(), path)
      else throw new Error(`${path[path.length - 1]} refers to ${ref}, which is not defined`)
      out = out.slice(0, m.index) + replacement + out.slice(m.index + whole.length)
    }
    return out.trim()
  }
  if (lookup(name) === undefined) return { error: `${name} is not defined` }
  try {
    return { value: walk(lookup(name), [name]) }
  } catch (err) {
    return { error: err.message }
  }
}

const luminance = rgb => {
  const [r, g, b] = rgb.map(c => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2.x contrast ratio of two sRGB colours. */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// -------------------------------------------------------------------- Pairs

const SEMANTIC = ['primary', 'accent', 'info', 'success', 'warning', 'error']
const FILLS = ['primary', 'secondary', 'accent', 'neutral', 'info', 'success', 'warning', 'error']
const TEXT = ['--text-primary', '--text-secondary', '--text-muted']
const TEXT_SURFACES = [
  '--surface-app',
  '--surface-panel',
  '--surface-inset',
  '--surface-raised',
  '--surface-nav',
  '--surface-hover',
]

/**
 * The tinted shell's pairs: rail text on the rail and on its hover and selected fills, the
 * rail's focus ring on the rail, each chart series as a graphic on the panel (3:1, WCAG 1.4.11),
 * ink on the text-selection and selected-row fills, the primary as text on a selected row, and
 * the flare on the rail-toned login panel it draws on; text, links and the selection on an
 * assistant chat turn (`--surface-bubble`), and the initials avatar's primary edge on the top bar.
 */
export const SHELL_PAIRS = [
  ['--rail-text', '--rail-surface', 4.5],
  ['--rail-text-muted', '--rail-surface', 4.5],
  ['--rail-text', '--rail-hover', 4.5],
  ['--rail-text-muted', '--rail-hover', 4.5],
  ['--rail-active-text', '--rail-active', 4.5],
  ['--rail-focus-ring', '--rail-surface', 3],
  ...[1, 2, 3, 4, 5].map(i => [`--series-${i}`, '--surface-panel', 3]),
  ['--text-primary', '--selection-surface', 4.5],
  ['--text-primary', '--surface-active', 4.5],
  ['--color-primary', '--surface-active', 4.5],
  ['--flare', '--rail-surface', 3],
  ...TEXT.map(t => [t, '--surface-bubble', 4.5]),
  ['--color-primary', '--surface-bubble', 4.5],
  ['--text-primary', '--selection-bubble', 4.5],
  ['--color-primary', '--surface-header', 3],
]

/** `[foreground, background, floor]` — the same list for both themes. */
export function contrastPairs() {
  return [
    ...TEXT.flatMap(t => TEXT_SURFACES.map(s => [t, s, 4.5])),
    ['--color-base-content', '--color-base-100', 4.5],
    ['--color-base-content', '--color-base-200', 4.5],
    ...FILLS.map(c => [`--color-${c}-content`, `--color-${c}`, 4.5]),
    ...SEMANTIC.map(c => [`--color-${c}`, '--surface-panel', 4.5]),
    ...SEMANTIC.filter(c => c !== 'accent').map(c => [`--color-${c}`, `--tone-${c}-surface`, 4.5]),
    ['--border-control', '--surface-panel', 3],
    ['--focus-ring', '--surface-panel', 3],
    ['--focus-ring', '--surface-app', 3],
    ...SHELL_PAIRS,
  ]
}

/** Tokens that must hold the same value: DaisyUI's `text-secondary` utility wins over the class. */
export const EQUAL_TOKENS = [['--color-secondary', '--text-secondary']]

/**
 * One pair's verdict. `ratio` is rounded to two places before it is compared, as the gate always
 * has; `problem` is set when a token is missing, an alias does not resolve, or the value is not a
 * colour this module reads. A `var()` alias is followed (`resolveToken`) through the theme's
 * tokens, then `root`; `fgValue` / `bgValue` show what it resolved to.
 */
export function checkPair(tokens, fg, bg, floor, root = {}) {
  const fgr = resolveToken(fg, tokens, root)
  const bgr = resolveToken(bg, tokens, root)
  const result = { fg, bg, floor, fgValue: fgr.value, bgValue: bgr.value, ratio: null }
  for (const [name, r] of [
    [fg, fgr],
    [bg, bgr],
  ]) {
    if (r.error) return { ...result, ok: false, problem: r.error }
    if (!parseColour(r.value)) {
      const raw = tokens[name] ?? root[name]
      const shown = raw === r.value ? raw : `${raw} (${r.value})`
      return { ...result, ok: false, problem: `${name} is not a colour: ${shown}` }
    }
  }
  const ratio = Number(contrastRatio(parseColour(fgr.value), parseColour(bgr.value)).toFixed(2))
  return { ...result, ratio, ok: ratio >= floor }
}

/** Every pair and equality of one theme's tokens: `{ pairs, equal, failures }`. */
export function checkTheme(tokens, root = {}) {
  const pairs = contrastPairs().map(([fg, bg, floor]) => checkPair(tokens, fg, bg, floor, root))
  const value = name => resolveToken(name, tokens, root).value
  const equal = EQUAL_TOKENS.map(([a, b]) => ({
    a,
    b,
    aValue: value(a),
    bValue: value(b),
    ok: value(a) !== undefined && value(a)?.toLowerCase() === value(b)?.toLowerCase(),
  }))
  return {
    pairs,
    equal,
    failures: pairs.filter(p => !p.ok).length + equal.filter(e => !e.ok).length,
  }
}
