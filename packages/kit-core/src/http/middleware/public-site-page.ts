/**
 * The document of a page under `/__auth/` (`public-site-auth.ts`): the kit's own, in the look a
 * site gives it (`publicSites.visitors.page`).
 *
 * A site chooses from what is here: a name, a logo, colours, and a few ways to lay the page out. It
 * hands over values and never markup or CSS, so nothing it answers can hide a warning, change the
 * form or load anything. Values that could are refused with the whole look ({@link checkedLook}):
 * text too close to its background is a warning nobody reads.
 */
import { escapeHtml } from '../../email/internal/layout'
import type { VisitorPage, VisitorPageColors, VisitorPageFont } from './internal/public-types'

/** As sent to a browser: inline, so it is small. */
const LOGO_MAX = 64 * 1024
const LOGO = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/
const HEX = /^#[0-9a-f]{6}$/i
const SITE_NAME_MAX = 80
/** WCAG AA for body text. */
const READABLE = 4.5

const FONTS = {
  sans: 'system-ui,sans-serif',
  serif: 'ui-serif,Georgia,serif',
  mono: 'ui-monospace,Menlo,monospace',
}
const FONT_FILES_MAX = 4
/** Built files, which every host of the app serves: never another host, an upload or a route. */
const FONT_FILE = /^\/(?:site-assets|assets)\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.woff2$/
const CORNERS = { square: '0', soft: '.75rem', round: '1.5rem' }
const LAYOUTS = { card: true, plain: true }
const ALIGNS = { start: true, center: true }

type Colors = Readonly<VisitorPageColors>

const KIT_COLORS = {
  light: { background: '#f5f6f8', surface: '#ffffff', text: '#1f2328', accent: '#1f2328' },
  dark: { background: '#0f1216', surface: '#181c22', text: '#e8ebef', accent: '#e8ebef' },
} satisfies Record<string, Colors>

/** A look whose every value was checked. */
export interface Look {
  siteName?: string
  logo?: string
  light: Colors
  dark?: Colors
  layout: keyof typeof LAYOUTS
  align: keyof typeof ALIGNS
  corners: keyof typeof CORNERS
  font: keyof typeof FONTS
  fontFiles: readonly { src: string; weight: string }[]
}

export const KIT_LOOK: Look = {
  ...KIT_COLORS,
  layout: 'card',
  align: 'start',
  corners: 'soft',
  font: 'sans',
  fontFiles: [],
}

const channel = (hex: string, at: number) => {
  const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const luminance = (hex: string) =>
  0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Thrown with the name of what is wrong and never its value, which the log would then hold. */
export class VisitorPageError extends Error {
  override name = 'VisitorPageError'
}
const refuse = (what: string) => new VisitorPageError(`visitors.page: ${what}`)

function checkedColors(given: VisitorPageColors, which: string): Colors {
  const { background, surface, text, accent } = given
  const colors = { background, surface, text, accent }
  for (const [key, value] of Object.entries(colors)) {
    if (typeof value !== 'string' || !HEX.test(value)) throw refuse(`colors.${which}.${key}`)
  }
  for (const under of ['background', 'surface'] as const) {
    if (contrast(text, colors[under]) < READABLE) throw refuse(`colors.${which}: text on ${under}`)
  }
  return colors
}

function oneOf<T extends object>(set: T, value: unknown, fallback: keyof T, name: string): keyof T {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !Object.hasOwn(set, value)) throw refuse(name)
  return value as keyof T
}

const isWeight = (n: unknown) => Number.isInteger(n) && Number(n) >= 1 && Number(n) <= 1000

function checkedFonts(given: VisitorPage['fontFiles']): Look['fontFiles'] {
  if (given === undefined) return []
  if (!Array.isArray(given) || given.length > FONT_FILES_MAX) throw refuse('fontFiles')
  return given.map(({ src, weight = 400 }: VisitorPageFont) => {
    if (typeof src !== 'string' || !FONT_FILE.test(src)) throw refuse('fontFiles.src')
    const range = Array.isArray(weight) ? weight : [weight]
    if (range.length < 1 || range.length > 2 || !range.every(isWeight)) {
      throw refuse('fontFiles.weight')
    }
    return { src, weight: range.join(' ') }
  })
}

