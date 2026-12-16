/**
 * Deploy skew: a tab left open across a deploy runs the build it loaded, while the server runs the
 * new one and serves only the new one's files. Its next lazy page asks for a chunk the deploy
 * removed, and without this module the root `ErrorBoundary` says "Something went wrong" until the
 * person reloads (`docs/CONCEPTS.md` §7, "Deploy skew").
 *
 * - **Which build this tab runs**: `<meta name="rf-build">` in `index.html`, written by the build
 *   (kit-tools' `buildIdentity()`); `dev` without one, which turns every check here off.
 * - **Which build the server runs**: `X-App-Build` on every `/api/*` answer (`api-client.ts` hands
 *   it to `noteServerBuild`), and `/api/health`'s `build` (`checkAppVersion`, after the realtime
 *   socket closes for a deploy and when the tab comes back into view). A difference marks the tab
 *   stale (`useAppStale`): `UpdateBanner` offers a reload, and the next in-app navigation becomes a
 *   full page load (`NavigationBridge`).
 * - **A chunk that will not load** (`isChunkLoadError`, and Vite's `vite:preloadError`) reloads the
 *   page once (`reloadForUpdate`); a second failure within `RELOAD_GUARD_MS` does not reload
 *   again, and the boundary says a new version is available with a Reload button.
 *
 * Nothing here reloads on a timer: a reload loses what the person has typed, so it happens only
 * where the page could not go on (a missing chunk) or where they were leaving it anyway.
 */
import { APP_BUILD_HEADER, DEV_BUILD_ID } from '@rocketflare/kit-contracts/app-build'
import { pathOf } from '@rocketflare/kit-contracts/routes/contract'
import { getHealthRoute } from '@rocketflare/kit-contracts/routes/health'
import { useSyncExternalStore } from 'react'

/** The `<meta name>` the build writes the tab's build id into (kit-tools' `BUILD_ID_META`). */
export const BUILD_META_NAME = 'rf-build'
/** A second reload for a missing chunk within this long of the first is refused: the loop guard. */
export const RELOAD_GUARD_MS = 10_000
/** The `/api/health` check runs at most once in this long. */
export const VERSION_CHECK_MIN_MS = 30_000
/** Where the time of the last reload for a missing chunk is kept, for this tab only. */
export const RELOAD_STORAGE_KEY = 'rf:update-reload'

/** The build this tab loaded: its `index.html`'s `rf-build` meta, `dev` without one. */
export function loadedBuildId(doc: Document | undefined = globalThis.document): string {
  const meta = doc?.querySelector?.(`meta[name="${BUILD_META_NAME}"]`)
  const content = meta?.getAttribute('content')?.trim()
  return content ? content : DEV_BUILD_ID
}

// ------------------------------------------------------------------ the store

let stale = false
const listeners = new Set<() => void>()

function setStale(next: boolean): void {
  if (stale === next) return
  stale = next
  for (const listener of listeners) listener()
}

/** A newer build is serving than the one this tab runs. */
export function isAppStale(): boolean {
  return stale
}

/** `isAppStale()`, re-rendering when it changes. */
export function useAppStale(): boolean {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    isAppStale,
    () => false
  )
}

/**
 * Compare the build the server says it runs with the tab's; a difference marks the tab stale.
 * Nothing happens when either side is a dev build or the server named none.
 */
export function noteServerBuild(
  serverBuild: string | null | undefined,
  loaded: string = loadedBuildId()
): void {
  const build = serverBuild?.trim()
  if (!build || build === DEV_BUILD_ID || loaded === DEV_BUILD_ID) return
  if (build !== loaded) setStale(true)
}

let lastCheck = Number.NEGATIVE_INFINITY

/**
 * Ask `/api/health` which build serves (at most once per `VERSION_CHECK_MIN_MS`): for a tab that
 * makes no API call of its own (idle, or reading). A failure is silent; the next check retries.
 */
