/**
 * Putting a plugin together: its ENGINE (the code every app shares, sealed once the plugin is a
 * package) with its ROUTES and PAGES (scaffold: copied into the app once, then the app's to edit).
 *
 * The engine never imports its routes or pages. A sealed package cannot import app files, and the
 * scaffold is app files. So composition runs the other way: the scaffold holds one small assembly
 * file per half, `apps/web/src/plugins/<id>/server.ts` and `…/ui.ts`, each importing the engine's
 * unit and attaching the scaffold's mounts or pages here, and the plugin's barrel line imports that
 * file. What comes back is the same `ServerPlugin` / `UiPlugin` the barrels and every registry
 * already read, so nothing downstream changes.
 *
 *   export const ordersServer = withRoutes(ordersEngine, {
 *     mounts: [['/api/orders', ordersRouter, requireFeature(ORDERS_FLAG)]],
 *     publicMounts: [['/api/hooks/orders', ordersHooksRouter]],
 *   })
 *   export const ordersUi = withPages(ordersUiEngine, { routes: ordersRoutes, nav: ordersNav })
 *
 * **What is scaffold and what is engine.** Route handlers, pages, the page routes, the nav, Home
 * links and settings tabs that open them are scaffold: an app decides what its product shows and
 * where. Everything they call is engine, and so is a router whose paths and behaviour an external
 * specification defines (a protocol endpoint, the analytics plugin's Cube API): the engine keeps it
 * in its own `mounts`, beside the scaffold's. A header item or a Home card whose component is an
 * engine block may sit on either side; the helpers concatenate, engine first.
 *
 * **What the types hold.** An assembly attaches at least one mount (or, for pages, at least one
 * page slot); every authed mount is `/api/<id>` or below it and every public mount
 * `/api/hooks/<id>` or below it, `<id>` being the plugin's own (from its `shared.id`, written
 * `as const`); a misspelt slot is an excess property. The same rules are checked again when the
 * unit is read, for JavaScript callers and for an id typed only as `string`, along with a prefix
 * or page path the engine and the scaffold both claim. A path another party fixes (a vendor's
 * webhook URL) is not forced into either: it is an `outsideMounts` entry, an exact path below
 * `/api` with a `reason`, which the app checks when it is built.
 *
 * **Lazy on purpose.** A slot the engine or the scaffold declares with a getter stays a getter
 * here, read once on first use: a router built on first use (because kit-sdk can still be
 * loading when the barrel imports the scaffold) keeps working. A slot given as a plain value is
 * checked at once.
 */

import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import type { MountedRouter } from '@rocketflare/kit-core/http/lazy-router'
import type { QuickLink } from '@rocketflare/kit-ui/components/plugins/plugin-slots'
import type { MiddlewareHandler } from 'hono'
import type {
  AnyServerPlugin,
  AnyUiPlugin,
  PluginHeaderItem,
  PluginHomeCard,
  PluginNavGroup,
  PluginPublicMountOptions,
  PluginRoute,
  ServerPlugin,
  UiPlugin,
  UnitOutsideMount,
} from './plugin-types'

/** `/api/<id>` and every path below it. */
type ApiPrefix<Id extends string> = `/api/${Id}` | `/api/${Id}/${string}`
/** `/api/hooks/<id>` and every path below it: the only place a route with no session may live. */
type HookPrefix<Id extends string> = `/api/hooks/${Id}` | `/api/hooks/${Id}/${string}`

type NonEmpty<T> = readonly [T, ...T[]]

/**
 * What a plugin's server assembly attaches to its engine: the scaffold's route mounts, and any
 * scaffold data the plugin contributes to a cross-unit registry (the analytics plugin's example
 * dashboards). `S` is the plugin's shared half; its `id` namespaces every prefix.
 */
export interface PluginRoutes<S extends SharedPlugin = SharedPlugin> {
  /**
   * Behind the kit's auth, at `/api/<id>` or below: `[prefix, router, gate?]`. The router may be a
   * loader, `() => import('./api/routes').then(m => m.router)`, loaded on the first request under
   * the prefix (`@rocketflare/kit-core/http/lazy-router`): prefer one for routes that pull heavy
   * code, so it costs nothing at Worker startup.
   */
  readonly mounts?: readonly (readonly [ApiPrefix<S['id']>, MountedRouter, MiddlewareHandler?])[]
  /**
   * No session, no key, at `/api/hooks/<id>` or below: a webhook, a consent callback. The router
   * may be a loader too, loaded after the host's rate limit and body cap let a request through.
   */
  readonly publicMounts?: readonly (readonly [
    HookPrefix<S['id']>,
    MountedRouter,
    PluginPublicMountOptions?,
  ])[]
  /**
   * At an exact path below `/api` outside the two above, each with a `reason` (a vendor's fixed
   * webhook URL): `ServerPlugin.outsideMounts`, after the engine's own. Checked when the app is
   * built, and listed by `pnpm plugin check` as a warning.
   */
  readonly outsideMounts?: readonly UnitOutsideMount[]
  /** Added to the engine's `extensions`, key by key, after the engine's own entries. */
  readonly extensions?: Readonly<Record<string, readonly unknown[]>>
}

