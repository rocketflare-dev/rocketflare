/**
 * The search box in the top bar: a button that opens the palette, as ⌘K / Ctrl-K does anywhere in the
 * shell. This file loads with the app, so it holds the button and the shortcut only; the palette is
 * its own chunk. Focus goes back to where it was when the palette closes.
 *
 * It draws nothing on `/search`, whose own box takes the shortcut, nor while the retired
 * `global-search` plugin is installed, which brings a box of its own.
 */
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { useKitUi } from '../../kit-ui'
import { ErrorBoundary } from '../shell/ErrorBoundary'
import { isSearchShortcut, SEARCH_PATH } from './shortcut'

const SearchPalette = lazy(() => import('./SearchPalette'))

const isMac = () => /mac|iphone|ipad/i.test(navigator.platform)

export function SearchTrigger() {
  const { units } = useKitUi()
  const { pathname } = useLocation()
  if (pathname === SEARCH_PATH || units.some(u => u.shared.id === 'global-search')) return null
  return <TriggerButton />
}

function TriggerButton() {
  const [open, setOpen] = useState(false)
  const openRef = useRef(false)
  const returnTo = useRef<Element | null>(null)

  const show = useCallback(() => {
    if (openRef.current) return
    openRef.current = true
    returnTo.current = document.activeElement
    setOpen(true)
  }, [])
  const close = useCallback(() => {
    openRef.current = false
    setOpen(false)
    const element = returnTo.current
    // Once the dialog is gone: while it is up, the page behind it takes no focus.
    setTimeout(() => {
      if (element instanceof HTMLElement && element.isConnected) element.focus()
    }, 0)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e)) return
      e.preventDefault()
      show()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [show])

  return (
    <div className="flex flex-1 justify-end max-sm:min-w-9 max-sm:pointer-coarse:min-w-11 sm:min-w-0 sm:justify-center">
      <button
        type="button"
        onClick={show}
        aria-label="Search"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="Meta+K Control+K"
        className="flex size-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-control)] text-sm text-muted pointer-coarse:size-11 sm:w-full sm:max-w-[440px] sm:shrink sm:justify-start sm:border sm:border-[color:var(--border-control)] sm:bg-[color:var(--surface-panel)] sm:px-2.5 sm:hover:border-[color:var(--text-secondary)] sm:pointer-coarse:w-full"
      >
        <MagnifyingGlassIcon className="w-5 h-5 shrink-0 sm:w-4 sm:h-4" aria-hidden="true" />
        <span className="hidden flex-1 truncate text-left sm:inline">Search or ask</span>
        <kbd className="kbd kbd-sm hidden sm:inline-flex">{isMac() ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      {open && (
        <ErrorBoundary fallback={() => null}>
          <Suspense fallback={null}>
            <SearchPalette onClose={close} />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  )
}
