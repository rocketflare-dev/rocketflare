/**
 * The mobile drawer's open state. The `#drawer-toggle` checkbox `Layout` renders IS the state (an
 * app or a plugin may toggle it too); this module reads it and writes it, and every write fires
 * the checkbox's `change` event, which is how a reader hears of it (a `checked` set in code fires
 * nothing by itself). Something else that sets `checked` should dispatch `change` as well.
 */
import { useSyncExternalStore } from 'react'

export const DRAWER_TOGGLE_ID = 'drawer-toggle'

/**
 * Router state on a navigation the drawer survives: `Layout` closes the drawer on every change of
 * route except one carrying this (a side-nav entry that opens a level shows it in the drawer).
 */
export const KEEP_DRAWER_OPEN = { keepDrawerOpen: true } as const

export function keepsDrawerOpen(state: unknown) {
  return typeof state === 'object' && state !== null && 'keepDrawerOpen' in state
}

function toggle() {
  return document.getElementById(DRAWER_TOGGLE_ID) as HTMLInputElement | null
}

/** Open or close the drawer; a no-op when it is already so, or when no shell is mounted. */
export function setDrawerOpen(open: boolean) {
  const input = toggle()
  if (!input || input.checked === open) return
  input.checked = open
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

export function isDrawerOpen() {
  return toggle()?.checked ?? false
}

/** Calls `onChange` whenever the checkbox changes; the checkbox must be mounted already. */
export function subscribeDrawer(onChange: () => void) {
  const input = toggle()
  if (!input) return () => {}
  input.addEventListener('change', onChange)
  return () => input.removeEventListener('change', onChange)
}

/** Whether the drawer is open, re-rendering when the checkbox changes. */
export function useDrawerOpen() {
  return useSyncExternalStore(subscribeDrawer, isDrawerOpen, () => false)
}
