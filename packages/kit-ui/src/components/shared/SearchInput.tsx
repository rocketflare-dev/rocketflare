import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { type Ref, useCallback, useEffect, useRef, useState } from 'react'

interface SearchInputProps {
  value: string
  /** Debounced, and trimmed: a box holding only spaces reports `''` */
  onChange: (value: string) => void
  placeholder?: string
  debounceMs?: number
  className?: string
  size?: 'sm' | 'md'
  'aria-label'?: string
  /** The `<input>` itself — for a caller that puts the cursor back in the box ("Clear filters") */
  inputRef?: Ref<HTMLInputElement>
}

/**
 * Debounced search box with a clear button, for server-side search on index pages.
 *
 * What it reports is TRIMMED: a box holding only spaces is no search — `''`, the unfiltered list —
 * rather than a term every list endpoint refuses (`trim().min(1)` → 400, which read as "No
 * matches"). The box itself keeps what was typed, the space before the next word included.
 *
 * A `value` set from OUTSIDE — "Clear filters", Back — replaces what the box holds, and drops a
 * report still waiting on the debounce, which would otherwise put the cleared search back when it
 * landed. Leaving the box reports what it holds at once, so a click elsewhere (Clear filters, a
 * filter, a row) acts on the search as typed rather than on the one before it.
 */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  debounceMs = 300,
  className = '',
  size = 'md',
  'aria-label': ariaLabel = 'Search',
  inputRef,
}: SearchInputProps) {
  const [localValue, setLocalValue] = useState(value)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The search waiting on the debounce, or null when nothing is.
  const pendingRef = useRef<string | null>(null)
  // The search the caller holds as far as this box knows — the last one it reported or was given.
  // A `value` other than this one was set from outside.
  const knownRef = useRef(value)

  const cancelPending = useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = null
    pendingRef.current = null
  }, [])

  const report = useCallback(
    (next: string) => {
      cancelPending()
      knownRef.current = next
      onChange(next)
    },
    [onChange, cancelPending]
  )

  useEffect(() => {
    // The caller catching up with a report leaves the box as typed (a trailing space stays)
    if (value === knownRef.current) return
    knownRef.current = value
    cancelPending()
    setLocalValue(value)
  }, [value, cancelPending])

  useEffect(() => cancelPending, [cancelPending])

  const handleChange = useCallback(
    (next: string) => {
      setLocalValue(next)
      cancelPending()
      const search = next.trim()
      pendingRef.current = search
      timeoutRef.current = setTimeout(() => report(search), debounceMs)
    },
    [report, cancelPending, debounceMs]
  )

  const handleBlur = useCallback(() => {
    if (pendingRef.current !== null) report(pendingRef.current)
  }, [report])

  const handleClear = useCallback(() => {
    setLocalValue('')
    report('')
  }, [report])

  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'

  // DaisyUI 5's shape for an input with an icon: the `.input` frame is the LABEL, and the icon and
  // the bare input are its flex children. An icon absolutely positioned over an `input.input`
  // never shows — DaisyUI 5 makes that input `position: relative` with an opaque background, so it
  // paints over the earlier sibling. The clear button stays absolute over a reserved `pr-10`, so a
  // content-sized box (the admin lists) does not widen when it appears. The field keeps
  // `type="search"` (its role, Escape clearing it) but `.search-input-field` hides the browser's
  // own clear button, which drew a second × beside this one (`styles/kit.css`).
  return (
    <div className={className}>
      <label
        className={`input flex w-full items-center gap-2 pr-10 ${size === 'sm' ? 'input-sm' : ''}`}
      >
        <MagnifyingGlassIcon className={`${iconSize} shrink-0 text-muted`} />
        <input
          ref={inputRef}
          type="search"
          className="search-input-field min-w-0 grow"
          placeholder={placeholder}
          aria-label={ariaLabel}
          value={localValue}
          onChange={e => handleChange(e.target.value)}
          onBlur={handleBlur}
        />
        {localValue && (
          <button
            type="button"
            className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer p-0.5 rounded text-muted hover:text-base-content"
            onClick={handleClear}
            aria-label="Clear search"
          >
            <XMarkIcon className={iconSize} />
          </button>
        )}
      </label>
    </div>
  )
}
