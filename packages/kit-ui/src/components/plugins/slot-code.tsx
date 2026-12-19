/**
 * Rendering a slot's code (`SlotCode`) for the hosts that isolate each entry: `PluginHomeCards`
 * and `PluginHeaderSlot`. Private to the package.
 *
 * A `load` entry never suspends. Its module is kept by the loader function, so the load runs once
 * per page, and the entry renders nothing until the module is in, then its default export
 * directly: no `lazy`, no `Suspense`, so React's reveal throttle (about 300 ms after a boundary
 * resolves) never holds one entry's commit, or the data requests it starts, behind another's
 * chunk. A module already in renders on the first pass. The re-render when it lands is an
 * ordinary store update (`useSyncExternalStore`), which React commits at once.
 *
 * A load that fails throws its error where the entry renders, so the entry's own error boundary
 * takes it exactly as it takes a `lazy()` whose import rejected: nothing rendered, the error
 * logged, and a chunk a deploy removed reloads the page once (`ErrorBoundary`).
 */
import { type ComponentType, Suspense, useSyncExternalStore } from 'react'
import type { SlotCode, SlotLoader } from './plugin-slots'

type LoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly Component: ComponentType }
  | { readonly status: 'failed'; readonly error: unknown }

interface Loading {
  state: LoadState
  readonly listeners: Set<() => void>
  /** `useSyncExternalStore`'s pair, made once per loader so no render resubscribes. */
  readonly subscribe: (listener: () => void) => () => void
  readonly snapshot: () => LoadState
}

const LOADING: LoadState = { status: 'loading' }

/** Every loader started on this page, by function: a loader runs once. */
const loads = new WeakMap<SlotLoader, Loading>()

function settle(entry: Loading, state: LoadState) {
  entry.state = state
  for (const listener of [...entry.listeners]) listener()
}

/**
 * Starts `load` unless it already ran, and returns where it stands. Idempotent, so a host calls
 * it for every visible entry as soon as it knows them, before any of them renders.
 */
export function startSlotLoad(load: SlotLoader): Loading {
  const known = loads.get(load)
  if (known) return known
  const listeners = new Set<() => void>()
  const entry: Loading = {
    state: LOADING,
    listeners,
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot: () => entry.state,
  }
  loads.set(load, entry)
  let pending: Promise<{ default: ComponentType }>
  try {
    pending = Promise.resolve(load())
  } catch (error) {
    pending = Promise.reject(error)
  }
  pending.then(
    module => {
      const Component = module?.default
      settle(
        entry,
        typeof Component === 'function' || (typeof Component === 'object' && Component !== null)
          ? { status: 'ready', Component }
          : { status: 'failed', error: new Error('the slot module has no default export') }
      )
    },
    error => settle(entry, { status: 'failed', error })
  )
  return entry
}

/** The loaded component, or `null` while its module is on its way; throws a failed load. */
function useLoadedComponent(load: SlotLoader): ComponentType | null {
  const entry = startSlotLoad(load)
  const state = useSyncExternalStore(entry.subscribe, entry.snapshot)
  if (state.status === 'failed') throw state.error
  return state.status === 'ready' ? state.Component : null
}

function Loaded({ load }: { load: SlotLoader }) {
  const Component = useLoadedComponent(load)
  return Component ? <Component /> : null
}

/**
 * One slot entry's code: a `load` entry without suspending, a `lazy()` one inside its own
 * `Suspense` (fallback: nothing). The caller wraps it in the entry's error boundary.
 */
export function SlotCodeView({ code }: { code: SlotCode }) {
  if (code.load) return <Loaded load={code.load} />
  const Component = code.Component
  return (
    <Suspense fallback={null}>
      <Component />
    </Suspense>
  )
}
