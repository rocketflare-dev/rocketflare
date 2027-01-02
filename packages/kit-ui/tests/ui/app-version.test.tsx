/**
 * Deploy skew (`src/api/app-version.ts`): a tab open across a deploy sees the new build and
 * reloads into it, never "Something went wrong" for a chunk the deploy removed.
 */
import {
  jsonResponse,
  markAppStale,
  resetAppVersion,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../src/api/api-client'
import {
  BUILD_META_NAME,
  checkAppVersion,
  isAppStale,
  isChunkLoadError,
  loadedBuildId,
  noteServerBuild,
  RELOAD_GUARD_MS,
  RELOAD_STORAGE_KEY,
  reloadForUpdate,
  resetAppVersionForTests,
} from '../../src/api/app-version'
import { ErrorBoundary } from '../../src/components/shell/ErrorBoundary'
import { UpdateBanner } from '../../src/components/shell/UpdateBanner'
import { KitUiProvider } from '../../src/kit-ui'
import { NavigationBridge, overrideHardNavigateForTests } from '../../src/navigation/navigation'

const LOADED = '20261216T100000Z-aaaa1111'
const NEWER = '20261216T110000Z-bbbb2222'

function setLoadedBuild(id: string | null) {
  for (const meta of document.head.querySelectorAll(`meta[name="${BUILD_META_NAME}"]`)) {
    meta.remove()
  }
  if (id === null) return
  const meta = document.createElement('meta')
  meta.setAttribute('name', BUILD_META_NAME)
  meta.setAttribute('content', id)
  document.head.appendChild(meta)
}

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    items,
  }
}

beforeEach(() => {
  resetAppVersionForTests()
  setLoadedBuild(LOADED)
})
afterEach(() => {
  cleanup()
  setLoadedBuild(null)
  resetAppVersionForTests()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://app.test/assets/Page-abc.js',
    'Importing a module script failed.',
    'error loading dynamically imported module: https://app.test/assets/Page-abc.js',
    'Unable to preload CSS for /assets/Page-abc.css',
  ])('knows a lazy chunk that will not load: %s', message => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true)
  })

  it('knows a ChunkLoadError by name', () => {
    const error = new Error('Loading chunk 7 failed')
    error.name = 'ChunkLoadError'
    expect(isChunkLoadError(error)).toBe(true)
  })

  it('leaves every other error alone', () => {
    expect(isChunkLoadError(new Error('kaboom'))).toBe(false)
    expect(isChunkLoadError(new TypeError('Failed to fetch'))).toBe(false)
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
  })
})

describe('reloadForUpdate', () => {
  it('reloads once and records when', () => {
    const storage = memoryStorage()
    const reload = vi.fn()
    expect(reloadForUpdate({ storage, reload, now: 50_000 })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(storage.items.get(RELOAD_STORAGE_KEY)).toBe('50000')
  })

  it('refuses a second reload within the guard window: no loop', () => {
    const storage = memoryStorage({ [RELOAD_STORAGE_KEY]: '50000' })
    const reload = vi.fn()
    expect(reloadForUpdate({ storage, reload, now: 50_000 + RELOAD_GUARD_MS - 1 })).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads again once the window has passed (a later deploy)', () => {
    const storage = memoryStorage({ [RELOAD_STORAGE_KEY]: '50000' })
    const reload = vi.fn()
    expect(reloadForUpdate({ storage, reload, now: 50_000 + RELOAD_GUARD_MS })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('asks for one reload per page, however many chunks fail', () => {
    const reload = vi.fn()
    reloadForUpdate({ storage: null, reload })
    reloadForUpdate({ storage: null, reload })
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('the build the server runs', () => {
  it('reads the tab’s build from index.html, dev without one', () => {
    expect(loadedBuildId()).toBe(LOADED)
    setLoadedBuild(null)
    expect(loadedBuildId()).toBe('dev')
  })

  it('marks the tab stale when the server names another build', () => {
    noteServerBuild(LOADED)
    expect(isAppStale()).toBe(false)
    noteServerBuild(NEWER)
    expect(isAppStale()).toBe(true)
  })

  it('never acts on a dev build, either side, or on no build', () => {
    noteServerBuild('dev')
    noteServerBuild(null)
    noteServerBuild('')
    expect(isAppStale()).toBe(false)
    setLoadedBuild(null)
    noteServerBuild(NEWER)
    expect(isAppStale()).toBe(false)
  })

  it('reads X-App-Build from every API answer, errors included', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ error: 'nope', statusCode: 404 }), {
            status: 404,
            headers: { 'Content-Type': 'application/json', 'X-App-Build': NEWER },
          })
        )
      )
    )
    await api.get('/api/things').catch(() => undefined)
    expect(isAppStale()).toBe(true)
  })

  it('an answer from the same build leaves the tab alone', async () => {
    const response = jsonResponse({ ok: true })
    response.headers.set('X-App-Build', LOADED)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(response))
    )
    await api.get('/api/things')
    expect(isAppStale()).toBe(false)
  })

  it('checkAppVersion asks /api/health, at most once per window', async () => {
    const fetcher = vi.fn(() => Promise.resolve(jsonResponse({ status: 'ok', build: LOADED })))
    await checkAppVersion({ fetcher, now: 1_000 })
    await checkAppVersion({ fetcher, now: 2_000 })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]).toEqual(['/api/health', expect.anything()])
    expect(isAppStale()).toBe(false)

    const newer = vi.fn(() => Promise.resolve(jsonResponse({ status: 'ok', build: NEWER })))
    await checkAppVersion({ fetcher: newer, force: true })
    expect(isAppStale()).toBe(true)
  })

  it('checkAppVersion is silent when the request fails', async () => {
    const fetcher = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))
    await expect(checkAppVersion({ fetcher, force: true })).resolves.toBeUndefined()
    expect(isAppStale()).toBe(false)
  })
})

