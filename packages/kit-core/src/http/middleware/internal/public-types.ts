/**
 * The public surfaces a unit declares — unauthenticated mounts under `/api/hooks/<id>` and whole
 * public sites on their own hostnames — as the kit-core middleware that serves them reads them
 * (`public-mounts.ts`, `public-sites.ts`, `security-headers.ts`). Declared here, below the plugin
 * SDK, so serving them names no plugin type; `@/plugins/types` re-exports every one under the same
 * name, which is where a plugin imports them from.
 */
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { AppConfig } from '../../../config/registry'
import type { Database } from '../../../db/client'
import type { MountedRouter } from '../../lazy-router'

/**
 * How the host guards one public mount before its router runs. Both are applied by the HOST
 * (`api/index.ts`), never by the plugin's handlers, so every unauthenticated prefix is throttled
 * and size-capped by default.
 */
export interface PluginPublicMountOptions {
  /**
   * Per-IP KV sliding window, its bucket named after the prefix (no two mounts share one).
   * Omitted → `PUBLIC_MOUNT_RATE_LIMIT` (120 / 60 s / IP). `false` turns it off — for a webhook
   * sender with fixed IPs that batches, where the handler's proof of the caller is the gate.
   * One of `RATE_LIMITS_PER_MINUTE` over 60 seconds adds almost no wait; any other is counted in KV.
   * A no-op without the `RATE_LIMIT_KV` binding, like every kit rate limit.
   */
  rateLimit?: { max: number; windowSeconds: number } | false
  /**
   * Replaces the global 1 MB body cap for everything beneath this prefix, whatever the content
   * type (JSON, `application/x-www-form-urlencoded`, `application/scim+json`…). At most the
   * app's `PUBLIC_BODY_MAX_BYTES` (10 MiB by default) — the config test refuses more, the host
   * clamps.
   */
  bodyLimitBytes?: number
}

/**
 * One UNAUTHENTICATED mount: prefix, router and optional guards — no gate, because a feature gate
 * reads `auth.features` and there is no auth here. The prefix must be `/api/hooks/<plugin id>` or
 * beneath it; handlers build `publicCtx(c)` and prove who is calling before they touch a row.
 * The router may be a loader (`() => import('./hooks').then(m => m.router)`), loaded on the first
 * request the rate limit and body cap let through (`http/lazy-router.ts`).
 */
export type PluginPublicMount = readonly [string, MountedRouter, PluginPublicMountOptions?]

export interface PublicSiteFormPath {
  /** Exact path, e.g. `/forms/contact`. POST only. */
  path: string
  /** Own body cap. At most the app's `PUBLIC_BODY_MAX_BYTES` (10 MiB by default); default 64 KiB. */
  bodyLimitBytes?: number
  /** Per-IP window; own bucket. Default `PUBLIC_MOUNT_RATE_LIMIT`; best one of `RATE_LIMITS_PER_MINUTE`. */
  rateLimit?: { max: number; windowSeconds: number }
}

/** Developer-declared additions to the strict public CSP. Inline script stays banned. */
export interface PublicSiteCsp {
  scriptSrc?: readonly string[]
  frameSrc?: readonly string[]
  imgSrc?: readonly string[]
  connectSrc?: readonly string[]
  /** An origin, or a path of this site (`/submit`), which is pinned to the request's origin. */
  formAction?: readonly string[]
}

/** What a public site's mail to an external person says, for the site to lay out and word. */
export interface VisitorMailContent {
  kind: 'sign_in' | 'register' | 'invite'
  /** The link the person must reach. Put it in `html` and in `text`; never log it. */
  url: string
  /** "15 minutes", "7 days". */
  expiresIn: string
  /** Who sent an invitation. */
  inviter?: string
  /**
   * What an invitation says it is for, when the plugin that sent it said. One line, with nothing in it
   * that a mail program makes a link of; but an outside person may have had a hand in it, so print it
   * as a quotation, never as the organisation's own words, and escape it in `html`.
   */
  description?: string
  /** The organisation whose site it is. An outside person may not know its name: see `siteName`. */
  org: string
  /** What the site calls itself (`VisitorPage.siteName`), else the organisation's name. */
  siteName: string
}

/** One rendered mail. The kit addresses and sends it. */
export interface VisitorMail {
  /** One line; a line break becomes a space. */
  subject: string
  html: string
  text: string
  /** The sender's display name; default the site's (`VisitorMailContent.siteName`). The address stays `EMAIL_FROM`'s. */
  fromName?: string
}

