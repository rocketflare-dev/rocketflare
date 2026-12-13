/**
 * A unit's OUTSIDE mounts: routes a domain or a plugin mounts at an exact path below `/api` that is
 * not its own prefix — a third-party webhook whose URL is fixed in the vendor's console, a path an
 * older client still calls. A unit's routes otherwise live at `/api/<id>` (`mounts`) and its
 * unauthenticated ones at `/api/hooks/<id>` (`publicMounts`); an outside mount is the declared
 * exception, never an accident: its own slot (`outsideMounts`), an exact path and a reason, which
 * `pnpm plugin check` and the units check print as a warning.
 *
 * It gets the protection a mount inside the prefix gets, because the host puts it in the same two
 * tables (`outsideMountTables`):
 *
 *   - `access: 'public'` joins the public mounts: mounted before the authed table with no session,
 *     behind the host's per-IP rate limit and body cap (`middleware/public-mounts.ts`), stamped with
 *     its unit so `publicCtx(c).requireOn` reads that unit's kill switch;
 *   - `access: 'authed'` joins the authed table: `authMiddleware`, the unit's stamp and door (its
 *     kill switch and who may open it), then its own `gate` (`requireFeature(...)`).
 *
 * The app refuses, when it is built (`assertOutsideMounts`), a path that is not exact and safe, one
 * with no reason, an authed one inside the unit's own prefix (that is a mount) or any under
 * `/api/hooks` (those have their slots),
 * and one overlapping a kit route, its own unit's deeper mounts, another unit's `/api/<id>` or
 * declared mounts, or another outside path. Every comparison ignores case.
 */
import type { MiddlewareHandler } from 'hono'
import type { MountedRouter } from './lazy-router'
import type { PluginPublicMountOptions } from './middleware/internal/public-types'

interface OutsideMountBase {
  /**
   * The exact path, below `/api` and outside `/api/hooks` (and outside `/api/<id>`, unless the
   * mount is `public`: a vendor-held public path under the unit's own prefix): segments of letters,
   * digits, `-`, `_`, `.` and `~`, none starting with `.`; no wildcard, parameter or trailing `/`.
   * The router answers this path and below it, as a mount's does.
   */
  readonly path: `/api/${string}`
  /** The router, or a loader (`() => import('./vendor-hook').then(m => m.router)`). */
  readonly router: MountedRouter
  /** Why the path cannot live under the unit's own prefix; printed by `pnpm plugin check`. */
  readonly reason: string
}

/** Behind the kit's auth, the unit's door and kill switch, and its optional `gate`. */
export interface AuthedOutsideMount extends OutsideMountBase {
  readonly access: 'authed'
  /** A feature gate (`requireFeature('<flag>')`), run after auth, like a mount's third element. */
  readonly gate?: MiddlewareHandler
}

/**
 * No session, no key: the host's public-mount guard (`rateLimit`, `bodyLimitBytes`, as on a public
 * mount) runs first, and the handler builds `publicCtx(c)` and proves the caller.
 */
export interface PublicOutsideMount extends OutsideMountBase, PluginPublicMountOptions {
  readonly access: 'public'
}

export type UnitOutsideMount = AuthedOutsideMount | PublicOutsideMount

/** What these checks read of a unit. */
export interface OutsideMountUnit {
  readonly id: string
  readonly mounts?: readonly (readonly [string, ...unknown[]])[]
  readonly publicMounts?: readonly (readonly [string, ...unknown[]])[]
  readonly outsideMounts?: readonly UnitOutsideMount[]
}

/** An authed mount as the host's table holds it: prefix, router, gate, the unit's id. */
export type HostAuthedMount = readonly [
  string,
  MountedRouter,
  MiddlewareHandler | undefined,
  string,
]
/** A public mount as the host mounts it: prefix, router, guards, the unit's id. */
export type HostPublicMount = readonly [
  string,
  MountedRouter,
  PluginPublicMountOptions | undefined,
  string,
]