describe('UpdateBanner', () => {
  it('shows nothing until a newer build is serving, then offers a reload', () => {
    render(<UpdateBanner />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    act(() => noteServerBuild(NEWER))
    expect(screen.getByRole('status')).toHaveTextContent('An update to the app is ready.')
    expect(screen.getByRole('button', { name: 'Refresh now' })).toBeInTheDocument()
  })

  it('the test kit marks the tab stale and resets it, as a domain’s test of its own shell does', async () => {
    // A domain's test cannot import this store: `markAppStale` / `resetAppVersion` are its door.
    setLoadedBuild(null)
    render(<UpdateBanner />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    await act(() => markAppStale())
    expect(isAppStale()).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('An update to the app is ready.')
    await act(() => resetAppVersion())
    expect(isAppStale()).toBe(false)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('ErrorBoundary and a chunk the deploy removed', () => {
  function MissingChunk(): never {
    throw new TypeError('Failed to fetch dynamically imported module: /assets/Page-old.js')
  }

  it('reloads into the new build once, and says a new version is available, never “Something went wrong”', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // The tab already reloaded for this moments ago: the guard refuses a second, so the
    // boundary is what the person sees.
    sessionStorage.setItem(RELOAD_STORAGE_KEY, String(Date.now()))
    render(
      <KitUiProvider value={testKitUi()}>
        <ErrorBoundary fullPage>
          <MissingChunk />
        </ErrorBoundary>
      </KitUiProvider>
    )
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(/A new version of .+ is available/)
    expect(alert).not.toHaveTextContent('Something went wrong')
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    sessionStorage.removeItem(RELOAD_STORAGE_KEY)
  })
})

describe('NavigationBridge while stale', () => {
  function GoTo({ to }: { to: string }) {
    const navigate = useNavigate()
    return (
      <button type="button" onClick={() => navigate(to)}>
        go
      </button>
    )
  }

  it('turns the next in-app navigation into a full page load, and only while stale', () => {
    const hard = vi.fn()
    overrideHardNavigateForTests(hard)
    try {
      render(
        <MemoryRouter initialEntries={['/a']}>
          <NavigationBridge />
          <GoTo to="/b?x=1" />
        </MemoryRouter>
      )
      act(() => screen.getByRole('button', { name: 'go' }).click())
      expect(hard).not.toHaveBeenCalled()

      act(() => noteServerBuild(NEWER))
      expect(hard).not.toHaveBeenCalled()
      render(
        <MemoryRouter initialEntries={['/c']}>
          <NavigationBridge />
          <GoTo to="/d?y=2" />
        </MemoryRouter>
      )
      act(() => screen.getAllByRole('button', { name: 'go' })[1].click())
      expect(hard).toHaveBeenCalledWith('/d?y=2')
    } finally {
      overrideHardNavigateForTests(null)
    }
  })
})