/** Where a mail renderer or a check is running: the site's host and the deployment's config. */
export interface VisitorSiteContext {
  host: string
  /** The site the hosts var names for the host (`PublicSiteBinding.siteKey`). */
  siteKey?: string
  config: AppConfig
}

/** Which of the kit's pages under `/__auth/` a site is asked to give its look to. */
export interface VisitorPageContent {
  /**
   * `sign_in` and `invite`: the page a link opens, with its button. `sent`: "Check your email".
   * `refused`: a link that does not work, or an address that is none.
   */
  kind: 'sign_in' | 'invite' | 'sent' | 'refused'
  /** The organisation whose site it is. */
  org: string
}

/** Each `#rrggbb`. The text must be readable on both the background and the surface (4.5 to 1). */
export interface VisitorPageColors {
  background: string
  /** Behind the text, in the `card` layout. */
  surface: string
  text: string
  /** The button. The kit picks its label black or white. */
  accent: string
}

/** One font file of a site's typeface. */
export interface VisitorPageFont {
  /** `/site-assets/fonts/brand.woff2`. */
  src: string
  /** A weight, or a variable font's range (`[100, 900]`); default 400. The kit's pages use 400 and 600. */
  weight?: number | readonly [number, number]
}

/**
 * How a site's sign-in pages look: values, never markup. The kit writes the page, its words, its
 * warnings and its form. One value it cannot use (logged) and the page is the kit's own.
 */
export interface VisitorPage {
  /**
   * What the site calls itself, at most 80 characters; default the organisation's name. The mail that
   * carries a link says it too, so it is the site's own setting, never something a visitor wrote.
   */
  siteName?: string
  /** A `data:image/…;base64,` URL (PNG, JPEG, WebP, GIF or SVG), at most 64 KiB; shown 40px high. */
  logo?: string
  /** Without `dark` the page is light for everybody. Without either, the kit's, light and dark. */
  colors?: { light: VisitorPageColors; dark?: VisitorPageColors }
  /** `card`, the default: on a surface with an edge. `plain`: straight on the background. */
  layout?: 'card' | 'plain'
  align?: 'start' | 'center'
  corners?: 'square' | 'soft' | 'round'
  font?: 'sans' | 'serif' | 'mono'
  /**
   * The site's own typeface, at most four files, shown in place of `font` once loaded. Each is a
   * `.woff2` the app's build serves on every host: a path under `/site-assets/` or `/assets/`, never
   * another host.
   */
  fontFiles?: readonly VisitorPageFont[]
}

/** Where a page's look is asked for: with the organisation, and its rows to read a theme from. */
export interface VisitorPageContext extends VisitorSiteContext {
  tenantId: string
  /** Limited to the organisation where row-level security is on; name the tenant anyway. */
  db: Database
}

/** What {@link PublicSitesDeclaration.visitors} may say beside `true`. */
export interface PublicSiteVisitors {
  /**
   * Is a person, not a program, asking for a link? Run on `POST /__auth/request` before the address
   * is read: check the form's Turnstile token here. `form` holds the request's text fields.
   * `false` or a throw refuses the request. Without it only the per-IP limits stand in the way.
   */
  verify?: (
    request: { form: Readonly<Record<string, string>>; ip: string },
    site: VisitorSiteContext
  ) => boolean | Promise<boolean>
  /**
   * The layout and words of the mail that carries a link. Escape every value put in `html`. Without
   * it, or when it throws (logged), the kit's own plain mail is sent. An invitation is rendered
   * inside a transaction: no network call.
   */
  mail?: (
    content: VisitorMailContent,
    site: VisitorSiteContext
  ) => VisitorMail | Promise<VisitorMail>
  /**
   * The look of the kit's pages under `/__auth/`: a name, a logo, colours and layout. The words, the
   * warnings, the form and the headers stay the kit's. Without it, or when it throws or answers
   * something the page may not hold (logged), the page is the kit's own. Asked for on each page view
   * and each mail, so keep it to one indexed query; not asked for a request refused before the organisation is read.
   */
  page?: (
    content: VisitorPageContent,
    site: VisitorPageContext
  ) => VisitorPage | Promise<VisitorPage>
}

/**
 * A public website answered from the Worker on its own hostnames
 * (`http/middleware/public-sites.ts`). The host owns the request's order: cache lookup, rate limit
 * (misses only), router, cache put. It does NOT resolve a tenant, render anything or know what a
 * page is: all of that is the router's.
 */