/** `/api/<segment>[/<segment>…]`, each segment safe: never `.`/`..`, a wildcard or a parameter. */
const OUTSIDE_PATH = /^\/api(\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+$/

const lower = (p: string) => p.toLowerCase()
/** Whether `path` is `prefix` or beneath it, by whole segments, ignoring case. */
const under = (path: string, prefix: string) => {
  const a = lower(path)
  const b = lower(prefix).replace(/\/+$/, '')
  return a === b || a.startsWith(`${b}/`)
}
const overlaps = (a: string, b: string) => under(a, b) || under(b, a)

/**
 * Every problem with the units' outside mounts, one line each naming the unit and the path.
 * `kitPaths` are the kit's own route prefixes below `/api` (`/api` itself is ignored: every outside
 * path is beneath it).
 */
export function outsideMountProblems(
  units: readonly OutsideMountUnit[],
  kitPaths: readonly string[]
): string[] {
  const out: string[] = []
  const kit = kitPaths.filter(k => lower(k).replace(/\/+$/, '') !== '/api')
  const declared = units.flatMap(u =>
    (u.outsideMounts ?? []).map((m, index) => ({ unit: u.id, path: String(m.path ?? ''), index }))
  )
  for (const u of units) {
    const seen = new Set<string>()
    for (const [index, m] of (u.outsideMounts ?? []).entries()) {
      const path = String(m.path ?? '')
      const at = `${u.id}: outside mount '${path}'`
      if (!OUTSIDE_PATH.test(path)) {
        out.push(
          `${at} is not an exact path below /api/ (segments of letters, digits, '-', '_', '.', '~'; no wildcard, parameter, '.' segment or trailing '/')`
        )
        continue
      }
      if (typeof m.reason !== 'string' || m.reason.trim() === '') out.push(`${at} gives no reason`)
      if (m.access !== 'public' && m.access !== 'authed') {
        out.push(`${at}: access must be 'public' or 'authed'`)
      }
      if (seen.has(lower(path))) {
        out.push(`${at} is declared twice`)
        continue
      }
      seen.add(lower(path))
      if (under(path, '/api/hooks')) {
        out.push(
          `${at} is under /api/hooks, the units' public prefixes: a public route of its own goes in publicMounts at /api/hooks/${u.id}`
        )
        continue
      }
      // Inside its own prefix only a PUBLIC route needs this slot: an authed one is a mount. A public
      // path under `/api/<id>` is one a vendor already holds (a signed link issued before the unit
      // had `/api/hooks/<id>`); the host mounts it before the authed table, so the prefix's auth
      // never runs for it (F86). Never the prefix itself: that would make the whole unit public.
      if (m.access === 'public' && lower(path) === lower(`/api/${u.id}`)) {
        out.push(
          `${at} is its unit's whole prefix /api/${u.id}: a public route of its own goes in publicMounts at /api/hooks/${u.id}`
        )
        continue
      }
      if (under(path, `/api/${u.id}`) && m.access !== 'public') {
        out.push(`${at} is inside its own /api/${u.id}: mount it in mounts`)
        continue
      }
      // Nor over the unit's own deeper mounts: mounted first, it would take their auth away.
      const ownPrefix = lower(`/api/${u.id}`)
      const own = [...(u.mounts ?? []), ...(u.publicMounts ?? [])]
        .map(t => t[0])
        .find(c => typeof c === 'string' && lower(c) !== ownPrefix && overlaps(path, c))
      if (own) {
        out.push(`${at} overlaps its own unit's mount ${own}`)
        continue
      }
      const kitHit = kit.find(k => overlaps(path, k))
      if (kitHit) {
        out.push(`${at} overlaps the kit's ${kitHit}`)
        continue
      }
      for (const other of units) {
        if (other.id === u.id) continue
        const claims = [
          `/api/${other.id}`,
          ...(other.mounts ?? []).map(t => t[0]),
          ...(other.publicMounts ?? []).map(t => t[0]),
        ]
        const hit = claims.find(c => typeof c === 'string' && overlaps(path, c))
        if (hit) out.push(`${at} overlaps unit '${other.id}''s ${hit}`)
      }
      for (const d of declared) {
        if (d.unit === u.id && (d.index === index || lower(d.path) === lower(path))) continue
        if (!OUTSIDE_PATH.test(d.path) || !overlaps(path, d.path)) continue
        out.push(`${at} overlaps unit '${d.unit}''s outside mount ${d.path}`)
      }
    }
  }
  return out
}

/**
 * The kit's route prefixes below `/api`, read from a built Hono app's registered routes: each
 * route's path up to its first parameter or wildcard, `/api` itself left out (the global
 * middleware there covers every path). Nothing is listed by hand, so a kit route added anywhere in
 * `createApp` is covered.
 */
export function kitApiPrefixes(app: { readonly routes: readonly { readonly path: string }[] }) {
  const out = new Set<string>()
  for (const { path } of app.routes) {
    const segments: string[] = []
    for (const segment of path.split('/').slice(1)) {
      if (segment === '' || segment.startsWith(':') || segment.includes('*')) break
      segments.push(segment)
    }
    const prefix = `/${segments.join('/')}`
    if (prefix !== '/api' && under(prefix, '/api')) out.add(prefix)
  }
  return [...out]
}

/** True while `assertOutsideMounts` builds the kit's own app, so that build checks nothing. */
let derivingKitPaths = false

/**
 * Throw, naming every problem, when any unit's outside mounts break a rule above. `kitPaths` may be
 * a function, read only when some unit declares an outside mount: the app's `createApp` hands one
 * that builds the app over the kit's units alone and reads its routes (`kitApiPrefixes`), because
 * a unit's public outside mount is mounted before the kit's authed table, so no single point of
 * the real build has every kit route and no unit route registered.
 */
export function assertOutsideMounts(
  units: readonly OutsideMountUnit[],
  kitPaths: readonly string[] | (() => readonly string[])
): void {
  if (derivingKitPaths || !units.some(u => u.outsideMounts?.length)) return
  let paths: readonly string[]
  if (typeof kitPaths === 'function') {
    derivingKitPaths = true
    try {
      paths = kitPaths()
    } finally {
      derivingKitPaths = false
    }
  } else {
    paths = kitPaths
  }
  const problems = outsideMountProblems(units, paths)
  if (problems.length === 0) return
  throw new Error(
    `outside mounts refused:\n  ${problems.join('\n  ')}\n` +
      "A unit's routes live at /api/<id> (public: /api/hooks/<id>); an outside mount is an exact path clear of the kit's and every other unit's."
  )
}

/** The units' outside mounts split into the host's two tables, each entry carrying its unit. */
export function outsideMountTables(units: readonly OutsideMountUnit[]): {
  readonly public: HostPublicMount[]
  readonly authed: HostAuthedMount[]
} {
  const pub: HostPublicMount[] = []
  const authed: HostAuthedMount[] = []
  for (const u of units) {
    for (const m of u.outsideMounts ?? []) {
      if (m.access === 'public') {
        const options: PluginPublicMountOptions = {
          ...(m.rateLimit !== undefined && { rateLimit: m.rateLimit }),
          ...(m.bodyLimitBytes !== undefined && { bodyLimitBytes: m.bodyLimitBytes }),
        }
        pub.push([m.path, m.router, Object.keys(options).length ? options : undefined, u.id])
      } else {
        authed.push([m.path, m.router, m.gate, u.id])
      }
    }
  }
  return { public: pub, authed }
}