/** `PluginRoutes`, holding at least one mount. */
type RoutesArg<S extends SharedPlugin> = PluginRoutes<S> &
  (
    | { readonly mounts: NonEmpty<NonNullable<PluginRoutes<S>['mounts']>[number]> }
    | { readonly publicMounts: NonEmpty<NonNullable<PluginRoutes<S>['publicMounts']>[number]> }
    | { readonly outsideMounts: NonEmpty<UnitOutsideMount> }
  )

/**
 * What a plugin's UI assembly attaches to its engine's UI half: the pages and every place that
 * opens one. Each slot is `UiPlugin`'s, with the same rules (a page is `lazy(() => import(…))`,
 * a link carries its route's guard).
 */
export interface PluginPages {
  readonly routes?: readonly PluginRoute[]
  readonly nav?: readonly PluginNavGroup[]
  readonly settingsTabs?: AnyUiPlugin['settingsTabs']
  readonly homeLinks?: readonly QuickLink[]
  readonly homeCards?: readonly PluginHomeCard[]
  readonly header?: readonly PluginHeaderItem[]
}

type PageSlot = keyof PluginPages
type RouteSlot = keyof PluginRoutes

/** `PluginPages`, holding at least one slot. */
type PagesArg = PluginPages & { [K in PageSlot]: Required<Pick<PluginPages, K>> }[PageSlot]

/** An engine's UI half: a `UiPlugin` whose `routes` the scaffold supplies. */
type UiEngine = Omit<AnyUiPlugin, 'routes'> & { readonly routes?: readonly PluginRoute[] }

/** The engine's own type, with the slots the assembly fills typed as the unit types them. */
type Assembled<E, U, K extends keyof U> = Omit<E, K> & Pick<U, K>

/**
 * The server half of a plugin as installed: `engine` with the scaffold's mounts after its own.
 * Call it in the scaffold's `server.ts`; the plugin's server barrel line imports the result.
 */
export function withRoutes<E extends AnyServerPlugin>(
  engine: E,
  routes: RoutesArg<E['shared']>
): Assembled<E, ServerPlugin<E['shared']>, RouteSlot> {
  const id = engine.shared.id
  return assemble(engine, routes, {
    mounts: (own, added) =>
      mountsJoined(id, 'mounts', own, added, prefix => underPrefix(prefix, `/api/${id}`)),
    publicMounts: (own, added) =>
      mountsJoined(id, 'publicMounts', own, added, prefix =>
        underPrefix(prefix, `/api/hooks/${id}`)
      ),
    outsideMounts: (own, added) => outsideJoined(id, own, added),
    extensions: (own, added) => extensionsJoined(own, added),
  }) as Assembled<E, ServerPlugin<E['shared']>, RouteSlot>
}

/**
 * The UI half of a plugin as installed: `engine` with the scaffold's pages, nav, settings tabs and
 * Home slots after its own. Call it in the scaffold's `ui.ts`, which ships in the main bundle:
 * import it from `@rocketflare/kit-sdk/ui-wiring`, and reach every page through `lazy()`.
 */
export function withPages<E extends UiEngine>(
  engine: E,
  pages: PagesArg
): Assembled<E, UiPlugin<E['shared']>, PageSlot> {
  const id = engine.shared.id
  const unit = assemble(engine, pages, {
    routes: (own, added) => {
      const joined = [...((own ?? []) as PluginRoute[]), ...((added ?? []) as PluginRoute[])]
      const seen = new Set<string>()
      for (const route of joined) {
        const key = `${route.tier ?? 'shell'} ${route.path}`
        if (seen.has(key))
          throw new Error(`withPages(${id}): the page ${route.path} is declared twice`)
        seen.add(key)
      }
      return joined
    },
    nav: listJoined,
    homeLinks: listJoined,
    homeCards: listJoined,
    header: listJoined,
    settingsTabs: (own, added) => {
      const fns = [own, added].filter((f): f is SettingsTabs => typeof f === 'function')
      if (fns.length < 2) return fns[0]
      const joined: SettingsTabs = ctx => fns.flatMap(f => f(ctx))
      return joined
    },
  })
  // `UiPlugin.routes` is required, and the shell flat-maps it over every unit: an assembly that
  // attaches only settings tabs or Home slots to an engine with no pages still hands back a list.
  if (!Object.hasOwn(unit, 'routes')) {
    Object.defineProperty(unit, 'routes', { value: [], enumerable: true, writable: false })
  }
  return unit as Assembled<E, UiPlugin<E['shared']>, PageSlot>
}