/** What a site's `page` answered, checked. Throws at the first value the page may not hold. */
export function checkedLook(given: VisitorPage): Look {
  if (typeof given !== 'object' || given === null) throw refuse('no answer')
  const { siteName, logo, colors, layout, align, corners, font, fontFiles } = given
  if (siteName !== undefined) {
    const said = typeof siteName === 'string' ? siteName.trim() : ''
    if (!said || said.length > SITE_NAME_MAX) throw refuse('siteName')
  }
  if (
    logo !== undefined &&
    (typeof logo !== 'string' || logo.length > LOGO_MAX || !LOGO.test(logo))
  )
    throw refuse('logo')
  return {
    ...(siteName !== undefined && { siteName: siteName.trim() }),
    ...(logo !== undefined && { logo }),
    light: colors ? checkedColors(colors.light, 'light') : KIT_COLORS.light,
    // A site that gives only light colours has a light page: the kit's dark ones are not its brand.
    ...(colors
      ? colors.dark && { dark: checkedColors(colors.dark, 'dark') }
      : { dark: KIT_COLORS.dark }),
    layout: oneOf(LAYOUTS, layout, KIT_LOOK.layout, 'layout'),
    align: oneOf(ALIGNS, align, KIT_LOOK.align, 'align'),
    corners: oneOf(CORNERS, corners, KIT_LOOK.corners, 'corners'),
    font: oneOf(FONTS, font, KIT_LOOK.font, 'font'),
    fontFiles: checkedFonts(fontFiles),
  }
}

const vars = ({ background, surface, text, accent }: Colors) => {
  const label = contrast(accent, '#ffffff') >= contrast(accent, '#000000') ? '#ffffff' : '#000000'
  // A button that all but matches the page still has an edge.
  const edge = contrast(accent, surface) < 3 || contrast(accent, background) < 3 ? text : accent
  return `--bg:${background};--surface:${surface};--text:${text};--accent:${accent};--label:${label};--edge:${edge}`
}

function styleOf({ light, dark, layout, align, corners, font, fontFiles }: Look): string {
  const family = `${fontFiles.length > 0 ? 'site,' : ''}${FONTS[font]}`
  const radius = CORNERS[corners]
  return [
    // `swap`: the words are there in the fallback before the file is, and without it.
    ...fontFiles.map(
      f =>
        `@font-face{font-family:site;src:url(${f.src}) format("woff2");font-weight:${f.weight};font-display:swap}`
    ),
    `:root{color-scheme:${dark ? 'light dark' : 'light'};${vars(light)}}`,
    dark ? `@media(prefers-color-scheme:dark){:root{${vars(dark)}}}` : '',
    '*{box-sizing:border-box}',
    `body{margin:0;min-height:100vh;min-height:100svh;display:grid;align-content:center;justify-items:center;padding:1rem;font:16px/1.5 ${family};color:var(--text);background:var(--bg)}`,
    `main{width:100%;max-width:27rem;overflow-wrap:anywhere;text-align:${align}`,
    layout === 'card'
      ? `;padding:clamp(1.25rem,6vw,2rem);background:var(--surface);border:1px solid color-mix(in srgb,var(--text) 14%,transparent);border-radius:${radius}}`
      : ';padding:.5rem}',
    `header{display:flex;align-items:center;justify-content:${align};gap:.625rem;margin:0 0 1.25rem;font-weight:600}`,
    'header img{display:block;height:2.5rem;max-width:100%;object-fit:contain}',
    'h1{font-size:1.375rem;line-height:1.3;margin:0 0 .75rem;text-wrap:balance}',
    'p{margin:0 0 .75rem}p:last-child{margin-bottom:0}',
    'a{color:inherit;text-underline-offset:.2em}',
    'form{margin:1.25rem 0 0}',
    `button{width:100%;min-height:2.75rem;padding:.6rem 1.2rem;font:inherit;font-weight:600;color:var(--label);background:var(--accent);border:1px solid var(--edge);border-radius:calc(${radius} * .6);cursor:pointer}`,
    'button:hover{text-decoration:underline;text-underline-offset:.2em}',
    'button:focus-visible,a:focus-visible{outline:3px solid var(--text);outline-offset:3px}',
  ].join('')
}

/** The kit's words for one page. `body` is markup the kit wrote, its values escaped. */
export interface SitePage {
  title: string
  body: string
  /** Shown above the title when the title does not hold it. */
  siteName?: string | null
}

/** The document and the policy that goes with it: its one style, its logo, its own fonts, a form to this host. */
export async function sitePage(
  origin: string,
  { title, body, siteName }: SitePage,
  look: Look
): Promise<{ html: string; csp: string }> {
  const style = styleOf(look)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(style))
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)))
  const csp = [
    "default-src 'none'",
    `style-src 'sha256-${hash}'`,
    ...(look.logo ? ['img-src data:'] : []),
    ...(look.fontFiles.length > 0 ? [`font-src ${origin}`] : []),
    `form-action ${origin}`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
  const name = siteName && !title.includes(siteName) ? `<span>${escapeHtml(siteName)}</span>` : ''
  const logo = look.logo ? `<img src="${look.logo}" alt="">` : ''
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${style}</style></head>
<body><main>${logo || name ? `<header>${logo}${name}</header>` : ''}<h1>${escapeHtml(title)}</h1>
${body}</main></body></html>`
  return { html, csp }
}
