/**
 * The `Modal` dialogs that are open, in the order `showModal()` put them in the browser's top
 * layer — the last is the one on top, the only part of the page that is not inert. `Modal` keeps
 * the list; anything that must stay clickable while a modal is open (the toast stack) renders
 * inside `useTopmostModal()`.
 */
import { useSyncExternalStore } from 'react'

let open: readonly HTMLDialogElement[] = []
const listeners = new Set<() => void>()

function changed(next: readonly HTMLDialogElement[]) {
  open = next
  for (const listener of listeners) listener()
}

/** `dialog` was just shown modally: it is now on top. */
export function modalOpened(dialog: HTMLDialogElement): void {
  changed([...open.filter(d => d !== dialog), dialog])
}

/** `dialog` closed or unmounted. */
export function modalClosed(dialog: HTMLDialogElement): void {
  if (open.includes(dialog)) changed(open.filter(d => d !== dialog))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The topmost open modal dialog, or null when none is open. */
export function useTopmostModal(): HTMLDialogElement | null {
  return useSyncExternalStore(
    subscribe,
    () => open.at(-1) ?? null,
    () => null
  )
}