// ---- the joining --------------------------------------------------------------------------------

type Join = (own: unknown, added: unknown) => unknown
type SettingsTabs = NonNullable<AnyUiPlugin['settingsTabs']>

/**
 * A new object with every own property of `engine` (getters kept as getters) and, for each slot
 * either side declares, the join of the two. A slot read through a getter on either side is joined
 * on first read and remembered; plain values are joined now, so a bad one fails at the call.
 */
function assemble(engine: object, part: object, joins: Record<string, Join>): object {
  const out = Object.defineProperties({}, Object.getOwnPropertyDescriptors(engine))
  for (const [key, join] of Object.entries(joins)) {
    const mine = Object.getOwnPropertyDescriptor(engine, key)
    const theirs = Object.getOwnPropertyDescriptor(part, key)
    if (!mine && !theirs) continue
    const read = () =>
      join((engine as Record<string, unknown>)[key], (part as Record<string, unknown>)[key])
    if (isPlain(mine) && isPlain(theirs)) {
      Object.defineProperty(out, key, { value: read(), enumerable: true, writable: false })
      continue
    }
    let joined: { value: unknown } | null = null
    Object.defineProperty(out, key, {
      enumerable: true,
      get() {
        joined ??= { value: read() }
        return joined.value
      },
    })
  }
  return out
}

const isPlain = (d: PropertyDescriptor | undefined) => d === undefined || 'value' in d

const listJoined: Join = (own, added) =>
  own === undefined ? added : added === undefined ? own : [...(own as []), ...(added as [])]

/** Whether `prefix` is `root` or a path below it (never `root-other`). */
function underPrefix(prefix: unknown, root: string): boolean {
  return typeof prefix === 'string' && (prefix === root || prefix.startsWith(`${root}/`))
}

type MountTuple = readonly [string, ...unknown[]]

function mountsJoined(
  id: string,
  slot: 'mounts' | 'publicMounts',
  own: unknown,
  added: unknown,
  inNamespace: (prefix: unknown) => boolean
): readonly MountTuple[] | undefined {
  const mine = (own ?? []) as readonly MountTuple[]
  const theirs = (added ?? []) as readonly MountTuple[]
  const root = slot === 'mounts' ? `/api/${id}` : `/api/hooks/${id}`
  for (const [prefix] of theirs) {
    if (!inNamespace(prefix)) {
      throw new Error(
        `withRoutes(${id}): ${slot} '${String(prefix)}' is outside ${root}; a plugin's ${slot === 'mounts' ? 'routes' : 'public routes'} live at ${root} or below it (a path fixed elsewhere, a vendor's webhook URL: declare it in outsideMounts with a reason)`
      )
    }
  }
  const prefixes = new Set(mine.map(([prefix]) => prefix))
  for (const [prefix] of theirs) {
    if (prefixes.has(prefix)) {
      throw new Error(
        `withRoutes(${id}): '${prefix}' is mounted by the engine and by the scaffold; one router per prefix`
      )
    }
    prefixes.add(prefix)
  }
  if (own === undefined && added === undefined) return undefined
  return [...mine, ...theirs]
}

/** The engine's outside mounts, then the scaffold's; a path both declare is refused. */
function outsideJoined(id: string, own: unknown, added: unknown): unknown {
  if (own === undefined) return added
  if (added === undefined) return own
  const mine = own as readonly UnitOutsideMount[]
  const theirs = added as readonly UnitOutsideMount[]
  const paths = new Set(mine.map(m => m.path.toLowerCase()))
  for (const m of theirs) {
    if (paths.has(m.path.toLowerCase())) {
      throw new Error(
        `withRoutes(${id}): '${m.path}' is mounted by the engine and by the scaffold; one router per path`
      )
    }
  }
  return [...mine, ...theirs]
}

function extensionsJoined(own: unknown, added: unknown): unknown {
  if (own === undefined) return added
  if (added === undefined) return own
  const mine = own as Record<string, readonly unknown[]>
  const theirs = added as Record<string, readonly unknown[]>
  const out: Record<string, readonly unknown[]> = { ...mine }
  for (const [key, entries] of Object.entries(theirs)) out[key] = [...(out[key] ?? []), ...entries]
  return out
}
