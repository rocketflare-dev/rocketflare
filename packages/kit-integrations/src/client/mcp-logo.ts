/**
 * A remote MCP server's logo, fetched by the app's server so that no browser ever loads anything
 * from the vendor: the screens show the `data:` URL kept on the server's row (`mcpLogoSchema`).
 *
 * **Where it comes from**, first found wins:
 * 1. the icons the server names for itself (`serverInfo.icons`, from `server/discover` or
 *    `initialize`): a `data:` icon is read as it is, an https one is fetched from its own host;
 * 2. the site's `<link rel="icon">` on the server's origin, on that origin's host only;
 * 3. `/favicon.ico` on the server's origin.
 *
 * **What it may be**: every URL passes the URL guard (https, the default port, a public host, no
 * credentials) and is pinned to one host, a redirect included (at most `MCP_LOGO_MAX_REDIRECTS`,
 * each guarded again). The answer is `image/png`, `image/x-icon`, `image/webp` or `image/jpeg`, by
 * its header AND its first bytes, at most `MCP_LOGO_MAX_BYTES`. **SVG is refused**: it can carry
 * script, and sanitising it is a parser this file does not want. Every fetch has a deadline, sends
 * no credential and no cookie, and a failure is no logo, never an error.
 */

import {
  MCP_LOGO_MAX_BYTES,
  type MCP_LOGO_TYPES,
  publicHttpsUrlProblem,
} from '@rocketflare/kit-contracts/integrations'

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>
type LogoType = (typeof MCP_LOGO_TYPES)[number]

/** One icon as a server names it (`Icon` in the MCP schema): only what this file reads. */
export interface McpIcon {
  readonly src: string
  readonly mimeType: string | null
  readonly sizes: readonly string[]
  readonly theme: 'light' | 'dark' | null
}

export const MCP_LOGO_TIMEOUT_MS = 5_000
export const MCP_LOGO_MAX_REDIRECTS = 3
/** The most of the origin's page read to find its `<link rel="icon">`. */
export const MCP_LOGO_PAGE_MAX_BYTES = 256 * 1024
/** The most icons a server's own list is tried for. */
const MAX_ICONS = 8

/** The header types taken, and the one each is kept as. */
const DECLARED: Record<string, LogoType> = {
  'image/png': 'image/png',
  'image/x-icon': 'image/x-icon',
  'image/vnd.microsoft.icon': 'image/x-icon',
  'image/webp': 'image/webp',
  'image/jpeg': 'image/jpeg',
}

/** The icons in a `serverInfo`, by shape only (at most `MAX_ICONS`); anything else is dropped. */
export function iconsOf(info: unknown): McpIcon[] {
  const list = (info as { icons?: unknown } | null)?.icons
  if (!Array.isArray(list)) return []
  const out: McpIcon[] = []
  for (const item of list.slice(0, MAX_ICONS)) {
    const icon = item as Record<string, unknown> | null
    if (!icon || typeof icon.src !== 'string' || icon.src.length > 200_000) continue
    out.push({
      src: icon.src,
      mimeType: typeof icon.mimeType === 'string' ? icon.mimeType.toLowerCase() : null,
      sizes: Array.isArray(icon.sizes)
        ? icon.sizes.filter((s): s is string => typeof s === 'string').slice(0, 8)
        : [],
      theme: icon.theme === 'light' || icon.theme === 'dark' ? icon.theme : null,
    })
  }
  return out
}

/** The type the bytes are, by their signature; `svg` for markup, null for anything else. */
export function sniffLogo(bytes: Uint8Array): LogoType | 'svg' | null {
  const at = (i: number) => bytes[i] ?? -1
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png'
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg'
  if (at(0) === 0 && at(1) === 0 && at(2) === 1 && at(3) === 0) return 'image/x-icon'
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase()
  if (head.startsWith('<svg') || head.startsWith('<?xml') || head.includes('<svg')) return 'svg'
  return null
}

/** A guarded https URL, or null: the URL guard's rule, a query allowed (a CDN's `?v=`), no fragment. */
function guarded(value: string, base?: URL): URL | null {
  let url: URL
  try {
    url = new URL(value, base)
  } catch {
    return null
  }
  if (url.href.length > 2048 || url.hash) return null
  return publicHttpsUrlProblem(url.href) === null ? url : null
}

/** The icons in the order they are tried: a light or unthemed one first, then the nearest to 64px. */
function ranked(icons: readonly McpIcon[]): McpIcon[] {
  const size = (icon: McpIcon) => {
    const px = icon.sizes
      .map(s => (s === 'any' ? 64 : Number.parseInt(s, 10)))
      .filter(n => Number.isFinite(n))
    return px.length === 0 ? 1000 : Math.min(...px.map(n => Math.abs(n - 64)))
  }
  return [...icons].sort(
    (a, b) => Number(a.theme === 'dark') - Number(b.theme === 'dark') || size(a) - size(b)
  )
}