export async function checkAppVersion(
  options: { force?: boolean; now?: number; fetcher?: typeof fetch } = {}
): Promise<void> {
  const now = options.now ?? Date.now()
  if (loadedBuildId() === DEV_BUILD_ID || stale) return
  if (!options.force && now - lastCheck < VERSION_CHECK_MIN_MS) return
  lastCheck = now
  try {
    const response = await (options.fetcher ?? fetch)(pathOf(getHealthRoute), {
      cache: 'no-store',
      credentials: 'omit',
    })
    const header = response.headers.get(APP_BUILD_HEADER)
    let build = header
    if (!build && response.ok) {
      const body = (await response.json()) as { build?: unknown }
      build = typeof body?.build === 'string' ? body.build : null
    }
    noteServerBuild(build)
  } catch {
    // Offline or mid-deploy: the next check tries again.
  }
}

// ------------------------------------------------------- a chunk that will not load

const CHUNK_ERROR_MESSAGES = [
  'failed to fetch dynamically imported module', // Chrome
  'importing a module script failed', // Safari
  'error loading dynamically imported module', // Firefox
  'unable to preload css', // Vite's CSS preload
]

/** Is this the failure of a lazy import, the mark a deploy left on an open tab? */
export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { name, message } = error as { name?: unknown; message?: unknown }
  if (name === 'ChunkLoadError') return true
  if (typeof message !== 'string') return false
  const text = message.toLowerCase()
  return CHUNK_ERROR_MESSAGES.some(m => text.includes(m))
}

/** Stand-ins for the browser, so a test runs the guard without reloading jsdom. */
export interface ReloadEnvironment {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
  reload?: () => void
  now?: number
}

let reloading = false

function sessionStore(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

/**
 * Reload the page into the new build, once: `false` (no reload) when this tab already reloaded
 * for a missing chunk in the last `RELOAD_GUARD_MS`, which would be a loop. Without session
 * storage it reloads at most once per page.
 */
export function reloadForUpdate(env: ReloadEnvironment = {}): boolean {
  if (reloading) return true
  const storage = env.storage === undefined ? sessionStore() : env.storage
  const now = env.now ?? Date.now()
  try {
    const last = Number(storage?.getItem(RELOAD_STORAGE_KEY) ?? Number.NaN)
    if (Number.isFinite(last) && now - last >= 0 && now - last < RELOAD_GUARD_MS) return false
    storage?.setItem(RELOAD_STORAGE_KEY, String(now))
  } catch {
    // Storage refused (private mode, quota): reload once for this page all the same.
  }
  reloading = true
  ;(env.reload ?? (() => globalThis.location.reload()))()
  return true
}

let installed = 0
let uninstall: (() => void) | null = null

/**
 * Listen for what says a new build is out: Vite's `vite:preloadError` (a lazy chunk or its CSS
 * gone; reloaded once, else left to the error boundary) and the tab coming back into view (a
 * version check). `KitUiProvider` calls it; the returned function removes the listeners once its
 * last caller has.
 */
export function installUpdateRecovery(): () => void {
  if (typeof window === 'undefined') return () => {}
  installed++
  if (installed === 1) {
    const onPreloadError = (event: Event) => {
      if (reloadForUpdate()) event.preventDefault()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkAppVersion()
    }
    window.addEventListener('vite:preloadError', onPreloadError)
    document.addEventListener('visibilitychange', onVisible)
    uninstall = () => {
      window.removeEventListener('vite:preloadError', onPreloadError)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }
  let done = false
  return () => {
    if (done) return
    done = true
    installed--
    if (installed === 0) {
      uninstall?.()
      uninstall = null
    }
  }
}

/** **Tests only.** Forget the stale mark, the last check and a reload in progress. */
export function resetAppVersionForTests(): void {
  stale = false
  reloading = false
  lastCheck = Number.NEGATIVE_INFINITY
  for (const listener of listeners) listener()
}