export interface PublicSitesDeclaration {
  /**
   * The config key that lists the hosts and binds each to a tenant (`SITES_HOSTS`), read by the
   * kit itself (`publicSiteHosts`, `@rocketflare/kit-sdk/public`, documents the entries). Any
   * problem in it makes the unit dormant, as `hosts` returning `null` does. `hosts` still decides
   * which hosts are claimed: build it from the same function. Omitted, a host is bound to the one
   * tenant under `TENANCY_MODE=single` and to none the kit knows under `multi`.
   */
  hostsVar?: string
  /**
   * Hosts this plugin answers (lowercase, no port). `null` means DORMANT: the plugin's config is
   * bad, so every host other than APP_URL's and loopback gets a plain, uncached 503.
   */
  hosts: (config: AppConfig) => readonly string[] | null
  /**
   * Answers everything on a matching host, so `/api/*`, `/auth/*` and `/ws` never reach core
   * there. On a cacheable request it receives the URL WITHOUT its query string: what is stored is
   * shared by every visitor to that path, so it must not depend on anything one of them sent.
   * May be a loader (`() => import('./public/router').then(m => m.router)`): loaded on the first
   * request the cache does not answer, so a site served from the cache never loads it.
   */
  router: MountedRouter
  /**
   * CSP additions for a host. Synchronous: it runs on cache hits too. A single page that needs
   * more sets `PUBLIC_SITE_PAGE_CSP_HEADER` on its own response instead; `pathname` is for a path
   * that must get less than the rest of the host, which a per-page addition cannot do.
   */
  csp?: (host: string, config: AppConfig, pathname: string) => PublicSiteCsp
  forms?: readonly PublicSiteFormPath[]
  /**
   * Let external people (a role the app registered with `external: true`) sign in on these hosts.
   * Off unless declared, and without effect in an app with no external role or on a host bound to no
   * organisation. Staff are never visitors: on a site host their session does not exist.
   *
   * - The kit answers everything under `/__auth/`; the router never sees it. A page's own form posts
   *   `email` and `redirectTo` to `/__auth/request`, or nothing to `/__auth/logout`.
   * - The router reads the person from `publicCtx(c).visitor`, on a page or a declared form's POST.
   *   Every page is asked for anonymously first, and stored as before.
   * - **An answer that depends on the visitor MUST say so when it is given to nobody**: set
   *   `PUBLIC_SITE_BY_VISITOR_HEADER` on it, or `Cache-Control: no-store`, which every
   *   404 gets here, so that a gated page is not told from a missing one. Only then is the router asked again as the
   *   visitor, and that second answer is never stored.
   */
  visitors?: true | PublicSiteVisitors
  /**
   * Which paths show the site to its own staff and to nobody else, such as an unpublished page. The
   * router answers them, once, and alone decides who may look: it gets the query string and every cookie
   * but the visitor's. Nobody is a visitor there, no copy is looked up or kept, here or in the browser,
   * and the kit's sign-in and sign-out forms do not post from them. Called on every GET.
   */
  previews?: (pathname: string) => boolean
  /** Omitted = no caching. `generation` must not touch Postgres; null = do not cache this request. */
  cache?: {
    generation: (env: RegisteredBindings, config: AppConfig) => Promise<string | null>
    /** A function receives the request's pathname, for a path that may live longer than a page. */
    ttlSeconds: number | ((pathname: string) => number)
    /**
     * Stored separately for each value: a format negotiated from `Accept`, for example. Return
     * `null` for no variant. Keep the set of values small and fixed, because each is its own entry.
     */
    variant?: (request: Request) => string | null
    /**
     * The request headers `variant` reads. A response whose `Vary` names anything else is not
     * stored, nor is any `Vary` on a request with no variant; `Accept-Encoding` is always allowed.
     */
    variantHeaders?: readonly string[]
    /**
     * How long one isolate may reuse the last `generation` it read, in seconds; omitted or 0 = read
     * it on every request. Past that age the memo is still served once more while a fresh read
     * runs in the background (up to `GENERATION_STALE_FACTOR` times the age; older is awaited), so
     * a publish shows within roughly this window. On a site with `visitors` an older memo is always
     * awaited, so a page just restricted is not answered from the copy made while it was public.
     * A function receives the config, for a window that only production uses.
     */
    generationMaxAgeSeconds?: number | ((config: AppConfig) => number)
  }
}

/** What the public-sites middleware reads of a unit: its id and its declaration, if any. */
export interface PublicSiteUnit {
  readonly id: string
  readonly publicSites?: PublicSitesDeclaration
}