/** A `data:` icon as it is, if it is one of the types taken and its bytes say so. */
function fromDataUrl(src: string): string | null {
  const match = /^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/]+=*)$/i.exec(src.trim())
  if (!match?.[1] || !match[2]) return null
  const declared = DECLARED[match[1].toLowerCase()]
  if (!declared || (match[2].length * 3) / 4 > MCP_LOGO_MAX_BYTES + 3) return null
  let bytes: Uint8Array
  try {
    bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0))
  } catch {
    return null
  }
  return asLogo(bytes)
}

/** The bytes as a logo, if they are one of the types taken and within the cap. */
function asLogo(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0 || bytes.byteLength > MCP_LOGO_MAX_BYTES) return null
  const type = sniffLogo(bytes)
  if (type === null || type === 'svg') return null
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return `data:${type};base64,${btoa(binary)}`
}

/** Read at most `max` bytes; null when there are more. */
async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

/**
 * GET `url`, following a redirect only to a guarded URL on `host`: the 200 response, or null. The
 * body of anything else is dropped.
 */
async function getPinned(
  fetchImpl: FetchLike,
  url: URL,
  host: string,
  accept: string
): Promise<Response | null> {
  let current = url
  for (let hop = 0; hop <= MCP_LOGO_MAX_REDIRECTS; hop++) {
    if (current.hostname.toLowerCase() !== host) return null
    let response: Response
    try {
      response = await fetchImpl(current, {
        method: 'GET',
        headers: { accept },
        redirect: 'manual',
        credentials: 'omit',
        signal: AbortSignal.timeout(MCP_LOGO_TIMEOUT_MS),
      })
    } catch {
      return null
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {})
      const next = guarded(response.headers.get('location') ?? '', current)
      if (!next) return null
      current = next
      continue
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    return response
  }
  return null
}

/** Fetch one image from a guarded URL pinned to its host: the logo, or null. */
async function fetchImage(fetchImpl: FetchLike, url: URL): Promise<string | null> {
  const response = await getPinned(
    fetchImpl,
    url,
    url.hostname.toLowerCase(),
    'image/png,image/webp,image/jpeg,image/x-icon;q=0.9'
  )
  if (!response) return null
  const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase()
  const length = Number(response.headers.get('content-length') ?? '0')
  if (!type || !DECLARED[type] || length > MCP_LOGO_MAX_BYTES) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  const bytes = await readCapped(response, MCP_LOGO_MAX_BYTES)
  return bytes ? asLogo(bytes) : null
}

/** The `<link rel="…icon…" href>` targets of a page, in order. */
export function iconLinks(html: string): string[] {
  const out: string[] = []
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const text = tag[0]
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(text)?.[1]?.toLowerCase() ?? ''
    if (!rel.split(/\s+/).some(r => r === 'icon' || r === 'apple-touch-icon')) continue
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(text)
    const value = href?.[1] ?? href?.[2] ?? href?.[3]
    if (value) out.push(value.replace(/&amp;/g, '&'))
  }
  return out.slice(0, MAX_ICONS)
}

/**
 * The server's logo as a `data:` URL, or null when none is found or allowed (see the file's
 * header). Never throws.
 */
export async function fetchMcpLogo(
  fetchImpl: FetchLike,
  serverUrl: string,
  icons: readonly McpIcon[]
): Promise<string | null> {
  try {
    for (const icon of ranked(icons)) {
      if (icon.mimeType === 'image/svg+xml') continue
      if (icon.src.startsWith('data:')) {
        const logo = fromDataUrl(icon.src)
        if (logo) return logo
        continue
      }
      const url = guarded(icon.src)
      if (!url) continue
      const logo = await fetchImage(fetchImpl, url)
      if (logo) return logo
    }
    const origin = guarded(serverUrl)
    if (!origin) return null
    const host = origin.hostname.toLowerCase()
    const home = new URL('/', origin)
    const page = await getPinned(fetchImpl, home, host, 'text/html')
    if (page) {
      const type = (page.headers.get('content-type') ?? '').toLowerCase()
      let bytes: Uint8Array | null = null
      if (type.startsWith('text/html')) bytes = await readCapped(page, MCP_LOGO_PAGE_MAX_BYTES)
      else await page.body?.cancel().catch(() => {})
      for (const href of bytes ? iconLinks(new TextDecoder().decode(bytes)) : []) {
        const url = guarded(href, home)
        // The site's own icon only: a link to another host is not followed.
        if (!url || url.hostname.toLowerCase() !== host) continue
        const logo = await fetchImage(fetchImpl, url)
        if (logo) return logo
      }
    }
    return await fetchImage(fetchImpl, new URL('/favicon.ico', origin))
  } catch {
    return null
  }
}
